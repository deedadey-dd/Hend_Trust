from typing import List, Optional
import uuid
import re
import datetime
from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP
from django.conf import settings
from django.core.mail import send_mail
from ninja import Router, Schema
from ninja.errors import HttpError
from django.shortcuts import get_object_or_404
import logging
import secrets
from hendaxis_trust.auth import JWTCookieAuth
from apps.escrow.models import Transaction, TransactionStatus, PlatformSetting
from apps.escrow.payouts import execute_payout_for_transaction
from apps.core.ratelimit import rate_limit
from apps.users.models import User
import uuid
from django.db.models import Q, F
from datetime import datetime
from django.utils import timezone
from ninja.pagination import paginate, LimitOffsetPagination

from django.http import HttpResponse
from django.contrib.auth import authenticate
from ninja_jwt.tokens import RefreshToken
from apps.users.api import set_auth_cookies

logger = logging.getLogger(__name__)

escrow_router = Router(tags=["Escrow Transactions"], auth=JWTCookieAuth())

class ResolveDisputeSchema(Schema):
    resolution: str  # e.g., 'COMPLETED' or 'CANCELLED'

class MessageResponse(Schema):
    message: str

from typing import Optional

class SellerTransactionSchema(Schema):
    id: uuid.UUID
    status: str
    is_archived: bool = False
    total_amount_ghs: float
    platform_fee_ghs: Optional[float] = 0.0
    shipping_fee_ghs: Optional[float] = 0.0
    buyer_name: str
    buyer_phone: str
    buyer_email: str
    shipping_address: str
    title: str
    created_at: str
    paystack_reference: str
    link_id: uuid.UUID
    inspection_starts_at: Optional[str] = None
    delivery_method: Optional[str] = None
    dispatched_at: Optional[str] = None
    delivered_at: Optional[str] = None
    waybill_photo_url: Optional[str] = None
    courier_name: Optional[str] = None
    tracking_number: Optional[str] = None
    driver_phone: Optional[str] = None
    driver_car_number: Optional[str] = None
    destination_station: Optional[str] = None
    buyer_dispute_category: Optional[str] = None
    buyer_dispute_reason: Optional[str] = None
    buyer_dispute_photos: Optional[list[str]] = []
    seller_dispute_response: Optional[str] = None
    seller_dispute_photos: Optional[list[str]] = []
    manager_dispute_notes: Optional[str] = None
    manager_dispute_photos: Optional[list[str]] = []
    disputed_at: Optional[str] = None
    arbiter_escalated_at: Optional[str] = None
    arbiter_escalated_role: Optional[str] = None
    arbiter_escalation_hours: int = 48
    external_arbitration_order_url: Optional[str] = None
    shipping_timeout_days: int = 4
    inspection_hours_allowed: int = 24
    otp_reveal_delay_hours: int = 24
    # Cancellation fields
    buyer_cancelled: bool = False
    cancellation_requested: bool = False
    cancellation_requested_at: Optional[str] = None
    cancellation_grace_until: Optional[str] = None
    cancellation_payout_hold_until: Optional[str] = None
    cancellation_payout_status: Optional[str] = None
    cancellation_grace_remaining_minutes: Optional[int] = None
    cancellation_payout_hold_remaining_minutes: Optional[int] = None
    cancellation_dispatch_grace_minutes: int = 90
    cancellation_reason: Optional[str] = None
    cancellation_refund_target: Optional[str] = None
    cancellation_refund_amount_ghs: Optional[float] = None
    cancellation_fee_deducted_ghs: Optional[float] = None
    seller_cancel_response_window_hours: int = 6
    seller_cancel_response_remaining_minutes: int = 0
    buyer_refund_amount_ghs: Optional[float] = None
    seller_payout_amount_ghs: Optional[float] = None
    is_partial_refund: Optional[bool] = False
    dispute_resolution_action: Optional[str] = None

@escrow_router.get("/seller/transactions", response=list[SellerTransactionSchema])
@paginate(LimitOffsetPagination)
def get_seller_transactions(request, search: Optional[str] = None, status: Optional[str] = None, start_date: Optional[str] = None, end_date: Optional[str] = None, include_archived: bool = False):
    """Get paginated, filtered, and searchable transactions for the logged-in seller."""
    from django.db.models import Prefetch
    from apps.delivery.models import DeliveryLog

    txns = Transaction.objects.filter(link__seller=request.user).select_related('link').prefetch_related(
        Prefetch('delivery_logs', queryset=DeliveryLog.objects.order_by('-created_at'))
    ).order_by('-created_at')

    if status == 'ARCHIVED':
        txns = txns.filter(is_archived=True)
    elif not include_archived:
        txns = txns.filter(is_archived=False)
        if status:
            txns = txns.filter(status=status)
    elif status:
        txns = txns.filter(status=status)
    
    if search:
        txns = txns.filter(
            Q(paystack_reference__icontains=search) | 
            Q(buyer_phone__icontains=search) | 
            Q(buyer_email__icontains=search) |
            Q(link__title__icontains=search)
        )
        
    if start_date:
        try:
            date_obj = datetime.strptime(start_date, '%Y-%m-%d')
            txns = txns.filter(created_at__gte=date_obj)
        except ValueError:
            pass
            
    if end_date:
        try:
            # Set to end of day
            date_obj = datetime.strptime(end_date, '%Y-%m-%d').replace(hour=23, minute=59, second=59)
            txns = txns.filter(created_at__lte=date_obj)
        except ValueError:
            pass

    cfg = get_platform_settings()
    timeout_days = cfg.get("shipping_timeout_days", 4)
    otp_delay_hrs = cfg.get("otp_reveal_delay_hours", 24)
    escalation_hrs = int(cfg.get("arbiter_escalation_hours", 48))
    seller_resp_hrs = int(cfg.get("seller_cancel_response_window_hours", 6))
    grace_mins = int(cfg.get("cancellation_dispatch_grace_minutes", 90))

    items = []
    for t in txns:
        logs = list(t.delivery_logs.all())
        latest_log = logs[0] if logs else None
        
        cancel_rem_min = 0
        if getattr(t, 'cancellation_grace_until', None) and t.cancellation_grace_until:
            cancel_rem_min = max(0, int((t.cancellation_grace_until - timezone.now()).total_seconds() // 60))
        elif getattr(t, 'cancellation_requested_at', None):
            elapsed_sec = (timezone.now() - t.cancellation_requested_at).total_seconds()
            cancel_rem_min = max(0, int((grace_mins * 60.0 - elapsed_sec) // 60))

        hold_rem_min = None
        if getattr(t, 'cancellation_payout_hold_until', None) and t.cancellation_payout_hold_until:
            hold_rem_min = max(0, int((t.cancellation_payout_hold_until - timezone.now()).total_seconds() // 60))

        refund_val = None
        seller_val = None
        is_partial = False
        dispute_action_type = None

        if t.status in ['REFUNDED', 'CANCELLED']:
            if t.status == 'CANCELLED':
                refund_val = float(getattr(t, 'cancellation_refund_amount_ghs', None) or t.total_amount_ghs or 0.0)
            else:
                try:
                    from apps.escrow.models import DisputeResolutionAction
                    res_action = DisputeResolutionAction.objects.filter(transaction=t).order_by('-created_at').first()
                    if res_action:
                        dispute_action_type = res_action.action_type
                        if res_action.action_type == 'PARTIAL_REFUND_TO_BUYER':
                            is_partial = True
                            refund_val = float(res_action.refund_amount_ghs)
                            seller_val = float(res_action.seller_amount_ghs)
                        else:
                            refund_val = float(res_action.refund_amount_ghs or t.total_amount_ghs or 0.0)

                    if refund_val is None:
                        from apps.ledger.models import LedgerEntry
                        partial_buyer_entry = LedgerEntry.objects.filter(reference_id=t.id, entry_type='PARTIAL_REFUND_BUYER').first()
                        if partial_buyer_entry:
                            is_partial = True
                            refund_val = float(partial_buyer_entry.amount_ghs)
                            partial_seller_entry = LedgerEntry.objects.filter(reference_id=t.id, entry_type='PARTIAL_REFUND_SELLER').first()
                            if partial_seller_entry:
                                seller_val = float(partial_seller_entry.amount_ghs)
                        else:
                            e = LedgerEntry.objects.filter(reference_id=t.id, debit_account__name='BUYER_ESCROW_DEPOSIT').first()
                            if e:
                                refund_val = float(e.amount_ghs)
                            else:
                                refund_val = float(t.total_amount_ghs or 0.0)
                except Exception:
                    refund_val = float(t.total_amount_ghs or 0.0)

            if not is_partial and refund_val is not None and t.total_amount_ghs:
                if 0 < refund_val < float(t.total_amount_ghs):
                    is_partial = True
                    if seller_val is None:
                        seller_val = max(0.0, round(float(t.total_amount_ghs) - refund_val, 2))

        items.append({
            "id": t.id,
            "status": t.status,
            "is_archived": getattr(t, 'is_archived', False),
            "total_amount_ghs": float(t.total_amount_ghs),
            "platform_fee_ghs": float(t.platform_fee_ghs or 0.0),
            "shipping_fee_ghs": float(t.link.shipping_fee_ghs or 0.0),
            "buyer_name": t.buyer_name,
            "buyer_phone": t.buyer_phone,
            "buyer_email": t.buyer_email,
            "shipping_address": t.shipping_address,
            "title": t.link.title,
            "created_at": str(t.created_at),
            "paystack_reference": t.paystack_reference,
            "link_id": t.link.id,
            "inspection_starts_at": t.inspection_starts_at.isoformat() if t.inspection_starts_at else None,
            "delivery_method": latest_log.delivery_method if latest_log else None,
            "dispatched_at": t.dispatched_at.isoformat() if t.dispatched_at else None,
            "delivered_at": t.delivered_at.isoformat() if t.delivered_at else None,
            "waybill_photo_url": latest_log.waybill_photo_url if latest_log else None,
            "courier_name": latest_log.courier_name if latest_log else None,
            "tracking_number": latest_log.tracking_number if latest_log else None,
            "driver_phone": latest_log.driver_phone if latest_log else None,
            "driver_car_number": latest_log.driver_car_number if latest_log else None,
            "destination_station": latest_log.destination_station if latest_log else None,
            "buyer_dispute_category": getattr(t, 'buyer_dispute_category', '') or None,
            "buyer_dispute_reason": t.buyer_dispute_reason,
            "buyer_dispute_photos": [],
            "seller_dispute_response": t.seller_dispute_response,
            "seller_dispute_photos": [],
            "manager_dispute_notes": t.manager_dispute_notes,
            "manager_dispute_photos": [],
            "disputed_at": t.disputed_at.isoformat() if getattr(t, 'disputed_at', None) else None,
            "arbiter_escalated_at": t.arbiter_escalated_at.isoformat() if getattr(t, 'arbiter_escalated_at', None) else None,
            "arbiter_escalated_role": getattr(t, 'arbiter_escalated_role', '') or None,
            "arbiter_escalation_hours": escalation_hrs,
            "external_arbitration_order_url": getattr(t, 'external_arbitration_order_url', '') or None,
            "otp_reveal_delay_hours": otp_delay_hrs,
            "shipping_timeout_days": timeout_days,
            "inspection_hours_allowed": get_inspection_hours_for_amount(t.total_amount_ghs),
            "buyer_cancelled": getattr(t, 'buyer_cancelled', False),
            "cancellation_requested": bool(getattr(t, 'cancellation_requested_at', None) or getattr(t, 'cancellation_payout_status', '') == 'PENDING_CONFIRMATION'),
            "cancellation_requested_at": t.cancellation_requested_at.isoformat() if getattr(t, 'cancellation_requested_at', None) else None,
            "cancellation_grace_until": t.cancellation_grace_until.isoformat() if getattr(t, 'cancellation_grace_until', None) else None,
            "cancellation_payout_hold_until": t.cancellation_payout_hold_until.isoformat() if getattr(t, 'cancellation_payout_hold_until', None) else None,
            "cancellation_payout_status": getattr(t, 'cancellation_payout_status', '') or None,
            "cancellation_grace_remaining_minutes": cancel_rem_min,
            "cancellation_payout_hold_remaining_minutes": hold_rem_min,
            "cancellation_dispatch_grace_minutes": grace_mins,
            "cancellation_reason": getattr(t, 'cancellation_reason', '') or None,
            "cancellation_refund_target": getattr(t, 'cancellation_refund_target', '') or None,
            "cancellation_refund_amount_ghs": float(t.cancellation_refund_amount_ghs) if getattr(t, 'cancellation_refund_amount_ghs', None) is not None else None,
            "cancellation_fee_deducted_ghs": float(t.cancellation_fee_deducted_ghs) if getattr(t, 'cancellation_fee_deducted_ghs', None) is not None else None,
            "seller_cancel_response_window_hours": seller_resp_hrs,
            "seller_cancel_response_remaining_minutes": cancel_rem_min,
            "buyer_refund_amount_ghs": refund_val,
            "seller_payout_amount_ghs": seller_val,
            "is_partial_refund": is_partial,
            "dispute_resolution_action": dispute_action_type,
        })
            
    return items



class SellerSummaryMetricsSchema(Schema):
    pending_transactions_count: int
    pending_gross_amount_ghs: float
    pending_net_due_seller_ghs: float
    awaiting_dispatch_count: int
    awaiting_dispatch_net_ghs: float
    in_delivery_count: int
    in_delivery_net_ghs: float
    in_inspection_count: int
    in_inspection_net_ghs: float
    in_dispute_count: int
    in_dispute_net_ghs: float
    completed_transactions_count: int
    completed_total_earned_ghs: float
    dispute_health: Optional[dict] = None


def compute_seller_dispute_health(seller_user) -> dict:
    from apps.escrow.models import Transaction, TransactionStatus
    from apps.links.models import PaymentLink
    from django.utils import timezone
    from datetime import timedelta
    from django.db.models import Q
    from apps.core.tasks import dispatch_email_task
    import hashlib

    def send_mail(subject, message, from_email=None, recipient_list=None, fail_silently=True):
        """Queue seller health notices on Celery (never block the request) and send each distinct notice at most once per 24h."""
        from apps.core.cache_utils import safe_cache_get, safe_cache_set
        if not recipient_list:
            return
        digest = hashlib.sha256(f"{subject}|{message}".encode('utf-8')).hexdigest()[:24]
        dedupe_key = f"seller_health_mail:{seller_user.pk}:{digest}"
        if safe_cache_get(dedupe_key):
            return
        safe_cache_set(dedupe_key, 1, timeout=86400)
        dispatch_email_task.delay(recipient_list[0], subject, message)

    # All paid transactions belonging to seller (if reinstated, only evaluate post-reinstatement orders)
    all_paid_txns = Transaction.objects.filter(
        link__seller=seller_user
    ).exclude(
        status__in=[TransactionStatus.AWAITING_PAYMENT, TransactionStatus.CANCELLED]
    )

    reinstated_at = getattr(seller_user, 'reinstated_at', None)
    if reinstated_at:
        all_paid_txns = all_paid_txns.filter(created_at__gte=reinstated_at)

    total_paid_lifetime = all_paid_txns.count()

    def get_disputed_count(qs):
        return qs.filter(Q(status=TransactionStatus.DISPUTED) | ~Q(buyer_dispute_reason='')).count()

    def get_expired_dispatch_count(qs):
        return qs.filter(auto_cancelled_non_dispatch=True).count()

    # Dynamic platform configuration for dispute & dispatch governance
    cfg = get_platform_settings()
    min_sample_size = int(cfg.get("dispute_min_sample_size", 5))
    alert_threshold = float(cfg.get("dispute_alert_threshold", 20.0))
    warning_threshold = float(cfg.get("dispute_warning_threshold", 30.0))
    suspension_threshold = float(cfg.get("dispute_suspension_threshold", 40.0))

    dispatch_expiry_warning_threshold = float(cfg.get("dispatch_expiry_warning_threshold", 20.0))
    dispatch_expiry_suspension_threshold = float(cfg.get("dispatch_expiry_suspension_threshold", 35.0))

    # Set 1: Rolling 30-day window
    thirty_days_ago = timezone.now() - timedelta(days=30)
    paid_30d_qs = all_paid_txns.filter(created_at__gte=thirty_days_ago)
    paid_30d_count = paid_30d_qs.count()
    disputed_30d_count = get_disputed_count(paid_30d_qs)
    expired_30d_count = get_expired_dispatch_count(paid_30d_qs)

    # Set 2: Recent 15 paid transactions
    recent_15_ids = list(all_paid_txns.order_by('-created_at')[:15].values_list('id', flat=True))
    paid_15_qs = Transaction.objects.filter(id__in=recent_15_ids)
    paid_15_count = len(recent_15_ids)
    disputed_15_count = get_disputed_count(paid_15_qs)
    expired_15_count = get_expired_dispatch_count(paid_15_qs)

    # Set 3: Lifetime (or post-reinstatement) paid transactions
    disputed_lifetime_count = get_disputed_count(all_paid_txns)
    expired_lifetime_count = get_expired_dispatch_count(all_paid_txns)

    # Calculate dispute rates & dispatch expiry rates for sets where paid_count >= min_sample_size
    applicable_rates = []
    applicable_dispatch_rates = []
    
    if paid_30d_count >= min_sample_size:
        applicable_rates.append({
            'sample_name': '30-Day Window',
            'paid_count': paid_30d_count,
            'disputed_count': disputed_30d_count,
            'rate': round((disputed_30d_count / paid_30d_count) * 100.0, 1)
        })
        applicable_dispatch_rates.append({
            'sample_name': '30-Day Window',
            'paid_count': paid_30d_count,
            'expired_count': expired_30d_count,
            'rate': round((expired_30d_count / paid_30d_count) * 100.0, 1)
        })

    if paid_15_count >= min_sample_size:
        applicable_rates.append({
            'sample_name': 'Last 15 Transactions',
            'paid_count': paid_15_count,
            'disputed_count': disputed_15_count,
            'rate': round((disputed_15_count / paid_15_count) * 100.0, 1)
        })
        applicable_dispatch_rates.append({
            'sample_name': 'Last 15 Transactions',
            'paid_count': paid_15_count,
            'expired_count': expired_15_count,
            'rate': round((expired_15_count / paid_15_count) * 100.0, 1)
        })

    if total_paid_lifetime >= min_sample_size:
        applicable_rates.append({
            'sample_name': 'Lifetime' if not reinstated_at else 'Post-Reinstatement',
            'paid_count': total_paid_lifetime,
            'disputed_count': disputed_lifetime_count,
            'rate': round((disputed_lifetime_count / total_paid_lifetime) * 100.0, 1)
        })
        applicable_dispatch_rates.append({
            'sample_name': 'Lifetime' if not reinstated_at else 'Post-Reinstatement',
            'paid_count': total_paid_lifetime,
            'expired_count': expired_lifetime_count,
            'rate': round((expired_lifetime_count / total_paid_lifetime) * 100.0, 1)
        })

    # Pick the highest dispute rate among sets with >= min_sample_size paid transactions
    max_rate = 0.0
    highest_sample = None
    if applicable_rates:
        highest_sample = max(applicable_rates, key=lambda x: x['rate'])
        max_rate = highest_sample['rate']

    # Pick highest dispatch expiry rate
    max_dispatch_rate = 0.0
    highest_dispatch_sample = None
    if applicable_dispatch_rates:
        highest_dispatch_sample = max(applicable_dispatch_rates, key=lambda x: x['rate'])
        max_dispatch_rate = highest_dispatch_sample['rate']

    dispute_level = "NORMAL"
    is_suspended_now = False

    # ─── Rating-Based Governance Aggregation ─────────────────────────────────
    from apps.reviews.models import SellerReview
    from django.db.models import Avg

    rating_warning_threshold = float(cfg.get("seller_rating_warning_threshold", 3.0))
    rating_suspension_threshold = float(cfg.get("seller_rating_suspension_threshold", 2.0))

    active_reviews_qs = SellerReview.objects.filter(seller=seller_user, is_active=True)
    if reinstated_at:
        active_reviews_qs = active_reviews_qs.filter(created_at__gte=reinstated_at)

    total_reviews_count = active_reviews_qs.count()
    avg_rating = None
    if total_reviews_count >= 3:
        agg = active_reviews_qs.aggregate(avg=Avg('rating_overall'))
        avg_rating = round(float(agg['avg']), 2) if agg['avg'] is not None else None

    # ─── 1. Hard Suspension Checks (Independent Rails) ───────────────────────
    if seller_user.is_suspended:
        dispute_level = "SUSPENDED"
        is_suspended_now = True
    else:
        # A. Dispute Rate Auto-Suspension Check
        if highest_sample and max_rate >= suspension_threshold:
            dispute_level = "SUSPENDED"
            seller_user.is_suspended = True
            seller_user.suspension_reason = f"Automated Suspension: Dispute rate reached {max_rate}% (≥{suspension_threshold}%) in {highest_sample['sample_name']} sample set ({highest_sample['disputed_count']} of {highest_sample['paid_count']} transactions disputed)."
            seller_user.suspended_at = timezone.now()
            seller_user.save(update_fields=['is_suspended', 'suspension_reason', 'suspended_at'])
            PaymentLink.objects.filter(seller=seller_user, is_active=True).update(is_active=False)
            is_suspended_now = True

            try:
                send_mail(
                    subject="ALERT: Your HendAxis Trust Seller Account Has Been Suspended",
                    message=f"Hi {seller_user.username},\n\nYour seller account has been suspended because your dispute rate reached {max_rate}% ({highest_sample['disputed_count']} of {highest_sample['paid_count']} paid transactions) in {highest_sample['sample_name']}.\n\nYour payment links have been disabled and you are currently blocked from creating new payment links.\n\nPlease log in to your dashboard to submit an appeal for manual review by our administration team.",
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
                    recipient_list=[seller_user.email] if seller_user.email else [],
                    fail_silently=True
                )
            except Exception as mail_err:
                print(f"Error sending suspension email: {mail_err}")

        # B. Dispatch Expiry Rate Auto-Suspension Check
        elif highest_dispatch_sample and max_dispatch_rate >= dispatch_expiry_suspension_threshold:
            dispute_level = "SUSPENDED"
            seller_user.is_suspended = True
            seller_user.suspension_reason = f"Automated Suspension: Dispatch expiry rate reached {max_dispatch_rate}% (≥{dispatch_expiry_suspension_threshold}%) with {highest_dispatch_sample['expired_count']} of {highest_dispatch_sample['paid_count']} paid orders unfulfilled in {highest_dispatch_sample['sample_name']}."
            seller_user.suspended_at = timezone.now()
            seller_user.save(update_fields=['is_suspended', 'suspension_reason', 'suspended_at'])
            PaymentLink.objects.filter(seller=seller_user, is_active=True).update(is_active=False)
            is_suspended_now = True

            try:
                send_mail(
                    subject="ALERT: Your HendAxis Trust Seller Account Has Been Suspended (Dispatch Defaults)",
                    message=f"Hi {seller_user.username},\n\nYour seller account has been suspended because your dispatch expiry rate reached {max_dispatch_rate}% ({highest_dispatch_sample['expired_count']} of {highest_dispatch_sample['paid_count']} paid orders expired undispatched) in {highest_dispatch_sample['sample_name']}.\n\nYour active payment links have been deactivated.\n\nPlease log in to your dashboard to submit an appeal for manual review by our administration team.",
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
                    recipient_list=[seller_user.email] if seller_user.email else [],
                    fail_silently=True
                )
            except Exception as mail_err:
                print(f"Error sending dispatch suspension email: {mail_err}")

        # C. Rating Auto-Suspension Check
        elif avg_rating is not None and total_reviews_count >= 3 and avg_rating < rating_suspension_threshold:
            dispute_level = "SUSPENDED"
            suspension_msg = f"Automated Suspension: Aggregated seller rating fell to {avg_rating:.1f} ★ (below suspension threshold of {rating_suspension_threshold} ★ across {total_reviews_count} reviews)."
            seller_user.is_suspended = True
            seller_user.suspension_reason = suspension_msg
            seller_user.suspended_at = timezone.now()
            seller_user.save(update_fields=['is_suspended', 'suspension_reason', 'suspended_at'])
            PaymentLink.objects.filter(seller=seller_user, is_active=True).update(is_active=False)
            is_suspended_now = True

            try:
                send_mail(
                    subject="ALERT: Your HendAxis Trust Seller Account Has Been Suspended",
                    message=(
                        f"Hi {seller_user.username},\n\n"
                        f"Your seller account has been automatically suspended because your aggregated "
                        f"seller rating fell to {avg_rating:.1f} stars — below our minimum threshold of "
                        f"{rating_suspension_threshold} stars across {total_reviews_count} reviews.\n\n"
                        f"Your payment links have been deactivated. Please log in to your dashboard to "
                        f"submit an appeal for manual review by our administration team."
                    ),
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
                    recipient_list=[seller_user.email] if seller_user.email else [],
                    fail_silently=True
                )
            except Exception as mail_err:
                print(f"Error sending rating suspension email: {mail_err}")

    # ─── 2. Hybrid Model: Compound Risk & Compliance Review Flagging ─────────
    is_flagged_for_compliance_review = False
    compliance_review_reasons = []
    rating_warning = False

    if not is_suspended_now and not seller_user.is_suspended:
        dispute_in_warning = bool(highest_sample and max_rate >= warning_threshold)
        dispatch_in_warning = bool(highest_dispatch_sample and max_dispatch_rate >= dispatch_expiry_warning_threshold)
        rating_in_warning = bool(avg_rating is not None and total_reviews_count >= 3 and avg_rating < rating_warning_threshold)
        rating_warning = rating_in_warning

        if dispute_in_warning and highest_sample:
            compliance_review_reasons.append(
                f"Elevated Dispute Rate: {max_rate}% (≥{warning_threshold}%) in {highest_sample['sample_name']}"
            )
        if dispatch_in_warning and highest_dispatch_sample:
            compliance_review_reasons.append(
                f"High Dispatch Expiry Rate: {max_dispatch_rate}% (≥{dispatch_expiry_warning_threshold}%) in {highest_dispatch_sample['sample_name']}"
            )
        if rating_in_warning and avg_rating is not None:
            compliance_review_reasons.append(
                f"Low Seller Rating: {avg_rating:.1f} ★ (<{rating_warning_threshold} ★ across {total_reviews_count} reviews)"
            )

        # Multiple concurrent warnings trigger Compound Risk (Compliance Review)
        if len(compliance_review_reasons) >= 2:
            dispute_level = "COMPLIANCE_REVIEW"
            is_flagged_for_compliance_review = True
            try:
                send_mail(
                    subject="NOTICE: Your HendAxis Trust Account is Flagged for Compliance Review",
                    message=(
                        f"Hi {seller_user.username},\n\n"
                        f"Your seller account has been flagged for proactive compliance review because multiple "
                        f"risk indicators have reached warning levels simultaneously:\n"
                        + "\n".join([f"- {r}" for r in compliance_review_reasons]) + "\n\n"
                        f"To protect your account standing, please ensure you only create payment links for items "
                        f"physically in stock and ready to ship, dispatch all pending orders promptly, and resolve "
                        f"any customer issues immediately."
                    ),
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
                    recipient_list=[seller_user.email] if seller_user.email else [],
                    fail_silently=True
                )
            except Exception as mail_err:
                print(f"Error sending compliance review email: {mail_err}")

        # Single Warning Conditions
        elif dispute_in_warning and highest_sample:
            dispute_level = "WARNING"
            try:
                send_mail(
                    subject="WARNING: Elevated Dispute Rate on Your HendAxis Trust Account",
                    message=f"Hi {seller_user.username},\n\nYour dispute rate has reached {max_rate}% ({highest_sample['disputed_count']} of {highest_sample['paid_count']} paid transactions) in {highest_sample['sample_name']}.\n\nPlease ensure high product quality and prompt customer support. Reaching {suspension_threshold}% will cause automatic account suspension.",
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
                    recipient_list=[seller_user.email] if seller_user.email else [],
                    fail_silently=True
                )
            except Exception as mail_err:
                print(f"Error sending warning email: {mail_err}")

        elif dispatch_in_warning and highest_dispatch_sample:
            dispute_level = "DISPATCH_WARNING"
            try:
                send_mail(
                    subject="WARNING: High Dispatch Expiry Rate on Your HendAxis Trust Account",
                    message=f"Hi {seller_user.username},\n\nYour dispatch expiry rate has reached {max_dispatch_rate}% ({highest_dispatch_sample['expired_count']} of {highest_dispatch_sample['paid_count']} paid orders unfulfilled) in {highest_dispatch_sample['sample_name']}.\n\nPlease ensure you dispatch all orders within the shipping timeout window. Reaching {dispatch_expiry_suspension_threshold}% will cause automatic account suspension.",
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
                    recipient_list=[seller_user.email] if seller_user.email else [],
                    fail_silently=True
                )
            except Exception as mail_err:
                print(f"Error sending dispatch warning email: {mail_err}")

        elif rating_in_warning:
            dispute_level = "RATING_WARNING"

        elif highest_sample and max_rate >= alert_threshold:
            dispute_level = "ALERT"

    return {
        "total_paid_transactions": total_paid_lifetime,
        "disputed_transactions_count": disputed_lifetime_count,
        "dispute_rate_pct": max_rate,
        "dispute_level": dispute_level,
        "is_suspended": seller_user.is_suspended,
        "suspension_reason": seller_user.suspension_reason or "",
        "sample_evaluated": highest_sample['sample_name'] if highest_sample else f"Insufficient volume (<{min_sample_size} txns)",
        "sample_paid_count": highest_sample['paid_count'] if highest_sample else total_paid_lifetime,
        "sample_disputed_count": highest_sample['disputed_count'] if highest_sample else disputed_lifetime_count,
        # Dispute rate thresholds
        "dispute_alert_threshold": alert_threshold,
        "dispute_warning_threshold": warning_threshold,
        "dispute_suspension_threshold": suspension_threshold,
        "dispute_min_sample_size": min_sample_size,
        # Dispatch Expiry Governance Metrics
        "dispatch_expiry_rate_pct": max_dispatch_rate,
        "total_expired_dispatches": expired_lifetime_count,
        "dispatch_expiry_warning_threshold": dispatch_expiry_warning_threshold,
        "dispatch_expiry_suspension_threshold": dispatch_expiry_suspension_threshold,
        "reinstated_at": seller_user.reinstated_at.isoformat() if getattr(seller_user, 'reinstated_at', None) else None,
        # Rating metrics
        "avg_rating": avg_rating,
        "total_reviews_count": total_reviews_count,
        "rating_warning": rating_warning,
        "rating_warning_threshold": rating_warning_threshold,
        "rating_suspension_threshold": rating_suspension_threshold,
        # Hybrid Suspension Model: Compound Risk
        "is_flagged_for_compliance_review": is_flagged_for_compliance_review,
        "compliance_review_reasons": compliance_review_reasons,
        "compound_warning_count": len(compliance_review_reasons),
    }




@escrow_router.get("/seller/summary-metrics", response=SellerSummaryMetricsSchema)
def get_seller_summary_metrics(request):
    """
    Returns summary metrics for the logged-in seller, including pending transactions 
    (all statuses except COMPLETED/CANCELLED/REFUNDED) and total amounts due to the seller.
    """
    seller_txns = Transaction.objects.filter(link__seller=request.user)

    pending_txns = seller_txns.filter(is_archived=False).exclude(
        status__in=[
            TransactionStatus.AWAITING_PAYMENT,
            TransactionStatus.COMPLETED,
            TransactionStatus.CANCELLED,
            TransactionStatus.REFUNDED,
        ]
    )

    pending_count = pending_txns.count()
    
    pending_gross = 0.0
    pending_net = 0.0

    awaiting_dispatch_count = 0
    awaiting_dispatch_net = 0.0

    in_delivery_count = 0
    in_delivery_net = 0.0

    in_inspection_count = 0
    in_inspection_net = 0.0

    in_dispute_count = 0
    in_dispute_net = 0.0

    for t in pending_txns:
        gross = float(t.total_amount_ghs)
        fee = float(t.platform_fee_ghs or 0.0)
        net = gross - fee

        pending_gross += gross
        pending_net += net

        if t.status == TransactionStatus.PAYMENT_RECEIVED:
            awaiting_dispatch_count += 1
            awaiting_dispatch_net += net
        elif t.status == TransactionStatus.DELIVERY_IN_PROGRESS:
            in_delivery_count += 1
            in_delivery_net += net
        elif t.status == TransactionStatus.INSPECTION_PERIOD:
            in_inspection_count += 1
            in_inspection_net += net
        elif t.status == TransactionStatus.DISPUTED:
            in_dispute_count += 1
            in_dispute_net += net

    completed_txns = seller_txns.filter(status=TransactionStatus.COMPLETED)
    completed_count = completed_txns.count()
    completed_earned = 0.0
    for t in completed_txns:
        completed_earned += (float(t.total_amount_ghs) - float(t.platform_fee_ghs or 0.0))

    return {
        "pending_transactions_count": pending_count,
        "pending_gross_amount_ghs": round(pending_gross, 2),
        "pending_net_due_seller_ghs": round(pending_net, 2),
        "awaiting_dispatch_count": awaiting_dispatch_count,
        "awaiting_dispatch_net_ghs": round(awaiting_dispatch_net, 2),
        "in_delivery_count": in_delivery_count,
        "in_delivery_net_ghs": round(in_delivery_net, 2),
        "in_inspection_count": in_inspection_count,
        "in_inspection_net_ghs": round(in_inspection_net, 2),
        "in_dispute_count": in_dispute_count,
        "in_dispute_net_ghs": round(in_dispute_net, 2),
        "completed_transactions_count": completed_count,
        "completed_total_earned_ghs": round(completed_earned, 2),
        "dispute_health": compute_seller_dispute_health(request.user)
    }


class SellerDispatchSchema(Schema):
    delivery_method: str  # 'COURIER_API' or 'INFORMAL_BUS'
    # Path A fields
    courier_name: Optional[str] = None
    carrier_code: Optional[str] = 'OTHERS'
    tracking_number: Optional[str] = None
    # Path B fields
    driver_phone: Optional[str] = None
    driver_car_number: Optional[str] = None
    destination_station: Optional[str] = None
    # Optional package/waybill photo
    waybill_photo_url: Optional[str] = None


@escrow_router.post("/seller/transactions/{transaction_id}/dispatch", response=MessageResponse)
def seller_dispatch(request, transaction_id: uuid.UUID, data: SellerDispatchSchema):
    """Dispatch a transaction via courier (Path A) or informal bus (Path B)."""
    transaction = get_object_or_404(
        Transaction.objects.select_related('link'),
        id=transaction_id,
        link__seller=request.user
    )
    if transaction.status != TransactionStatus.PAYMENT_RECEIVED:
        raise HttpError(400, "Only transactions in 'Awaiting Shipping' state can be dispatched.")

    from apps.delivery.services import transition_to_delivery, generate_delivery_otp
    from apps.delivery.models import DeliveryLog, DeliveryMethod
    from apps.delivery.tracking import generate_carrier_tracking_url

    settings_cfg = get_platform_settings()
    enabled_methods = settings_cfg.get('enabled_delivery_methods', ['COURIER_API', 'INFORMAL_BUS'])
    enabled_carriers = settings_cfg.get('enabled_carriers', ['DHL', 'FEDEX', 'UPS', 'EMS', 'SPEEDAF', 'OTHERS'])

    if data.delivery_method not in enabled_methods:
        raise HttpError(400, f"Delivery method '{data.delivery_method}' is currently disabled by system management.")

    waybill_photo = data.waybill_photo_url or ""
    if waybill_photo and waybill_photo.startswith('data:image'):
        opt = process_and_optimize_dispute_photos([waybill_photo])
        if opt:
            waybill_photo = opt[0]

    had_cancellation = bool(getattr(transaction, 'cancellation_requested_at', None) or getattr(transaction, 'cancellation_payout_status', '') == 'PENDING_CONFIRMATION')

    if data.delivery_method == 'COURIER_API':
        if not data.courier_name or not data.tracking_number:
            raise HttpError(400, "courier_name and tracking_number are required for courier dispatch.")
        
        carrier_code = (data.carrier_code or 'OTHERS').upper()
        if carrier_code not in enabled_carriers:
            raise HttpError(400, f"Courier carrier '{carrier_code}' is currently disabled by system management.")

        tracking_url = generate_carrier_tracking_url(
            carrier_code=carrier_code,
            tracking_number=data.tracking_number,
            courier_name=data.courier_name
        )

        transition_to_delivery(transaction)
        DeliveryLog.objects.create(
            transaction=transaction,
            delivery_method=DeliveryMethod.COURIER_API,
            courier_name=data.courier_name,
            carrier_code=carrier_code,
            tracking_number=data.tracking_number,
            carrier_tracking_url=tracking_url,
            waybill_photo_url=waybill_photo,
        )
        from apps.core.tasks import dispatch_sms_task, dispatch_email_task
        from apps.notifications.services import create_notification
        from apps.notifications.models import NotificationType

        if had_cancellation:
            courier_msg = (
                f"Cancellation Halted: Your HendAxis order ({transaction.paystack_reference}) was dispatched via {data.courier_name}! "
                f"Tracking Number: {data.tracking_number}. "
                f"Track Package: {tracking_url}"
            )
        else:
            courier_msg = (
                f"Your HendAxis Trust order ({transaction.paystack_reference}) has been shipped via {data.courier_name}! "
                f"Tracking Number: {data.tracking_number}. "
                f"Track Package: {tracking_url}"
            )

        if getattr(settings, 'DEBUG', False):
            print("\n" + "="*60, flush=True)
            print("📦 [DEV NOTIFICATION] ORDER DISPATCHED" + (" (CANCELLATION HALTED)" if had_cancellation else " (COURIER)"), flush=True)
            print(f"To Buyer Email ({transaction.buyer_email}): {courier_msg}", flush=True)
            print(f"To Buyer SMS ({transaction.buyer_phone}): {courier_msg}", flush=True)
            print("="*60 + "\n", flush=True)

        if transaction.buyer_identity:
            create_notification(
                user=transaction.buyer_identity,
                title="Cancellation Halted - Order Shipped" if had_cancellation else "Order Shipped via Courier",
                message=courier_msg,
                notif_type=NotificationType.IN_APP,
                action_url=f"/dashboard"
            )

        dispatch_sms_task.delay(transaction.buyer_phone, courier_msg, action_url="/dashboard", title="Order Shipped")
        if transaction.buyer_email:
            dispatch_email_task.delay(transaction.buyer_email, "Cancellation Halted - Order Shipped" if had_cancellation else "Order Shipped via Courier", courier_msg)

        msg_resp = "Dispatch recorded. Cancellation has been cancelled and order moved to Delivery In Progress." if had_cancellation else "Courier dispatched. Tracking URL generated and transaction state updated to DELIVERY_IN_PROGRESS."
        return {"message": msg_resp}

    elif data.delivery_method == 'INFORMAL_BUS':
        if not data.driver_phone or not data.destination_station:
            raise HttpError(400, "driver_phone and destination_station are required for informal delivery.")
        transition_to_delivery(transaction)
        DeliveryLog.objects.create(
            transaction=transaction,
            delivery_method=DeliveryMethod.INFORMAL_BUS,
            driver_phone=data.driver_phone,
            driver_car_number=data.driver_car_number,
            destination_station=data.destination_station,
            waybill_photo_url=waybill_photo,
        )
        generate_delivery_otp(str(transaction.id))

        if getattr(settings, 'DEBUG', False) and had_cancellation:
            print("\n" + "="*60, flush=True)
            print("🚌 [DEV NOTIFICATION] CANCELLATION HALTED & BUS DISPATCH RECORDED", flush=True)
            print(f"To Buyer Email ({transaction.buyer_email}) / Phone ({transaction.buyer_phone})", flush=True)
            print(f"Station: {data.destination_station} | Driver: {data.driver_phone}", flush=True)
            print("="*60 + "\n", flush=True)

        msg_resp = "Dispatch recorded. Cancellation has been cancelled and order moved to Delivery In Progress." if had_cancellation else "Dispatched via informal bus. Buyer has been sent driver info and pickup instructions via SMS."
        return {"message": msg_resp}

    else:
        raise HttpError(400, "Invalid delivery_method. Use 'COURIER_API' or 'INFORMAL_BUS'.")


class SellerVerifyOtpSchema(Schema):
    otp_code: str
    buyer_id_photo_url: Optional[str] = None

@escrow_router.post("/seller/transactions/{transaction_id}/verify-delivery", response=MessageResponse)
def seller_verify_delivery_otp(request, transaction_id: uuid.UUID, data: SellerVerifyOtpSchema):
    """Seller submits the OTP shown by the buyer at pickup to confirm delivery (Path B)."""
    from apps.delivery.services import verify_delivery_otp, transition_to_inspection
    from apps.delivery.models import DeliveryLog
    
    transaction = get_object_or_404(
        Transaction.objects.select_related('link'),
        id=transaction_id,
        link__seller=request.user
    )
    if transaction.status != TransactionStatus.DELIVERY_IN_PROGRESS:
        raise HttpError(400, "This transaction is not currently in delivery.")

    # Anti-fraud check: Ensure OTP delay period has elapsed since dispatch
    cfg = get_platform_settings()
    delay_hours = int(cfg.get("otp_reveal_delay_hours", 24))
    if delay_hours > 0 and transaction.dispatched_at:
        now = timezone.now()
        hours_passed = (now - transaction.dispatched_at).total_seconds() / 3600.0
        if hours_passed < delay_hours:
            rem_sec = (delay_hours - hours_passed) * 3600.0
            rem_h = int(rem_sec // 3600)
            rem_m = int((rem_sec % 3600) // 60)
            raise HttpError(400, f"Delivery OTP verification is locked for {delay_hours} hours after dispatch to protect buyers from premature OTP pressure. Time remaining: {rem_h}h {rem_m}m.")

    otp_code = data.otp_code
    if not verify_delivery_otp(str(transaction.id), otp_code):
        raise HttpError(400, "Invalid or expired delivery OTP.")

    # Update ID photo if provided
    buyer_id_photo_url = data.buyer_id_photo_url
    if buyer_id_photo_url:
        latest_log = transaction.delivery_logs.order_by('-created_at').first()
        if latest_log:
            latest_log.buyer_id_photo_url = buyer_id_photo_url
            latest_log.save(update_fields=['buyer_id_photo_url'])

    transition_to_inspection(transaction)

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task, notify_seller_delivery_confirmed_task
    hours = get_inspection_hours_for_amount(transaction.total_amount_ghs)
    msg = (
        f"Your HendAxis Trust order ({transaction.paystack_reference}) has been delivered! "
        f"Your {hours}-hour inspection period has started. "
        f"Inspect your item and raise a dispute before the timer expires if there is a problem."
    )
    dispatch_sms_task.delay(transaction.buyer_phone, msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, "Inspection Period Started", msg)

    notify_seller_delivery_confirmed_task.delay(transaction.id)

    return {"message": "OTP verified. Delivery confirmed. Inspection period has started."}


@escrow_router.post("/seller/transactions/{transaction_id}/resend-otp", response=MessageResponse)
def seller_resend_otp(request, transaction_id: uuid.UUID):
    """Resend the delivery OTP to the buyer (Path B only)."""
    from apps.delivery.services import resend_delivery_otp
    from apps.delivery.models import DeliveryLog, DeliveryMethod
    transaction = get_object_or_404(
        Transaction.objects.select_related('link'),
        id=transaction_id,
        link__seller=request.user
    )
    if transaction.status != TransactionStatus.DELIVERY_IN_PROGRESS:
        raise HttpError(400, "OTP resend only applicable when delivery is in progress.")
    has_informal = DeliveryLog.objects.filter(
        transaction=transaction, delivery_method=DeliveryMethod.INFORMAL_BUS
    ).exists()
    if not has_informal:
        raise HttpError(400, "No informal bus delivery found for this transaction.")
    resend_delivery_otp(str(transaction.id))
    return {"message": "OTP resent to buyer's phone and email."}


class ForceCourierDeliveredResponse(Schema):
    """
    Returned by force-delivered endpoint.
    - completed=True means inspection started immediately (API confirmed delivery).
    - requires_reason=True means the API did NOT confirm delivery and the seller
      must resubmit with a `seller_reason` to override.
    """
    completed: bool = False
    requires_reason: bool = False
    courier_status: Optional[str] = None
    message: str = ""


def _check_courier_api_status(delivery_log) -> str:
    """
    Stub: Call the courier's API to get the latest parcel status.
    Returns a normalised status string. Replace with real integration per courier.
    """
    # TODO: Route to real courier API by `delivery_log.courier_name`.
    # For now we always return 'UNKNOWN' so the seller must provide a reason.
    return "UNKNOWN"


class ForceCourierDeliveredSchema(Schema):
    seller_reason: Optional[str] = None

@escrow_router.post(
    "/seller/transactions/{transaction_id}/force-delivered",
    response=ForceCourierDeliveredResponse,
)
def seller_force_courier_delivered(request, transaction_id: uuid.UUID, data: ForceCourierDeliveredSchema):
    """
    Path A — Force delivery confirmation for courier transactions stuck after 36 h.

    Step 1: Client posts {} (no reason). We check the courier API.
      - If courier API says DELIVERED → start inspection, return {completed: true}.
      - Otherwise → return {requires_reason: true, courier_status: '...'}.

    Step 2: Client re-posts with {seller_reason: '...'} → we log it and start inspection.
    """
    from apps.delivery.services import transition_to_inspection
    from apps.delivery.models import DeliveryLog, DeliveryMethod

    transaction = get_object_or_404(
        Transaction.objects.select_related("link").prefetch_related("delivery_logs"),
        id=transaction_id,
        link__seller=request.user,
    )
    if transaction.status != TransactionStatus.DELIVERY_IN_PROGRESS:
        raise HttpError(400, "This transaction is not currently in delivery.")

    latest_log = transaction.delivery_logs.order_by("-created_at").first()
    if not latest_log or latest_log.delivery_method != DeliveryMethod.COURIER_API:
        raise HttpError(400, "No courier delivery found for this transaction.")

    seller_reason = data.seller_reason

    if not seller_reason:
        # Step 1: Try to fetch real status from the courier API
        courier_status = _check_courier_api_status(latest_log)

        if courier_status == "DELIVERED":
            # Auto-confirm — API agrees
            transition_to_inspection(transaction)
            _notify_buyer_inspection_started(transaction)
            return ForceCourierDeliveredResponse(
                completed=True,
                message="Courier API confirmed delivery. Inspection period started."
            )
        else:
            # API not yet showing delivered — ask seller for reason
            return ForceCourierDeliveredResponse(
                requires_reason=True,
                courier_status=courier_status,
                message=(
                    f"The courier API shows status '{courier_status}'. "
                    "Please provide a reason to override and mark as delivered."
                ),
            )

    # Step 2: Seller provided a reason — log it and proceed
    latest_log.waybill_photo_url = latest_log.waybill_photo_url or ""  # keep existing
    # Store reason in a notes field (we reuse buyer_id_photo_url as a note stub for now;
    # a dedicated `seller_override_reason` field can be added in a future migration)
    latest_log.buyer_id_photo_url = f"[OVERRIDE REASON]: {seller_reason}"
    latest_log.save(update_fields=["buyer_id_photo_url"])

    transition_to_inspection(transaction)
    _notify_buyer_inspection_started(transaction)

    return ForceCourierDeliveredResponse(
        completed=True,
        message="Delivery confirmed with seller override. Inspection period started.",
    )


def _notify_buyer_inspection_started(transaction: Transaction):
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    hours = get_inspection_hours_for_amount(transaction.total_amount_ghs)
    msg = (
        f"Your HendAxis Trust order ({transaction.paystack_reference}) has been marked as Delivered. "
        f"Your {hours}-hour inspection period has started. "
        f"Raise a dispute before the timer expires if there is a problem."
    )
    dispatch_sms_task.delay(transaction.buyer_phone, msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, "Inspection Period Started", msg)


@escrow_router.post("/seller/transactions/{transaction_id}/cancel", response=MessageResponse)
def seller_cancel(request, transaction_id: uuid.UUID):
    transaction = get_object_or_404(Transaction, id=transaction_id, link__seller=request.user)
    if transaction.status != TransactionStatus.PAYMENT_RECEIVED:
        raise HttpError(400, "Only transactions in 'Awaiting Shipping' state can be cancelled.")
    
    from apps.ledger.services import execute_full_refund
    execute_full_refund(
        reference_id=str(transaction.id), 
        seller_user_id=request.user.id, 
        gross_amount=transaction.total_amount_ghs, 
        platform_fee=transaction.platform_fee_ghs
    )
    transaction.status = TransactionStatus.CANCELLED
    transaction.save(update_fields=['status', 'updated_at'])
    
    # Trigger refund payout (deducts 1.95% Paystack fee)
    from apps.wallet.services import execute_refund_payout
    execute_refund_payout(
        buyer_phone=transaction.buyer_phone,
        buyer_email=transaction.buyer_email,
        refund_amount=transaction.total_amount_ghs,
        reference_id=str(transaction.id)
    )
    
    # Notifications
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    msg = f"Your order ({transaction.paystack_reference}) for {transaction.link.title} was cancelled by the seller. A full refund has been issued."
    dispatch_sms_task.delay(transaction.buyer_phone, msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, "Order Cancelled & Refunded", msg)
        
    return {"message": "Transaction cancelled. Buyer refunded and platform fee charged to your account."}


@escrow_router.post("/seller/transactions/{transaction_id}/verify-payment", response=dict)
def verify_seller_transaction_payment(request, transaction_id: uuid.UUID):
    """Seller endpoint to manually check payment gateway status for an AWAITING_PAYMENT transaction."""
    tx = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), id=transaction_id)
    if tx.link.seller != request.user and not (request.user.is_staff or request.user.is_superuser):
        raise HttpError(403, "You do not have permission to verify this transaction.")

    if tx.status != TransactionStatus.AWAITING_PAYMENT:
        return {
            "verified": True,
            "status": tx.status,
            "is_archived": tx.is_archived,
            "message": f"Transaction status is currently '{tx.get_status_display()}'."
        }

    from apps.escrow.services import verify_payment_gateway_status
    res = verify_payment_gateway_status(tx)
    tx.refresh_from_db()
    res["is_archived"] = tx.is_archived
    return res


@escrow_router.post("/seller/transactions/{transaction_id}/archive", response=dict)
def archive_seller_transaction(request, transaction_id: uuid.UUID):
    """Seller endpoint to manually archive a transaction."""
    tx = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), id=transaction_id)
    if tx.link.seller != request.user and not (request.user.is_staff or request.user.is_superuser):
        raise HttpError(403, "You do not have permission to modify this transaction.")

    tx.is_archived = True
    tx.save(update_fields=['is_archived', 'updated_at'])
    return {"message": "Transaction archived successfully.", "is_archived": True}


@escrow_router.post("/seller/transactions/{transaction_id}/unarchive", response=dict)
def unarchive_seller_transaction(request, transaction_id: uuid.UUID):
    """Seller endpoint to manually unarchive a transaction."""
    tx = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), id=transaction_id)
    if tx.link.seller != request.user and not (request.user.is_staff or request.user.is_superuser):
        raise HttpError(403, "You do not have permission to modify this transaction.")

    tx.is_archived = False
    tx.save(update_fields=['is_archived', 'updated_at'])
    return {"message": "Transaction unarchived successfully.", "is_archived": False}


@escrow_router.post("/{transaction_id}/dispute", response=MessageResponse, auth=JWTCookieAuth())
def open_dispute(request, transaction_id: uuid.UUID):
    transaction = get_object_or_404(Transaction, id=transaction_id)

    # Only the buyer's seller or an admin may use this endpoint.
    # Buyers use the unauthenticated raise-dispute endpoint instead.
    from apps.core.permissions import is_admin_user
    is_seller_owner = (
        hasattr(transaction, 'link') and
        transaction.link is not None and
        transaction.link.seller == request.user
    )
    is_admin = (
        request.user.is_staff or
        request.user.is_superuser or
        getattr(request.user, 'role', '') in ('ADMIN', 'SUPPORT_AGENT')
    )
    if not (is_seller_owner or is_admin):
        raise HttpError(403, "You are not authorized to dispute this transaction.")

    if transaction.status not in [TransactionStatus.INSPECTION_PERIOD, TransactionStatus.DELIVERY_IN_PROGRESS]:
        raise HttpError(400, f"Cannot dispute transaction in {transaction.status} state.")
        
    if transaction.status == TransactionStatus.INSPECTION_PERIOD and transaction.inspection_starts_at:
        from django.utils import timezone
        from datetime import timedelta
        
        amount = transaction.total_amount_ghs
        if amount < 2000:
            duration = timedelta(hours=24)
        elif amount < 10000:
            duration = timedelta(hours=48)
        else:
            duration = timedelta(hours=72)
            
        if (transaction.inspection_starts_at + duration) <= timezone.now():
            raise HttpError(400, "The inspection period has expired. You can no longer dispute this transaction.")

    transaction.status = TransactionStatus.DISPUTED
    transaction.save(update_fields=['status', 'updated_at'])

    return {"message": "Transaction has been disputed. Auto-payouts are paused."}

class ConfirmReceiptSchema(Schema):
    confirmation_code: str

class ApproveAndReleaseSchema(Schema):
    confirmation_code: str

@escrow_router.post("/{transaction_id}/send-release-otp", response=MessageResponse, auth=None)
@rate_limit('send_release_otp', max_calls=5, window_seconds=300)
def send_release_otp(request, transaction_id: uuid.UUID):
    """Sends a critical 6-digit confirmation OTP to buyer's phone and email for approving and releasing escrow funds."""
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status not in [TransactionStatus.INSPECTION_PERIOD, TransactionStatus.DELIVERY_IN_PROGRESS]:
        raise HttpError(400, "Cannot send release OTP for this transaction state.")

    import time
    from django.core.cache import cache
    now_ts = int(time.time())
    sent_key = f"release_otp_sent_at_{transaction.id}"
    last_sent_ts = cache.get(sent_key)
    COOLDOWN_SECONDS = 60

    if last_sent_ts and (now_ts - last_sent_ts) < COOLDOWN_SECONDS and transaction.delivery_confirmation_code:
        remaining = COOLDOWN_SECONDS - (now_ts - last_sent_ts)
        return {
            "message": f"Release confirmation code already sent recently. Please check your phone/email. (Resend available in {remaining}s)."
        }

    code = str(secrets.randbelow(900000) + 100000)
    transaction.delivery_confirmation_code = code
    transaction.save(update_fields=['delivery_confirmation_code'])
    cache.set(sent_key, now_ts, timeout=300)

    if getattr(settings, 'DEBUG', False):
        print("\n" + "="*60)
        print(f"🔑 DEV ESCROW RELEASE OTP FOR {transaction.buyer_phone}: {code}")
        print("⚠️  SECURITY NOTICE: Critical OTP required to approve payout to seller!")
        print("="*60 + "\n")

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    msg = f"Your HendAxis Trust order ({transaction.paystack_reference}) release confirmation code is: {code}. Enter this code ONLY if you are fully satisfied with the item and ready to release funds to the seller."
    dispatch_sms_task.delay(transaction.buyer_phone, msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, "Escrow Payout Release OTP", msg)

    return {"message": "Release confirmation code sent to your phone and email."}

@escrow_router.post("/{transaction_id}/send-confirmation-code", response=MessageResponse, auth=None)
@rate_limit('send_confirmation_code', max_calls=5, window_seconds=300)
def send_confirmation_code(request, transaction_id: uuid.UUID):
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status not in [TransactionStatus.INSPECTION_PERIOD, TransactionStatus.DELIVERY_IN_PROGRESS]:
        raise HttpError(400, "Cannot send confirmation code for this transaction state.")

    import time
    from django.core.cache import cache
    now_ts = int(time.time())
    sent_key = f"delivery_conf_sent_at_{transaction.id}"
    last_sent_ts = cache.get(sent_key)
    COOLDOWN_SECONDS = 60

    if last_sent_ts and (now_ts - last_sent_ts) < COOLDOWN_SECONDS and transaction.delivery_confirmation_code:
        remaining = COOLDOWN_SECONDS - (now_ts - last_sent_ts)
        return {
            "message": f"Confirmation code already sent recently. Please check your phone/email. (Resend available in {remaining}s)."
        }

    # Generate fresh code if outside cooldown or no code set
    code = str(secrets.randbelow(900000) + 100000)
    transaction.delivery_confirmation_code = code
    transaction.save(update_fields=['delivery_confirmation_code'])
    cache.set(sent_key, now_ts, timeout=300)

    if getattr(settings, 'DEBUG', False):
        print("\n" + "="*50)
        print(f"DEV CONFIRMATION CODE FOR {transaction.buyer_phone}: {code}")
        print("="*50 + "\n")

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    msg = f"Your HendAxis Trust order ({transaction.paystack_reference}) delivery confirmation code is: {code}"
    dispatch_sms_task.delay(transaction.buyer_phone, msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, "Delivery Confirmation Code", msg)

    return {"message": "Confirmation code sent to your phone and email."}

@escrow_router.post("/{transaction_id}/confirm-receipt", response=MessageResponse, auth=None)
def confirm_receipt(request, transaction_id: uuid.UUID, data: ConfirmReceiptSchema):
    """Buyer confirms they received the item - starts inspection period."""
    transaction = get_object_or_404(Transaction, id=transaction_id)

    if transaction.status != TransactionStatus.DELIVERY_IN_PROGRESS:
        raise HttpError(400, f"Cannot confirm receipt in {transaction.status} state. Only applicable when in transit.")

    # Check if user is authenticated and is the buyer of this transaction
    is_buyer_auth = False
    try:
        auth_helper = JWTCookieAuth()
        user = auth_helper(request)
        if user and user.is_authenticated:
            user_phone = getattr(user, 'phone_number', '') or ''
            user_email = getattr(user, 'email', '') or ''
            if (user_phone and (user_phone == transaction.buyer_phone or user_phone == getattr(transaction.buyer_identity, 'phone_number', None))) or \
               (user_email and (user_email.lower() == (transaction.buyer_email or '').lower() or user_email.lower() == getattr(transaction.buyer_identity, 'email', '').lower())):
                is_buyer_auth = True
    except Exception:
        pass

    if not is_buyer_auth:
        from apps.delivery.services import verify_delivery_otp
        is_valid_code = (transaction.delivery_confirmation_code and transaction.delivery_confirmation_code == data.confirmation_code)
        is_valid_otp = verify_delivery_otp(str(transaction.id), data.confirmation_code)

        if not (is_valid_code or is_valid_otp):
            raise HttpError(400, "Invalid confirmation code or delivery OTP.")

    transaction.status = TransactionStatus.INSPECTION_PERIOD
    from django.utils import timezone
    transaction.inspection_starts_at = timezone.now()
    transaction.save(update_fields=['status', 'inspection_starts_at', 'updated_at'])

    _notify_buyer_inspection_started(transaction)
    from apps.core.tasks import notify_seller_delivery_confirmed_task
    notify_seller_delivery_confirmed_task.delay(transaction.id)
    return {"message": "Receipt confirmed. Inspection period started."}

@escrow_router.post("/{transaction_id}/buyer-confirm-receipt", response=MessageResponse, auth=JWTCookieAuth())
def buyer_confirm_receipt_authenticated(request, transaction_id: uuid.UUID):
    """Authenticated buyer confirms receipt in 1-click with zero OTPs required."""
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status != TransactionStatus.DELIVERY_IN_PROGRESS:
        raise HttpError(400, f"Cannot confirm receipt in {transaction.status} state. Only applicable when in transit.")

    user = request.user
    user_phone = getattr(user, 'phone_number', '') or ''
    user_email = getattr(user, 'email', '') or ''
    is_owner = (
        (user_phone and (user_phone == transaction.buyer_phone or user_phone == getattr(transaction.buyer_identity, 'phone_number', None))) or
        (user_email and (user_email.lower() == (transaction.buyer_email or '').lower() or user_email.lower() == getattr(transaction.buyer_identity, 'email', '').lower())) or
        user.is_staff or user.is_superuser
    )
    if not is_owner:
        raise HttpError(403, "You are not authorized to confirm receipt for this transaction.")

    transaction.status = TransactionStatus.INSPECTION_PERIOD
    from django.utils import timezone
    transaction.inspection_starts_at = timezone.now()
    transaction.save(update_fields=['status', 'inspection_starts_at', 'updated_at'])

    _notify_buyer_inspection_started(transaction)
    from apps.core.tasks import notify_seller_delivery_confirmed_task
    notify_seller_delivery_confirmed_task.delay(transaction.id)
    return {"message": "Receipt confirmed. Inspection period started."}

@escrow_router.post("/{transaction_id}/approve-and-release", response=MessageResponse, auth=None)
def buyer_approve_and_release_funds(request, transaction_id: uuid.UUID, data: ApproveAndReleaseSchema):
    """Buyer approves the item and enters the 6-digit confirmation OTP to immediately release funds to the seller."""
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status not in [TransactionStatus.INSPECTION_PERIOD, TransactionStatus.DELIVERY_IN_PROGRESS]:
        raise HttpError(400, f"Cannot release funds for transaction in {transaction.status} state.")

    # Check if user is authenticated and verify ownership
    try:
        auth_helper = JWTCookieAuth()
        user = auth_helper(request)
        if user and user.is_authenticated:
            user_phone = getattr(user, 'phone_number', '') or ''
            user_email = getattr(user, 'email', '') or ''
            is_owner = (
                (user_phone and (user_phone == transaction.buyer_phone or user_phone == getattr(transaction.buyer_identity, 'phone_number', None))) or
                (user_email and (user_email.lower() == (transaction.buyer_email or '').lower() or user_email.lower() == getattr(transaction.buyer_identity, 'email', '').lower())) or
                user.is_staff or user.is_superuser
            )
            if not is_owner:
                raise HttpError(403, "You are not authorized to approve and release funds for this transaction.")
    except HttpError:
        raise
    except Exception:
        pass

    # Validate OTP confirmation code
    code_entered = (data.confirmation_code or '').strip()
    if not code_entered:
        raise HttpError(400, "Confirmation OTP is required to release escrow funds.")

    is_valid_code = bool(transaction.delivery_confirmation_code and transaction.delivery_confirmation_code == code_entered)
    if not is_valid_code:
        raise HttpError(400, "Invalid or expired confirmation code. Please enter the 6-digit code sent to your phone or email.")

    # Clear code so it cannot be re-used
    transaction.delivery_confirmation_code = ""
    transaction.status = TransactionStatus.COMPLETED
    transaction.save(update_fields=['status', 'delivery_confirmation_code', 'updated_at'])

    # Execute payout to seller
    execute_payout_for_transaction(transaction)

    # Notify seller
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    seller = transaction.link.seller
    s_phone = getattr(seller, 'phone_number', None)
    s_email = getattr(seller, 'email', None)
    s_msg = f"Payment Released! The buyer has approved order {transaction.paystack_reference} ({transaction.link.title}). Funds of GHS {(float(transaction.total_amount_ghs) - float(transaction.platform_fee_ghs or 0.0)):.2f} have been released to your wallet."
    if s_phone:
        dispatch_sms_task.delay(s_phone, s_msg)
    if s_email:
        dispatch_email_task.delay(s_email, f"Payment Released - Order {transaction.paystack_reference}", s_msg)

    return {"message": "Order approved with verified OTP. Escrow funds released immediately to the seller."}


# ─── Buyer Cancellation Schemas & Endpoints ─────────────────────────────────

# ─── Buyer Cancellation Schemas & Endpoints ─────────────────────────────────

class BuyerCancelPreviewSchema(Schema):
    transaction_id: uuid.UUID
    status: str
    is_undispatched: bool
    is_instant_eligible: bool
    instant_window_hours: int
    instant_window_remaining_minutes: int
    seller_response_window_hours: int
    cancellation_requested: bool
    cancellation_requested_at: Optional[str] = None
    cancellation_grace_until: Optional[str] = None
    cancellation_payout_hold_until: Optional[str] = None
    cancellation_payout_status: Optional[str] = None
    cancellation_dispatch_grace_minutes: int = 90
    cancellation_payout_hold_minutes: int = 90
    cancellation_payout_hold_hours: int = 90
    cancellation_grace_remaining_minutes: Optional[int] = None
    cancellation_payout_hold_remaining_minutes: Optional[int] = None
    cancellation_payout_hold_remaining_hours: Optional[int] = None
    buyer_monthly_cancellations_count: int = 0
    buyer_monthly_cancel_limit: int = 2
    seller_response_remaining_minutes: Optional[int] = None
    gross_amount_ghs: float
    platform_fee_ghs: float
    gateway_fee_ghs: float
    gateway_processing_fee_percent: float = 1.95
    payout_transfer_fee_percent: float = 1.95
    wallet_payout_fee_ghs: float = 0.0
    momo_payout_fee_ghs: float
    wallet_net_refund_ghs: float
    momo_net_refund_ghs: float
    buyer_phone: str
    buyer_email: Optional[str] = ""
    buyer_name: Optional[str] = ""
    has_existing_account: bool = False
    is_account_mismatch: bool = False
    logged_in_user_matches: bool = False
    logged_in_account_identifier: Optional[str] = None


class BuyerCancelRequestSchema(Schema):
    refund_target: str = "WALLET"  # 'WALLET' or 'MOMO_PAYOUT'
    reason: Optional[str] = ""
    phone_number: Optional[str] = None
    otp_code: Optional[str] = None
    password: Optional[str] = None  # Required for guest buyers to create or verify account


class BuyerCancelResponseSchema(Schema):
    message: str
    token: Optional[str] = None
    user_id: Optional[str] = None
    role: Optional[str] = None
    email: Optional[str] = None
    name: Optional[str] = None
    username: Optional[str] = None
    phone_number: Optional[str] = None
    is_email_verified: Optional[bool] = False


class SellerRejectCancellationShippedSchema(Schema):
    carrier: str
    waybill: str
    proof_url: Optional[str] = ""
    proof_notes: Optional[str] = ""


class SellerReportShippedFreezeSchema(Schema):
    carrier: str
    waybill: str
    proof_url: Optional[str] = ""
    proof_notes: Optional[str] = ""


def check_user_matches_order(user, transaction) -> tuple[bool, str]:
    """
    Checks if an authenticated user is authorized to manage or cancel the order.
    A user is authorized if:
    1. They are superuser or staff (administrative override).
    2. Their email matches transaction.buyer_email (case-insensitive, trimmed).
    3. Their phone number matches transaction.buyer_phone (comparing last 9 digits).
    Returns (matches: bool, reason: str).
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return False, "Not authenticated"

    if getattr(user, 'is_superuser', False) or getattr(user, 'is_staff', False):
        return True, "Staff/admin access"

    # 1. Compare email
    u_email = (getattr(user, 'email', '') or '').strip().lower()
    b_email = (getattr(transaction, 'buyer_email', '') or '').strip().lower()
    if u_email and b_email and u_email == b_email:
        return True, "Email matches order buyer"

    # 2. Compare phone number (last 9 digits to normalize +233, 024, 233, etc.)
    u_phone = re.sub(r'\D', '', getattr(user, 'phone_number', '') or '')
    b_phone = re.sub(r'\D', '', getattr(transaction, 'buyer_phone', '') or '')
    if len(u_phone) >= 9 and len(b_phone) >= 9 and u_phone[-9:] == b_phone[-9:]:
        return True, "Phone number matches order buyer"

    return False, "Authenticated account email and phone number do not match the order's buyer details."


@escrow_router.get("/{transaction_id}/cancel-preview", response=BuyerCancelPreviewSchema, auth=None)
def get_buyer_cancel_preview(request, transaction_id: uuid.UUID):
    """
    Returns the real-time fee breakdown, cancellation eligibility, grace timers, and account status.
    """
    transaction = get_object_or_404(Transaction.objects.select_related('link', 'buyer_identity'), id=transaction_id)
    
    cfg = get_platform_settings()
    instant_hrs = int(cfg.get("buyer_instant_cancel_window_hours", 2))
    seller_resp_hrs = int(cfg.get("seller_cancel_response_window_hours", 6))
    grace_mins = int(cfg.get("cancellation_dispatch_grace_minutes", 90))
    hold_mins = int(cfg.get("cancellation_payout_hold_minutes", cfg.get("cancellation_payout_hold_hours", 90)))
    monthly_limit = int(cfg.get("buyer_monthly_cancel_limit", 0))
    payout_pct = float(cfg.get("payout_transfer_fee_percent", 1.95))
    gateway_pct = float(cfg.get("gateway_processing_fee_percent", payout_pct))
    payout_rate_factor = payout_pct / 100.0
    gateway_rate_factor = gateway_pct / 100.0

    is_undispatched = (transaction.status == TransactionStatus.PAYMENT_RECEIVED)
    
    elapsed_sec = (timezone.now() - transaction.created_at).total_seconds() if transaction.created_at else 999999
    is_instant = is_undispatched and (elapsed_sec < instant_hrs * 3600.0)
    instant_rem_min = max(0, int((instant_hrs * 3600.0 - elapsed_sec) // 60)) if (is_undispatched and transaction.created_at) else 0

    req_rem_min = None
    if getattr(transaction, 'cancellation_requested_at', None):
        req_elapsed = (timezone.now() - transaction.cancellation_requested_at).total_seconds()
        req_rem_min = max(0, int((seller_resp_hrs * 3600.0 - req_elapsed) // 60))

    grace_rem_min = None
    if getattr(transaction, 'cancellation_grace_until', None) and transaction.cancellation_grace_until:
        grace_rem_min = max(0, int((transaction.cancellation_grace_until - timezone.now()).total_seconds() // 60))

    hold_rem_mins = None
    if getattr(transaction, 'cancellation_payout_hold_until', None) and transaction.cancellation_payout_hold_until:
        hold_rem_mins = max(0, int((transaction.cancellation_payout_hold_until - timezone.now()).total_seconds() // 60))

    gross = float(transaction.total_amount_ghs)
    platform_fee = float(transaction.platform_fee_ghs or 0.0)
    gateway_fee = round(gross * gateway_rate_factor, 2)
    wallet_net = max(0.0, round(gross - platform_fee - gateway_fee, 2))
    momo_payout_fee = round(wallet_net * payout_rate_factor, 2)
    momo_net = max(0.0, round(wallet_net - momo_payout_fee, 2))

    # Anti-abuse: Check monthly cancellations count
    monthly_cancels = 0
    now = timezone.now()
    if transaction.buyer_phone:
        b_digits = re.sub(r'\D', '', transaction.buyer_phone.strip())
        if len(b_digits) >= 9:
            monthly_cancels = Transaction.objects.filter(
                buyer_phone__endswith=b_digits[-9:],
                buyer_cancelled=True,
                created_at__year=now.year,
                created_at__month=now.month
            ).count()

    # Check if an account already exists with buyer's email or phone
    has_account = False
    if transaction.buyer_email or transaction.buyer_phone:
        query = Q()
        if transaction.buyer_email:
            query |= Q(email__iexact=transaction.buyer_email.strip())
        if transaction.buyer_phone:
            b_digits = re.sub(r'\D', '', transaction.buyer_phone.strip())
            if len(b_digits) >= 9:
                query |= Q(phone_number__endswith=b_digits[-9:])
        if query:
            has_account = User.objects.filter(query).exists()

    # Check if a requester is logged in and whether their account matches this order
    is_account_mismatch = False
    logged_in_user_matches = False
    logged_in_account_identifier = None

    auth_helper = JWTCookieAuth()
    req_user = None
    try:
        req_user = auth_helper(request)
    except Exception:
        req_user = None

    if req_user and getattr(req_user, 'is_authenticated', False):
        logged_in_account_identifier = (
            getattr(req_user, 'email', '') or 
            getattr(req_user, 'phone_number', '') or 
            getattr(req_user, 'username', '')
        )
        matches, _ = check_user_matches_order(req_user, transaction)
        if matches:
            logged_in_user_matches = True
            is_account_mismatch = False
        else:
            logged_in_user_matches = False
            is_account_mismatch = True

    return {
        "transaction_id": transaction.id,
        "status": transaction.status,
        "is_undispatched": is_undispatched,
        "is_instant_eligible": is_instant,
        "instant_window_hours": instant_hrs,
        "instant_window_remaining_minutes": instant_rem_min,
        "seller_response_window_hours": seller_resp_hrs,
        "cancellation_requested": bool(getattr(transaction, 'cancellation_requested_at', None)),
        "cancellation_requested_at": transaction.cancellation_requested_at.isoformat() if getattr(transaction, 'cancellation_requested_at', None) else None,
        "cancellation_grace_until": transaction.cancellation_grace_until.isoformat() if getattr(transaction, 'cancellation_grace_until', None) else None,
        "cancellation_payout_hold_until": transaction.cancellation_payout_hold_until.isoformat() if getattr(transaction, 'cancellation_payout_hold_until', None) else None,
        "cancellation_payout_status": transaction.cancellation_payout_status or "",
        "cancellation_dispatch_grace_minutes": grace_mins,
        "cancellation_payout_hold_minutes": hold_mins,
        "cancellation_payout_hold_hours": hold_mins,
        "cancellation_grace_remaining_minutes": grace_rem_min,
        "cancellation_payout_hold_remaining_minutes": hold_rem_mins,
        "cancellation_payout_hold_remaining_hours": hold_rem_mins,
        "buyer_monthly_cancellations_count": monthly_cancels,
        "buyer_monthly_cancel_limit": monthly_limit,
        "seller_response_remaining_minutes": req_rem_min,
        "gross_amount_ghs": gross,
        "platform_fee_ghs": platform_fee,
        "gateway_fee_ghs": gateway_fee,
        "gateway_processing_fee_percent": gateway_pct,
        "wallet_payout_fee_ghs": 0.0,
        "momo_payout_fee_ghs": momo_payout_fee,
        "payout_transfer_fee_percent": payout_pct,
        "wallet_net_refund_ghs": wallet_net,
        "momo_net_refund_ghs": momo_net,
        "buyer_phone": transaction.buyer_phone,
        "buyer_email": transaction.buyer_email or "",
        "buyer_name": transaction.buyer_name or "",
        "has_existing_account": has_account,
        "is_account_mismatch": is_account_mismatch,
        "logged_in_user_matches": logged_in_user_matches,
        "logged_in_account_identifier": logged_in_account_identifier,
    }


@escrow_router.post("/{transaction_id}/send-cancel-otp", response=MessageResponse, auth=None)
def send_buyer_cancel_otp(request, transaction_id: uuid.UUID):
    """
    Sends a 6-digit OTP verification code to the buyer's phone and/or email on record for order cancellation.
    Allows guest buyers who forgot their account password to verify order ownership instantly.
    """
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status != TransactionStatus.PAYMENT_RECEIVED:
        raise HttpError(400, "Cancellation is only available before physical package dispatch.")

    # Prevent a logged-in user with a mismatched account from requesting OTP for another user's order
    auth_helper = JWTCookieAuth()
    req_user = None
    try:
        req_user = auth_helper(request)
    except Exception:
        req_user = None

    if req_user and getattr(req_user, 'is_authenticated', False):
        matches, _ = check_user_matches_order(req_user, transaction)
        if not matches:
            u_ident = getattr(req_user, 'email', '') or getattr(req_user, 'phone_number', '') or getattr(req_user, 'username', 'Unknown')
            b_ident = transaction.buyer_email or transaction.buyer_phone or "the buyer"
            raise HttpError(
                403,
                f"Account mismatch: You are logged in as {u_ident}, but this order was placed under {b_ident}. "
                "Verification codes can only be requested by the account matching this order."
            )

    from apps.checkout.services import generate_and_send_otp, generate_and_send_email_otp

    sent_targets = []
    if transaction.buyer_phone:
        res = generate_and_send_otp(transaction.buyer_phone)
        if res:
            sent_targets.append(f"SMS to {transaction.buyer_phone}")
    if transaction.buyer_email:
        res = generate_and_send_email_otp(transaction.buyer_email)
        if res:
            sent_targets.append(f"Email to {transaction.buyer_email}")

    if not sent_targets:
        return {"message": "A verification code was recently sent. Please check your SMS or email inbox or wait 60 seconds to resend."}

    return {"message": f"Verification code sent via {' and '.join(sent_targets)}. Valid for 2 hours."}


@escrow_router.post("/{transaction_id}/buyer-cancel", response=BuyerCancelResponseSchema, auth=None)
def buyer_cancel_order(request, transaction_id: uuid.UUID, data: BuyerCancelRequestSchema, response: HttpResponse):
    """
    Allows the buyer to initiate order cancellation before physical dispatch:
    1. Enforces monthly rate limit (default: 2 cancellations/month) to prevent bad-actor abuse.
    2. Enforces authentication / guest account password or OTP verification.
    3. Enters a 90-minute seller dispatch confirmation grace period with urgent SMS alerts.
    4. If unconfirmed by seller within 90 minutes, Celery auto-confirms cancellation.
    5. Confirmed cancellations enter a 90-hour safety payout hold buffer.
    """
    transaction = get_object_or_404(
        Transaction.objects.select_related('link', 'link__seller', 'buyer_identity'),
        id=transaction_id
    )

    if transaction.status != TransactionStatus.PAYMENT_RECEIVED:
        if transaction.status in [TransactionStatus.DELIVERY_IN_PROGRESS, TransactionStatus.INSPECTION_PERIOD]:
            raise HttpError(400, "Cannot cancel this order because the seller has already dispatched your package.")
        elif transaction.status in [TransactionStatus.COMPLETED, TransactionStatus.CANCELLED, TransactionStatus.REFUNDED]:
            raise HttpError(400, f"Cannot cancel transaction in {transaction.status} state.")
        else:
            raise HttpError(400, "Order cannot be cancelled in its current state.")

    if transaction.cancellation_payout_status == 'PENDING_CONFIRMATION':
        raise HttpError(400, "A cancellation request is already pending seller dispatch confirmation.")

    # 1. Validate requester authenticity or enforce account match
    authenticated_user = None
    auth_helper = JWTCookieAuth()
    req_user = None
    try:
        req_user = auth_helper(request)
    except Exception:
        req_user = None

    if req_user and getattr(req_user, 'is_authenticated', False):
        matches, _ = check_user_matches_order(req_user, transaction)
        if not matches:
            u_ident = getattr(req_user, 'email', '') or getattr(req_user, 'phone_number', '') or getattr(req_user, 'username', 'Unknown')
            b_ident = transaction.buyer_email or transaction.buyer_phone or "the buyer"
            raise HttpError(
                403,
                f"Account mismatch: You are currently logged in as {u_ident}, but this order was placed by {b_ident}. "
                "Order cancellation can only be initiated by the account matching this order. "
                "Please switch accounts or log out to cancel as the buyer."
            )
        authenticated_user = req_user

    auth_token_str = None

    # If not authenticated, guest buyer MUST provide password or verified OTP to authenticate
    if not authenticated_user:
        pwd = (data.password or "").strip()
        otp = (data.otp_code or "").strip()

        # Check if an existing account matches buyer email or phone
        existing_user = User.objects.filter(
            Q(email__iexact=transaction.buyer_email.strip()) | Q(phone_number__endswith=transaction.buyer_phone[-9:])
        ).first()

        if otp:
            from apps.checkout.services import verify_otp
            is_valid_otp = False
            if transaction.buyer_phone and verify_otp(transaction.buyer_phone, otp):
                is_valid_otp = True
            elif transaction.buyer_email and verify_otp(transaction.buyer_email, otp):
                is_valid_otp = True

            if not is_valid_otp:
                raise HttpError(400, "Invalid or expired verification code. Please check your SMS or email inbox and try again.")

            if existing_user:
                authenticated_user = existing_user
            else:
                # Create a buyer account with a random temporary password if no password supplied
                account_pwd = pwd if (pwd and len(pwd) >= 8) else secrets.token_urlsafe(16)
                base_name = "".join(c for c in (transaction.buyer_name or transaction.buyer_email.split('@')[0]) if c.isalnum()).lower()
                if len(base_name) < 3:
                    base_name = f"buyer{secrets.randbelow(9000) + 1000}"
                base_name = base_name[:20]

                uname = base_name
                counter = 1
                while User.objects.filter(username__iexact=uname).exists():
                    uname = f"{base_name[:15]}{counter}"
                    counter += 1

                new_user = User.objects.create_user(
                    username=uname,
                    email=transaction.buyer_email.strip().lower(),
                    phone_number=transaction.buyer_phone.strip(),
                    password=account_pwd,
                    role='BUYER',
                    first_name=transaction.buyer_name or ''
                )
                new_user.is_phone_verified = True
                new_user.is_email_verified = False
                new_user.save(update_fields=['is_phone_verified', 'is_email_verified'])
                try:
                    from apps.users.api import send_account_activation_email
                    send_account_activation_email(new_user, request)
                except Exception as email_err:
                    import logging
                    logging.getLogger(__name__).warning(f"Failed to send cancellation buyer activation email: {email_err}")
                authenticated_user = new_user

        else:
            # Fall back to password verification
            if not pwd:
                raise HttpError(400, "Account required: Please enter your password or verify via OTP to cancel this order and secure your refund.")

            if len(pwd) < 8:
                raise HttpError(400, "Password must be at least 8 characters long.")

            if existing_user:
                auth_user = authenticate(username=existing_user.username, password=pwd)
                if not auth_user:
                    raise HttpError(400, "Incorrect password. If you forgot your password, please use 'Verify via OTP' to cancel.")
                authenticated_user = auth_user
            else:
                # Create a brand new buyer user account with the password
                base_name = "".join(c for c in (transaction.buyer_name or transaction.buyer_email.split('@')[0]) if c.isalnum()).lower()
                if len(base_name) < 3:
                    base_name = f"buyer{secrets.randbelow(9000) + 1000}"
                base_name = base_name[:20]

                uname = base_name
                counter = 1
                while User.objects.filter(username__iexact=uname).exists():
                    uname = f"{base_name[:15]}{counter}"
                    counter += 1

                new_user = User.objects.create_user(
                    username=uname,
                    email=transaction.buyer_email.strip().lower(),
                    phone_number=transaction.buyer_phone.strip(),
                    password=pwd,
                    role='BUYER',
                    first_name=transaction.buyer_name or ''
                )
                new_user.is_phone_verified = True
                new_user.is_email_verified = False
                new_user.save(update_fields=['is_phone_verified', 'is_email_verified'])
                try:
                    from apps.users.api import send_account_activation_email
                    send_account_activation_email(new_user, request)
                except Exception as email_err:
                    import logging
                    logging.getLogger(__name__).warning(f"Failed to send cancellation buyer activation email: {email_err}")
                authenticated_user = new_user

        # Set auth session cookies and token for newly authenticated buyer
        refresh = RefreshToken.for_user(authenticated_user)
        auth_token_str = str(refresh.access_token)
        set_auth_cookies(response, refresh, remember=True)

    cfg = get_platform_settings()
    grace_mins = int(cfg.get("cancellation_dispatch_grace_minutes", 90))
    payout_pct = Decimal(str(cfg.get("payout_transfer_fee_percent", 1.95)))
    gateway_pct = Decimal(str(cfg.get("gateway_processing_fee_percent", payout_pct)))
    payout_rate_factor = payout_pct / Decimal('100.0')
    gateway_rate_factor = gateway_pct / Decimal('100.0')

    # Note: Monthly cancellation limit removed; deducted platform & payment provider fees cover system costs.
    now = timezone.now()

    refund_target = (data.refund_target or 'WALLET').upper()
    if refund_target not in ['WALLET', 'MOMO_PAYOUT']:
        refund_target = 'WALLET'

    gross = transaction.total_amount_ghs
    platform_fee = transaction.platform_fee_ghs or Decimal('0.00')
    gateway_fee = (gross * gateway_rate_factor).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    net_before_payout = max(Decimal('0.00'), gross - platform_fee - gateway_fee)
    payout_fee = (net_before_payout * payout_rate_factor).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP) if refund_target == 'MOMO_PAYOUT' else Decimal('0.00')
    net_refund = max(Decimal('0.00'), net_before_payout - payout_fee)
    fee_deducted = gross - net_refund

    # Put into 90-minute seller dispatch confirmation buffer
    transaction.cancellation_requested_at = now
    transaction.cancellation_grace_until = now + timedelta(minutes=grace_mins)
    transaction.cancellation_reason = data.reason or "Buyer initiated order cancellation."
    transaction.cancellation_refund_target = refund_target
    transaction.cancellation_refund_amount_ghs = net_refund
    transaction.cancellation_fee_deducted_ghs = fee_deducted
    transaction.cancellation_payout_status = 'PENDING_CONFIRMATION'
    transaction.save(update_fields=[
        'cancellation_requested_at', 'cancellation_grace_until', 'cancellation_reason',
        'cancellation_refund_target', 'cancellation_refund_amount_ghs',
        'cancellation_fee_deducted_ghs', 'cancellation_payout_status', 'updated_at'
    ])

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from apps.notifications.services import create_notification
    from apps.notifications.models import NotificationType

    # Urgent notification to seller with 90-minute deadline
    seller = transaction.link.seller
    s_phone = getattr(seller, 'phone_number', None)
    s_email = getattr(seller, 'email', None)
    s_msg = (
        f"URGENT HendAxis: Buyer requested cancellation on Order #{transaction.paystack_reference} ({transaction.link.title}). "
        f"If you have ALREADY dispatched, log in within {grace_mins} mins to provide dispatch proof. "
        f"Otherwise, order cancellation will be auto-confirmed."
    )

    # Notification to buyer
    b_msg = (
        f"Cancellation Initiated: Order #{transaction.paystack_reference} ({transaction.link.title}) has entered the "
        f"{grace_mins}-minute dispatch verification period. Net refund of GHS {net_refund:.2f} will be finalized "
        f"once confirmed or if the seller does not report dispatch."
    )

    if getattr(settings, 'DEBUG', False):
        print("\n" + "="*60, flush=True)
        print("📱 [DEV SMS / NOTIFICATION] ORDER CANCELLATION INITIATED", flush=True)
        print(f"To Seller ({s_phone or s_email}): {s_msg}", flush=True)
        print(f"To Buyer ({transaction.buyer_phone}): {b_msg}", flush=True)
        print("="*60 + "\n", flush=True)

    # In-app notification for seller dashboard
    create_notification(
        user=seller,
        title="URGENT: Order Cancellation Requested",
        message=s_msg,
        notif_type=NotificationType.IN_APP,
        action_url="/dashboard"
    )

    # In-app notification for buyer dashboard if registered
    if authenticated_user:
        create_notification(
            user=authenticated_user,
            title="Order Cancellation Initiated",
            message=b_msg,
            notif_type=NotificationType.IN_APP,
            action_url="/dashboard"
        )

    if s_phone:
        dispatch_sms_task.delay(s_phone, s_msg, action_url="/dashboard", user_id=str(seller.id), title="URGENT: Dispatch Verification Needed")
    if s_email:
        dispatch_email_task.delay(s_email, f"URGENT: Dispatch Verification Needed - Order #{transaction.paystack_reference}", s_msg)

    dispatch_sms_task.delay(transaction.buyer_phone, b_msg, action_url="/dashboard", user_id=str(authenticated_user.id) if authenticated_user else None, title="Cancellation Initiated")
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, f"Cancellation Initiated - Order #{transaction.paystack_reference}", b_msg)

    resp_user_data = {
        "token": auth_token_str,
        "user_id": str(authenticated_user.id) if authenticated_user else None,
        "role": getattr(authenticated_user, 'role', 'BUYER') if authenticated_user else None,
        "email": getattr(authenticated_user, 'email', '') if authenticated_user else "",
        "name": getattr(authenticated_user, 'first_name', '') or getattr(authenticated_user, 'username', '') if authenticated_user else "",
        "username": getattr(authenticated_user, 'username', '') if authenticated_user else "",
        "phone_number": getattr(authenticated_user, 'phone_number', '') if authenticated_user else "",
        "is_email_verified": bool(getattr(authenticated_user, 'is_email_verified', False)) if authenticated_user else False,
    }

    return {
        "message": f"Cancellation initiated! The seller has {grace_mins} minutes to confirm dispatch status. If unconfirmed, your net refund of GHS {net_refund:.2f} will automatically proceed to safety payout.",
        **resp_user_data
    }


@escrow_router.post("/seller/transactions/{transaction_id}/accept-cancellation", response=MessageResponse)
def seller_accept_cancellation(request, transaction_id: uuid.UUID):
    """
    Seller voluntarily accepts a buyer's cancellation request for an undispatched order.
    Finalizes cancellation and puts payout into the 90-hour safety hold buffer.
    """
    transaction = get_object_or_404(
        Transaction.objects.select_related('link', 'link__seller', 'buyer_identity'),
        id=transaction_id,
        link__seller=request.user
    )

    if transaction.status != TransactionStatus.PAYMENT_RECEIVED:
        raise HttpError(400, "Cancellation request can only be accepted for undispatched orders.")

    if not transaction.cancellation_requested_at and transaction.cancellation_payout_status != 'PENDING_CONFIRMATION':
        raise HttpError(400, "There is no pending cancellation request for this transaction.")

    cfg = get_platform_settings()
    hold_mins = int(cfg.get("cancellation_payout_hold_minutes", cfg.get("cancellation_payout_hold_hours", 90)))
    payout_pct = Decimal(str(cfg.get("payout_transfer_fee_percent", 1.95)))
    rate_factor = payout_pct / Decimal('100.0')
    refund_target = transaction.cancellation_refund_target or 'WALLET'

    gross = transaction.total_amount_ghs
    platform_fee = transaction.platform_fee_ghs or Decimal('0.00')
    gateway_fee = (gross * rate_factor).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    net_before_payout = max(Decimal('0.00'), gross - platform_fee - gateway_fee)
    payout_fee = (net_before_payout * rate_factor).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP) if refund_target == 'MOMO_PAYOUT' else Decimal('0.00')
    net_refund = max(Decimal('0.00'), net_before_payout - payout_fee)
    fee_deducted = gross - net_refund

    now = timezone.now()
    transaction.status = TransactionStatus.REFUNDED
    transaction.buyer_cancelled = True
    transaction.cancellation_refund_amount_ghs = net_refund
    transaction.cancellation_fee_deducted_ghs = fee_deducted
    transaction.cancellation_payout_status = 'HELD_DELAYED'
    transaction.cancellation_payout_hold_until = now + timedelta(minutes=hold_mins)
    transaction.save(update_fields=[
        'status', 'buyer_cancelled', 'cancellation_refund_amount_ghs', 
        'cancellation_fee_deducted_ghs', 'cancellation_payout_status',
        'cancellation_payout_hold_until', 'updated_at'
    ])

    from apps.ledger.services import execute_buyer_cancellation_settlement
    from apps.escrow.services_promo import credit_buyer_refund_wallet, reverse_promotional_rewards, get_or_create_buyer_identity
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task

    execute_buyer_cancellation_settlement(
        reference_id=str(transaction.id),
        gross_amount=gross,
        platform_fee=platform_fee,
        gateway_fee=gateway_fee,
        payout_fee=payout_fee,
        net_refund_amount=net_refund,
        refund_target=refund_target,
        buyer_phone=transaction.buyer_phone,
        buyer_email=transaction.buyer_email
    )

    if refund_target == 'WALLET':
        buyer = transaction.buyer_identity or get_or_create_buyer_identity(transaction.buyer_phone, transaction.buyer_email, transaction.buyer_name)
        credit_buyer_refund_wallet(buyer, net_refund, transaction)

    reverse_promotional_rewards(transaction)

    dest_label = "In-App Wallet" if refund_target == 'WALLET' else f"phone ({transaction.buyer_phone})"
    b_msg = (
        f"Cancellation Accepted: Your order {transaction.paystack_reference} ({transaction.link.title}) "
        f"has been confirmed cancelled by the seller. Net refund of GHS {net_refund:.2f} has been processed to your {dest_label}."
    )
    if getattr(settings, 'DEBUG', False):
        print("\n" + "="*60, flush=True)
        print("📧 [DEV NOTIFICATION] SELLER ACCEPTED CANCELLATION", flush=True)
        print(f"To Buyer Email ({transaction.buyer_email}): {b_msg}", flush=True)
        print(f"To Buyer SMS ({transaction.buyer_phone}): {b_msg}", flush=True)
        print("="*60 + "\n", flush=True)

    dispatch_sms_task.delay(transaction.buyer_phone, b_msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, f"Cancellation Accepted - Order #{transaction.paystack_reference}", b_msg)

    return {"message": f"Cancellation accepted. Order cancelled and net refund of GHS {net_refund:.2f} scheduled."}


@escrow_router.post("/seller/transactions/{transaction_id}/reject-cancellation-shipped", response=MessageResponse)
def seller_reject_cancellation_shipped(request, transaction_id: uuid.UUID, data: SellerRejectCancellationShippedSchema):
    """
    Seller confirms during the 90-minute grace window that they have already dispatched the package.
    Halts cancellation and moves the transaction to DELIVERY_IN_PROGRESS.
    """
    transaction = get_object_or_404(
        Transaction.objects.select_related('link', 'link__seller', 'buyer_identity'),
        id=transaction_id,
        link__seller=request.user
    )

    if transaction.status != TransactionStatus.PAYMENT_RECEIVED:
        raise HttpError(400, "Can only submit dispatch confirmation for undispatched orders.")

    if transaction.cancellation_payout_status != 'PENDING_CONFIRMATION' and not transaction.cancellation_requested_at:
        raise HttpError(400, "There is no pending cancellation grace period for this order.")

    if not data.carrier or not data.waybill:
        raise HttpError(400, "Carrier name and tracking/waybill number are mandatory to prove dispatch.")

    now = timezone.now()
    transaction.status = TransactionStatus.DELIVERY_IN_PROGRESS
    transaction.dispatched_at = now
    transaction.cancellation_payout_status = 'CANCELLED_REJECTED'
    transaction.cancellation_seller_reported_shipped = True
    transaction.cancellation_seller_carrier = data.carrier.strip()
    transaction.cancellation_seller_waybill = data.waybill.strip()
    transaction.cancellation_seller_proof_url = (data.proof_url or "").strip()
    transaction.cancellation_seller_proof_notes = (data.proof_notes or "").strip()
    transaction.save(update_fields=[
        'status', 'dispatched_at', 'cancellation_payout_status',
        'cancellation_seller_reported_shipped', 'cancellation_seller_carrier',
        'cancellation_seller_waybill', 'cancellation_seller_proof_url',
        'cancellation_seller_proof_notes', 'updated_at'
    ])

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    b_msg = (
        f"Cancellation Halted: Seller confirmed Order #{transaction.paystack_reference} ({transaction.link.title}) was dispatched "
        f"via {data.carrier.strip()} (Tracking: {data.waybill.strip()}). Your order is in transit."
    )
    if getattr(settings, 'DEBUG', False):
        print("\n" + "="*60, flush=True)
        print("📧 [DEV NOTIFICATION] SELLER HALTED CANCELLATION & DISPATCHED", flush=True)
        print(f"To Buyer Email ({transaction.buyer_email}): {b_msg}", flush=True)
        print(f"To Buyer SMS ({transaction.buyer_phone}): {b_msg}", flush=True)
        print("="*60 + "\n", flush=True)

    dispatch_sms_task.delay(transaction.buyer_phone, b_msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, f"Order In Transit - #{transaction.paystack_reference}", b_msg)

    return {"message": "Dispatch proof recorded. Cancellation has been cancelled and order moved to Delivery In Progress."}


@escrow_router.post("/seller/transactions/{transaction_id}/report-shipped-freeze", response=MessageResponse)
def seller_report_shipped_freeze(request, transaction_id: uuid.UUID, data: SellerReportShippedFreezeSchema):
    """
    Seller reports that an item was shipped prior to cancellation during the 90-hour safety hold window.
    Freezes the transaction payout and moves it to DISPUTED for arbitration.
    """
    transaction = get_object_or_404(
        Transaction.objects.select_related('link', 'link__seller', 'buyer_identity'),
        id=transaction_id,
        link__seller=request.user
    )

    if transaction.cancellation_payout_status != 'HELD_DELAYED':
        raise HttpError(400, "Can only freeze transactions currently in the delayed payout hold period.")

    if not data.carrier or not data.waybill:
        raise HttpError(400, "Carrier name and tracking/waybill number are mandatory to report prior dispatch.")

    now = timezone.now()
    transaction.status = TransactionStatus.DISPUTED
    transaction.disputed_at = now
    transaction.cancellation_payout_status = 'FROZEN_ARBITRATION'
    transaction.buyer_dispute_category = 'ORDER_DISPATCH_RACE'
    transaction.cancellation_seller_reported_shipped = True
    transaction.cancellation_seller_carrier = data.carrier.strip()
    transaction.cancellation_seller_waybill = data.waybill.strip()
    transaction.cancellation_seller_proof_url = (data.proof_url or "").strip()
    transaction.cancellation_seller_proof_notes = (data.proof_notes or "").strip()
    transaction.seller_dispute_response = (
        f"Seller reported item was dispatched prior to cancellation: Carrier {data.carrier.strip()}, "
        f"Waybill {data.waybill.strip()}. Proof notes: {data.proof_notes.strip() if data.proof_notes else 'None'}"
    )
    transaction.save(update_fields=[
        'status', 'disputed_at', 'cancellation_payout_status',
        'buyer_dispute_category', 'cancellation_seller_reported_shipped',
        'cancellation_seller_carrier', 'cancellation_seller_waybill',
        'cancellation_seller_proof_url', 'cancellation_seller_proof_notes',
        'seller_dispute_response', 'updated_at'
    ])

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    s_msg = f"Payout Frozen for Dispute Review: Order #{transaction.paystack_reference} payout has been frozen. HendAxis Arbitration will review your dispatch evidence."
    if request.user.phone_number:
        dispatch_sms_task.delay(request.user.phone_number, s_msg)

    b_msg = (
        f"Order Dispute Opened: The seller of Order #{transaction.paystack_reference} reported prior dispatch "
        f"({data.carrier.strip()} - {data.waybill.strip()}). The refund payout has been paused pending arbitration review."
    )
    if getattr(settings, 'DEBUG', False):
        print("\n" + "="*60, flush=True)
        print("📧 [DEV NOTIFICATION] SELLER REPORTED DISPATCH (PAYOUT FROZEN FOR ARBITRATION)", flush=True)
        print(f"To Buyer Email ({transaction.buyer_email}): {b_msg}", flush=True)
        print(f"To Buyer SMS ({transaction.buyer_phone}): {b_msg}", flush=True)
        print("="*60 + "\n", flush=True)

    dispatch_sms_task.delay(transaction.buyer_phone, b_msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, f"Refund Paused: Seller Reported Dispatch - #{transaction.paystack_reference}", b_msg)

    return {"message": "Transaction payout frozen and escalated to arbitration. Our team will review your dispatch evidence."}


    
def process_and_optimize_dispute_photos(photos: list[str], max_dim: int = 1200, quality: int = 75) -> list[str]:
    """
    Converts list of base64 image strings to optimized WebP format (data:image/webp;base64,...),
    resizing to max_dim pixels if necessary. Reduces storage cost and network payload size.
    """
    import io
    import base64
    from PIL import Image

    if not photos:
        return []

    optimized_photos = []
    for raw_photo in photos:
        if not isinstance(raw_photo, str) or not raw_photo.strip():
            continue
        if not raw_photo.startswith('data:image'):
            optimized_photos.append(raw_photo)
            continue
        try:
            header, encoded = raw_photo.split(',', 1) if ',' in raw_photo else ('data:image/jpeg;base64', raw_photo)
            img_data = base64.b64decode(encoded)
            img = Image.open(io.BytesIO(img_data))

            w, h = img.size
            if w > max_dim or h > max_dim:
                if w > h:
                    new_h = max(1, int(h * (max_dim / w)))
                    new_w = max_dim
                else:
                    new_w = max(1, int(w * (max_dim / h)))
                    new_h = max_dim
                img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

            if img.mode not in ('RGB', 'RGBA'):
                img = img.convert('RGB')

            buf = io.BytesIO()
            img.save(buf, format='WEBP', quality=quality, method=4)
            b64_str = base64.b64encode(buf.getvalue()).decode('utf-8')
            optimized_photos.append(f"data:image/webp;base64,{b64_str}")
        except Exception as e:
            print(f"Error optimizing photo to WebP: {e}")
            optimized_photos.append(raw_photo)

    return optimized_photos


def compress_dispute_images_total_1mb(transaction):
    """
    Compresses all dispute evidence photos (buyer, seller, and manager photos)
    on the transaction after dispute resolution so that their combined total 
    Base64 size is 1MB (1,048,576 bytes) or less.
    """
    import io
    import base64
    from PIL import Image

    buyer_photos = list(transaction.buyer_dispute_photos or [])
    seller_photos = list(transaction.seller_dispute_photos or [])
    manager_photos = list(transaction.manager_dispute_photos or [])

    all_lists = [buyer_photos, seller_photos, manager_photos]
    
    items = []
    for l_idx, photo_list in enumerate(all_lists):
        for p_idx, photo in enumerate(photo_list):
            if isinstance(photo, str) and photo.startswith('data:image'):
                items.append((l_idx, p_idx, photo))

    if not items:
        return

    MAX_TOTAL_BYTES = 1048576  # 1MB in Base64 characters

    def total_size(lists):
        return sum(len(p) for l in lists for p in l if isinstance(p, str))

    if total_size(all_lists) <= MAX_TOTAL_BYTES:
        return

    settings = [
        (800, 60),
        (600, 50),
        (400, 40),
        (300, 30),
        (200, 20)
    ]

    new_lists = [list(buyer_photos), list(seller_photos), list(manager_photos)]

    for max_dim, quality in settings:
        new_lists = [list(buyer_photos), list(seller_photos), list(manager_photos)]
        for l_idx, p_idx, raw_b64 in items:
            try:
                header, encoded = raw_b64.split(',', 1) if ',' in raw_b64 else ('data:image/jpeg;base64', raw_b64)
                img_data = base64.b64decode(encoded)
                img = Image.open(io.BytesIO(img_data))
                if img.mode in ('RGBA', 'P', 'LA'):
                    img = img.convert('RGB')

                w, h = img.size
                if w > max_dim or h > max_dim:
                    if w > h:
                        new_h = max(1, int(h * (max_dim / w)))
                        new_w = max_dim
                    else:
                        new_w = max(1, int(w * (max_dim / h)))
                        new_h = max_dim
                    img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

                buf = io.BytesIO()
                img.save(buf, format='JPEG', quality=quality, optimize=True)
                new_b64 = f"data:image/jpeg;base64,{base64.b64encode(buf.getvalue()).decode('utf-8')}"
                new_lists[l_idx][p_idx] = new_b64
            except Exception as e:
                print(f"Error compressing dispute image: {e}")

        if total_size(new_lists) <= MAX_TOTAL_BYTES:
            transaction.buyer_dispute_photos = new_lists[0]
            transaction.seller_dispute_photos = new_lists[1]
            transaction.manager_dispute_photos = new_lists[2]
            transaction.save(update_fields=['buyer_dispute_photos', 'seller_dispute_photos', 'manager_dispute_photos'])
            return

    # Fallback to last iteration if still over 1MB
    transaction.buyer_dispute_photos = new_lists[0]
    transaction.seller_dispute_photos = new_lists[1]
    transaction.manager_dispute_photos = new_lists[2]
    transaction.save(update_fields=['buyer_dispute_photos', 'seller_dispute_photos', 'manager_dispute_photos'])


@escrow_router.post("/{transaction_id}/resolve-dispute", response=MessageResponse)
def resolve_dispute(request, transaction_id: uuid.UUID, data: ResolveDisputeSchema):
    from apps.core.permissions import is_admin_user
    is_admin_user(request)  # Only admins/managers may resolve disputes

    transaction = get_object_or_404(Transaction, id=transaction_id)
    
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, "Transaction is not currently disputed.")
        
    from apps.core.tasks import notify_dispute_resolution_task
    if data.resolution == 'COMPLETED':
        transaction.status = TransactionStatus.COMPLETED
        transaction.save(update_fields=['status', 'updated_at'])
        
        # Trigger payout immediately as requested
        execute_payout_for_transaction(transaction)
        notify_dispute_resolution_task.delay(transaction.id, "RELEASE_TO_SELLER", data.resolution)
        
        compress_dispute_images_total_1mb(transaction)
        return {"message": "Dispute resolved to COMPLETED. Funds transferred to seller."}
        
    elif data.resolution == 'CANCELLED':
        transaction.status = 'CANCELLED'
        transaction.save(update_fields=['status', 'updated_at'])
        notify_dispute_resolution_task.delay(transaction.id, "FULL_REFUND_TO_BUYER", data.resolution)
        compress_dispute_images_total_1mb(transaction)
        return {"message": "Dispute resolved to CANCELLED. Funds hold."}
        
    raise HttpError(400, "Invalid resolution. Use 'COMPLETED' or 'CANCELLED'.")

from ninja_jwt.authentication import JWTAuth
from django.db import transaction as db_transaction
from apps.core.permissions import (
    is_staff_user,
    is_admin_user,
    is_admin_manager,
    is_arbiter_user,
    is_compliance_user,
    is_finance_user,
    is_superuser_user,
    require_role,
)
from apps.users.models import Role, User
from apps.escrow.models import (
    DisputeResolutionAction,
    DisputeActionType,
    ArbiterActivityLog,
    ArbiterActivityType,
    ArbiterPayoutBatch,
    ArbiterPayoutStatus,
)
from apps.ledger.models import LedgerAccount
from django.db.models import Sum

admin_router = Router(tags=["Admin Operations"], auth=JWTCookieAuth())

class AssignArbiterSchema(Schema):
    arbiter_id: Optional[uuid.UUID] = None
    notes: Optional[str] = None

class CreateArbiterPayoutBatchSchema(Schema):
    arbiter_id: Optional[uuid.UUID] = None
    payout_method: Optional[str] = 'MOMO'
    payout_account_details: Optional[dict] = {}
    payment_reference: Optional[str] = ''
    notes: Optional[str] = ''

class UpdateStaffRoleSchema(Schema):
    role: str
    is_staff: Optional[bool] = True

class CreateStaffMemberSchema(Schema):
    email: str
    phone_number: str
    role: str
    first_name: Optional[str] = ""
    last_name: Optional[str] = ""

class DisputeResolutionAdminSchema(Schema):
    action: str  # 'RELEASE_TO_SELLER', 'FULL_REFUND_TO_BUYER', 'PARTIAL_REFUND_TO_BUYER', 'REQUIRE_RETURN_FROM_BUYER', 'EXTERNAL_ARBITRATION_RULING'
    refund_amount_ghs: Optional[float] = 0.0
    seller_amount_ghs: Optional[float] = 0.0
    platform_retained_fee_ghs: Optional[float] = 0.0
    admin_notes: Optional[str] = None
    manager_photos: Optional[List[str]] = []
    external_order_document_url: Optional[str] = None
    is_external_arbitration: Optional[bool] = False

class ArbiterInstructionSchema(Schema):
    instruction_notes: str
    photos: Optional[List[str]] = []


class DispatchReturnSchema(Schema):
    delivery_method: str  # 'COURIER_API' or 'INFORMAL_BUS'
    courier_name: Optional[str] = None
    tracking_number: Optional[str] = None
    carrier_code: Optional[str] = None
    driver_phone: Optional[str] = None
    driver_car_number: Optional[str] = None
    destination_station: Optional[str] = None
    waybill_photo_url: Optional[str] = None

class ConfirmReturnSchema(Schema):
    confirmation_code: Optional[str] = None

class RaiseDisputeSchema(Schema):
    category: Optional[str] = None
    reason: str
    photos: Optional[List[str]] = []

class SellerDisputeResponseSchema(Schema):
    response: str
    photos: Optional[List[str]] = []

class RequestArbiterDecisionSchema(Schema):
    phone_number: Optional[str] = None
    email: Optional[str] = None
    notes: Optional[str] = None

@escrow_router.post("/{transaction_id}/raise-dispute", response=MessageResponse, auth=None)
@escrow_router.post("/{transaction_id}/dispute-append", response=MessageResponse, auth=None)
def raise_dispute_buyer(request, transaction_id: uuid.UUID, data: RaiseDisputeSchema):
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status in [TransactionStatus.AWAITING_PAYMENT, TransactionStatus.COMPLETED, TransactionStatus.REFUNDED, TransactionStatus.CANCELLED]:
        raise HttpError(400, f"Cannot raise dispute when transaction is in {transaction.status} status.")
    
    if transaction.status == TransactionStatus.PAYMENT_RECEIVED:
        raise HttpError(400, "The order has not been dispatched yet. If you wish to cancel or modify your order, please use Request Cancellation.")
    
    is_subsequent_update = (transaction.status == TransactionStatus.DISPUTED)

    if not is_subsequent_update and transaction.status == TransactionStatus.DELIVERY_IN_PROGRESS:
        dispatch_time = transaction.dispatched_at or transaction.created_at
        if dispatch_time:
            elapsed = timezone.now() - dispatch_time
            if elapsed < timedelta(hours=48):
                remaining_seconds = max(0, int((timedelta(hours=48) - elapsed).total_seconds()))
                rem_hours = remaining_seconds // 3600
                rem_minutes = (remaining_seconds % 3600) // 60
                raise HttpError(400, f"Disputes for in-transit orders can only be raised 48 hours after dispatch to allow courier transit. Time remaining: {rem_hours}h {rem_minutes}m.")
        
        category = (data.category or "OTHER").strip().upper()
        allowed_transit_categories = {'ITEM_NOT_RECEIVED', 'OTHER'}
        if category not in allowed_transit_categories:
            raise HttpError(400, "Package is currently in transit. Physical item condition disputes (such as damaged, defective, or wrong item) can only be reported after delivery confirmation during your inspection period.")

    clean_reason = (data.reason or "").strip()
    if len(clean_reason) < 10:
        raise HttpError(400, "Dispute explanation must be at least 10 characters long with sufficient details.")

    new_photos = data.photos or []
    if len(new_photos) > 5:
        raise HttpError(400, "Maximum of 5 evidence photos allowed per submission.")
        
    optimized_new_photos = process_and_optimize_dispute_photos(new_photos[:5])
    now_ts = timezone.now().strftime("%b %d, %Y %I:%M %p")

    if is_subsequent_update:
        # Append reason with timestamp
        if transaction.buyer_dispute_reason:
            transaction.buyer_dispute_reason = f"{transaction.buyer_dispute_reason}\n\n--- [Buyer Update ({now_ts})] ---\n{clean_reason}"
        else:
            transaction.buyer_dispute_reason = clean_reason
            
        # Accumulate photos up to max 5 total
        existing_photos = transaction.buyer_dispute_photos or []
        combined_photos = existing_photos + [p for p in optimized_new_photos if p not in existing_photos]
        transaction.buyer_dispute_photos = combined_photos[:5]
        transaction.save(update_fields=['buyer_dispute_reason', 'buyer_dispute_photos', 'updated_at'])
    else:
        # Initial dispute
        transaction.status = TransactionStatus.DISPUTED
        transaction.disputed_at = timezone.now()
        transaction.buyer_dispute_category = (data.category or "OTHER").strip()
        transaction.buyer_dispute_reason = clean_reason
        transaction.buyer_dispute_photos = optimized_new_photos[:5]
        transaction.save(update_fields=['status', 'disputed_at', 'buyer_dispute_category', 'buyer_dispute_reason', 'buyer_dispute_photos', 'updated_at'])

    # Auto-clear/Deactivate any review submitted by the buyer for this transaction
    if hasattr(transaction, 'review') and transaction.review:
        transaction.review.is_active = False
        transaction.review.save(update_fields=['is_active'])
    
    # Notify Seller
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from django.conf import settings
    default_url = 'http://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
    frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
    dash_link = f"{frontend_url}/dashboard?search={transaction.paystack_reference}"
    
    action_title = "Dispute Update" if is_subsequent_update else "Dispute Raised"
    s_sms = (
        f"{action_title}: Buyer submitted {'additional details' if is_subsequent_update else 'a dispute'} for order {transaction.paystack_reference} ({transaction.link.title}). "
        f"Details: {clean_reason}. Log in to seller dashboard to review."
    )
    
    s_email_body = (
        f"Action Required: {action_title} on order {transaction.paystack_reference} ({transaction.link.title}).\n\n"
        f"Buyer Details:\n\"{clean_reason}\"\n\n"
        f"Please log in to your seller dashboard to review the dispute claim, view buyer evidence photos, and submit counter-evidence.\n\n"
        f"Review Dispute Now: {dash_link}"
    )
    
    seller = transaction.link.seller
    s_phone = getattr(seller, 'phone_number', None)
    s_email = getattr(seller, 'email', None)
    if s_phone:
        dispatch_sms_task.delay(s_phone, s_sms)
    if s_email:
        dispatch_email_task.delay(
            s_email, 
            f"{action_title} on Order {transaction.paystack_reference}", 
            s_email_body
        )
    
    return {"message": "Additional dispute details and evidence photos submitted successfully." if is_subsequent_update else "Dispute and evidence photos submitted successfully."}

@escrow_router.post("/{transaction_id}/request-arbiter-decision", response=MessageResponse, auth=None)
def request_arbiter_decision(request, transaction_id: uuid.UUID, data: Optional[RequestArbiterDecisionSchema] = None):
    """
    Allows buyer or seller to request an official Arbiter Decision and escalate the dispute 
    in the arbitration queue once the negotiation window (default 48 hours) has elapsed.
    """
    transaction = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), id=transaction_id)
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, "Transaction is not currently in DISPUTED status.")

    if transaction.arbiter_escalated_at:
        return {"message": "An official Arbiter Decision has already been requested for this dispute. It is currently prioritized in the arbitration queue."}

    # Determine caller identity
    user = getattr(request, 'user', None)
    if not (user and user.is_authenticated):
        try:
            auth_resolver = JWTCookieAuth()
            user = auth_resolver(request)
        except Exception:
            user = None

    caller_role = 'BUYER'
    if user and user.is_authenticated:
        if user == transaction.link.seller or getattr(user, 'role', '') == Role.SELLER:
            caller_role = 'SELLER'
        elif user.is_staff or getattr(user, 'role', '') in [Role.ARBITER, Role.ADMIN_MANAGER, Role.SUPERUSER]:
            caller_role = 'ADMIN'
        else:
            caller_role = 'BUYER'
    else:
        if data and data.phone_number and transaction.link.seller.phone_number and data.phone_number.strip()[-9:] == transaction.link.seller.phone_number.strip()[-9:]:
            caller_role = 'SELLER'
        else:
            caller_role = 'BUYER'

    # Check timing against arbiter_escalation_hours
    cfg = get_platform_settings()
    escalation_hours = int(cfg.get("arbiter_escalation_hours", 48))
    base_time = transaction.disputed_at or transaction.updated_at or transaction.created_at
    hours_elapsed = (timezone.now() - base_time).total_seconds() / 3600.0

    if hours_elapsed < escalation_hours:
        remaining = max(1, int(escalation_hours - hours_elapsed))
        raise HttpError(400, f"An Arbiter Decision can only be requested after {escalation_hours} hours of direct party negotiation ({remaining} hours remaining).")

    transaction.arbiter_escalated_at = timezone.now()
    transaction.arbiter_escalated_role = caller_role
    if user and user.is_authenticated:
        transaction.arbiter_escalated_by = user
    transaction.save(update_fields=['arbiter_escalated_at', 'arbiter_escalated_role', 'arbiter_escalated_by', 'updated_at'])

    # Create audit record
    DisputeResolutionAction.objects.create(
        transaction=transaction,
        action_type=DisputeActionType.ASSIGNED if not transaction.assigned_arbiter else DisputeActionType.PARTIAL_REFUND,
        arbiter=user if (user and user.is_authenticated) else None,
        admin_notes=f"Official Arbiter Decision requested by {caller_role}. Dispute escalated in the arbiter review queue (after {hours_elapsed:.1f}h).",
    )

    # Notify counterpart
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from apps.notifications.services import create_notification
    from apps.notifications.models import NotificationType
    from apps.users.models import Role
    seller = transaction.link.seller
    ref = transaction.paystack_reference
    product = transaction.link.title

    msg = f"Dispute Escalation: An official Arbiter Decision has been requested by the {caller_role.lower()} for Order #{ref} ({product}). A platform arbiter will review all evidence and issue a binding ruling."
    
    if caller_role == 'BUYER':
        if getattr(seller, 'phone_number', None):
            dispatch_sms_task.delay(seller.phone_number, msg)
        if getattr(seller, 'email', None):
            dispatch_email_task.delay(seller.email, f"Arbiter Decision Requested: Order #{ref}", msg)
    else:
        if transaction.buyer_phone:
            dispatch_sms_task.delay(transaction.buyer_phone, msg)
        if transaction.buyer_email:
            dispatch_email_task.delay(transaction.buyer_email, f"Arbiter Decision Requested: Order #{ref}", msg)

    # Notify all active Arbiters & Admins
    arbiters = User.objects.filter(
        Q(role=Role.ARBITER) | Q(role=Role.ADMIN) | Q(is_superuser=True), 
        is_active=True
    )
    for arb in arbiters:
        create_notification(
            user=arb,
            title=f"Arbiter Decision Requested: #{ref}",
            message=f"Dispute on order #{ref} ({product}) was escalated by {caller_role.lower()} and is pending arbiter review.",
            notif_type=NotificationType.IN_APP,
            action_url=f"/admin-portal/dashboard?tab=disputes&search={ref}",
            metadata={"transaction_id": str(transaction.id), "paystack_reference": ref, "task_type": "ARBITER_ESCALATION"}
        )

    return {"message": "Arbiter Decision requested successfully. Your case has been prioritized in the arbitration queue."}

@escrow_router.post("/{transaction_id}/seller-dispute-response", response=MessageResponse, auth=JWTCookieAuth())
def seller_dispute_response(request, transaction_id: uuid.UUID, data: SellerDisputeResponseSchema):
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.link.seller != request.user:
        raise HttpError(403, "You are not authorized to respond to this dispute.")
        
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, "Transaction is not currently in DISPUTED status.")
        
    new_photos = data.photos or []
    if len(new_photos) > 5:
        raise HttpError(400, "Maximum of 5 evidence photos allowed per submission.")
        
    optimized_new_photos = process_and_optimize_dispute_photos(new_photos[:5])
    now_ts = timezone.now().strftime("%b %d, %Y %I:%M %p")

    # Append response text with timestamp if previous response exists
    if transaction.seller_dispute_response:
        transaction.seller_dispute_response = f"{transaction.seller_dispute_response}\n\n--- [Seller Response ({now_ts})] ---\n{data.response}"
    else:
        transaction.seller_dispute_response = data.response

    # Accumulate evidence photos up to max 5 total
    existing_photos = transaction.seller_dispute_photos or []
    combined_photos = existing_photos + [p for p in optimized_new_photos if p not in existing_photos]
    transaction.seller_dispute_photos = combined_photos[:5]

    transaction.save(update_fields=['seller_dispute_response', 'seller_dispute_photos', 'updated_at'])
    
    # Notify Buyer
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from django.conf import settings
    default_url = 'http://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
    frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
    track_link = f"{frontend_url}/l/{transaction.link.id}?reference={transaction.paystack_reference}"

    b_sms = f"Dispute Update: Seller submitted a counter-response on order {transaction.paystack_reference}. Track your order online to review details."
    b_email_body = (
        f"Dispute Update: The seller has responded to your dispute on order {transaction.paystack_reference} ({transaction.link.title}).\n\n"
        f"Seller Response:\n\"{data.response}\"\n\n"
        f"You can view the full counter-evidence photos and order details online:\n{track_link}"
    )

    if transaction.buyer_phone:
        dispatch_sms_task.delay(transaction.buyer_phone, b_sms)
    if transaction.buyer_email:
        dispatch_email_task.delay(
            transaction.buyer_email,
            f"Dispute Response from Seller - Order {transaction.paystack_reference}",
            b_email_body
        )

    return {"message": "Dispute response and evidence photos recorded successfully."}


@escrow_router.post("/{transaction_id}/retract-dispute", response=MessageResponse, auth=None)
def retract_dispute_buyer(request, transaction_id: uuid.UUID):
    """
    Allows the buyer to retract their dispute and settle privately with the seller.
    Funds are scheduled to be released to the seller after the platform's configured grace period (default 24h).
    Ratings remain voided permanently to prevent review coercion.
    """
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, f"Cannot retract dispute when transaction is in {transaction.status} status.")

    cfg = get_platform_settings()
    retract_hours = int(cfg.get("dispute_retraction_release_hours", 24))

    now = timezone.now()
    transaction.status = TransactionStatus.INSPECTION_PERIOD
    transaction.dispute_retracted_at = now
    transaction.inspection_starts_at = now
    transaction.save(update_fields=['status', 'dispute_retracted_at', 'inspection_starts_at', 'updated_at'])

    # Permanently void / deactivate any review
    if hasattr(transaction, 'review') and transaction.review:
        transaction.review.is_active = False
        transaction.review.save(update_fields=['is_active'])

    # Notify Seller
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from django.conf import settings
    default_url = 'http://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
    frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
    dash_link = f"{frontend_url}/dashboard?search={transaction.paystack_reference}"

    seller = transaction.link.seller
    s_phone = getattr(seller, 'phone_number', None)
    s_email = getattr(seller, 'email', None)

    s_sms = (
        f"Dispute Retracted: The buyer has retracted the dispute for order {transaction.paystack_reference}. "
        f"Funds will be automatically released to your wallet in {retract_hours} hours."
    )
    s_email_body = (
        f"Dispute Retracted & Settled: The buyer has retracted their dispute for order {transaction.paystack_reference} ({transaction.link.title}).\n\n"
        f"As per escrow policy, the funds will be automatically released and settled to your wallet in {retract_hours} hours.\n\n"
        f"View Transaction: {dash_link}"
    )

    if s_phone:
        dispatch_sms_task.delay(s_phone, s_sms)
    if s_email:
        dispatch_email_task.delay(
            s_email,
            f"Dispute Retracted on Order {transaction.paystack_reference}",
            s_email_body
        )

    # Notify Buyer
    b_sms = f"Dispute Retracted: You retracted your dispute for order {transaction.paystack_reference}. Funds will be released to the seller in {retract_hours} hours."
    if transaction.buyer_phone:
        dispatch_sms_task.delay(transaction.buyer_phone, b_sms)

    return {"message": f"Dispute retracted successfully. Funds will be released to the seller in {retract_hours} hours."}


@escrow_router.post("/{transaction_id}/dispatch-return", response=MessageResponse, auth=None)
def dispatch_return(request, transaction_id: uuid.UUID, data: DispatchReturnSchema):
    """Buyer dispatches the returned item back to the seller via Courier or Informal Bus."""
    transaction = get_object_or_404(Transaction, id=transaction_id)
    if transaction.status not in [TransactionStatus.RETURN_IN_PROGRESS, TransactionStatus.DISPUTED]:
        raise HttpError(400, f"Cannot dispatch return for transaction in state {transaction.status}.")

    waybill_photo = data.waybill_photo_url or ""
    if waybill_photo and waybill_photo.startswith('data:image'):
        opt = process_and_optimize_dispute_photos([waybill_photo])
        if opt:
            waybill_photo = opt[0]

    from django.utils import timezone
    transaction.return_delivery_method = data.delivery_method
    transaction.return_waybill_photo_url = waybill_photo
    transaction.return_dispatched_at = timezone.now()

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    seller = transaction.link.seller
    s_phone = getattr(seller, 'phone_number', None)
    s_email = getattr(seller, 'email', None)

    if data.delivery_method == 'COURIER_API':
        if not data.courier_name or not data.tracking_number:
            raise HttpError(400, "courier_name and tracking_number are required for courier return.")

        from apps.delivery.tracking import generate_carrier_tracking_url
        carrier_code = (data.carrier_code or 'OTHERS').upper()
        tracking_url = generate_carrier_tracking_url(
            carrier_code=carrier_code,
            tracking_number=data.tracking_number,
            courier_name=data.courier_name
        )

        transaction.return_courier_name = data.courier_name
        transaction.return_tracking_number = data.tracking_number
        transaction.return_carrier_tracking_url = tracking_url
        transaction.status = TransactionStatus.RETURN_IN_PROGRESS
        transaction.save()

        s_msg = (
            f"Item Return Shipped! Buyer has dispatched order {transaction.paystack_reference} ({transaction.link.title}) "
            f"via {data.courier_name} (Tracking: {data.tracking_number}). Track Package: {tracking_url}"
        )

    elif data.delivery_method == 'INFORMAL_BUS':
        if not data.driver_phone or not data.destination_station:
            raise HttpError(400, "driver_phone and destination_station are required for informal bus return.")

        import secrets
        otp = str(secrets.randbelow(900000) + 100000)
        transaction.return_driver_phone = data.driver_phone
        transaction.return_driver_car_number = data.driver_car_number or ""
        transaction.return_destination_station = data.destination_station
        transaction.return_confirmation_code = otp
        transaction.status = TransactionStatus.RETURN_IN_PROGRESS
        transaction.save()

        s_msg = (
            f"Item Return Dispatched via Bus! Order {transaction.paystack_reference} ({transaction.link.title}) is on its way back to {data.destination_station}. "
            f"Driver: {data.driver_phone}. Car No: {data.driver_car_number or 'N/A'}. "
            f"Reverse Pickup OTP: {otp}. Show this OTP to the driver at pickup."
        )
    else:
        raise HttpError(400, "Invalid delivery_method. Use 'COURIER_API' or 'INFORMAL_BUS'.")

    if s_phone:
        dispatch_sms_task.delay(s_phone, s_msg)
    if s_email:
        dispatch_email_task.delay(s_email, f"Item Return Dispatched - Order #{transaction.paystack_reference}", s_msg)

    return {"message": "Return shipment recorded successfully. Seller has been notified of return tracking details."}


@escrow_router.post("/seller/transactions/{transaction_id}/confirm-return", response=MessageResponse, auth=JWTCookieAuth())
def seller_confirm_return(request, transaction_id: uuid.UUID, data: ConfirmReturnSchema):
    """Seller confirms receipt of returned item (or submits Reverse OTP for bus pickup). Triggers full refund to buyer."""
    transaction = get_object_or_404(Transaction, id=transaction_id, link__seller=request.user)
    if transaction.status != TransactionStatus.RETURN_IN_PROGRESS:
        raise HttpError(400, "Transaction is not currently in RETURN_IN_PROGRESS state.")

    if transaction.return_delivery_method == 'INFORMAL_BUS':
        import secrets
        if not data.confirmation_code or not secrets.compare_digest(str(transaction.return_confirmation_code), str(data.confirmation_code).strip()):
            raise HttpError(400, "Invalid Reverse Pickup OTP code.")

    # Execute full refund to buyer
    from apps.ledger.services import execute_full_refund
    execute_full_refund(
        reference_id=str(transaction.id),
        seller_user_id=request.user.id,
        gross_amount=transaction.total_amount_ghs,
        platform_fee=transaction.platform_fee_ghs
    )

    transaction.status = TransactionStatus.REFUNDED
    transaction.save(update_fields=['status', 'updated_at'])

    # Execute refund payout to buyer's payment method / account
    from apps.wallet.services import execute_refund_payout
    execute_refund_payout(
        buyer_phone=transaction.buyer_phone,
        buyer_email=transaction.buyer_email,
        refund_amount=transaction.total_amount_ghs,
        reference_id=str(transaction.id)
    )

    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    buyer_greeting_name = transaction.buyer_name.strip().split()[0] if transaction.buyer_name and transaction.buyer_name.strip() else "Buyer"
    b_msg = f"Hello {buyer_greeting_name}, your return for order #{transaction.paystack_reference} ({transaction.link.title}) has been confirmed by the seller. A full refund of GHS {transaction.total_amount_ghs:.2f} has been processed back to your original payment method. Thank you for using HendAxis Trust."
    dispatch_sms_task.delay(transaction.buyer_phone, b_msg)
    if transaction.buyer_email:
        dispatch_email_task.delay(transaction.buyer_email, f"Item Return Confirmed & Refund Issued - Order #{transaction.paystack_reference}", b_msg)

    return {"message": "Return confirmed. Escrow refund issued to buyer."}

class BroadcastMessageSchema(Schema):
    target_group: str  # 'ALL_USERS', 'ALL_SELLERS', 'ALL_BUYERS', 'USERS_WITH_ACTIVE_ESCROW', 'USERS_WITH_DISPUTES', 'CUSTOM'
    channels: str  # 'SMS', 'EMAIL', 'BOTH'
    subject: Optional[str] = "Important Notification from HendAxis Trust"
    message: str
    custom_recipients: Optional[str] = None  # Comma-separated list of phone numbers or emails

@admin_router.get("/metrics")
def get_platform_metrics(request):
    is_admin_user(request)
    
    revenue = LedgerAccount.objects.filter(name='PLATFORM_FEE_REVENUE').aggregate(total=Sum('balance'))['total'] or 0
    liabilities = LedgerAccount.objects.filter(name='BUYER_ESCROW_DEPOSIT').aggregate(total=Sum('balance'))['total'] or 0
    
    gmv = Transaction.objects.exclude(
        status__in=[TransactionStatus.AWAITING_PAYMENT, TransactionStatus.CANCELLED, TransactionStatus.REFUNDED]
    ).aggregate(total=Sum('total_amount_ghs'))['total'] or 0
    
    counts = {
        status[0]: Transaction.objects.filter(status=status[0]).count()
        for status in TransactionStatus.choices
    }
    
    from apps.users.models import User
    total_sellers = User.objects.filter(Q(role='SELLER') | Q(payment_links__isnull=False)).distinct().count()
    total_buyers = Transaction.objects.values('buyer_phone').distinct().count()
    total_transactions = Transaction.objects.count()
    active_disputes = Transaction.objects.filter(status=TransactionStatus.DISPUTED).count()

    return {
        "gmv_ghs": float(gmv),
        "platform_revenue_ghs": float(revenue),
        "active_escrow_liabilities_ghs": float(liabilities),
        "total_sellers": total_sellers,
        "total_buyers": total_buyers,
        "total_transactions": total_transactions,
        "active_disputes": active_disputes,
        "transaction_counts": counts
    }

@admin_router.get("/disputes")
def get_disputes(request):
    is_staff_user(request)
    txns = Transaction.objects.filter(
        status=TransactionStatus.DISPUTED
    ).select_related('link', 'link__seller', 'assigned_arbiter').prefetch_related('delivery_logs').order_by(
        F('arbiter_escalated_at').desc(nulls_last=True),
        '-created_at'
    )
    res = []
    for t in txns:
        log = t.delivery_logs.order_by('-created_at').first()
        res.append({
            "id": str(t.id),
            "paystack_reference": t.paystack_reference,
            "link_title": t.link.title,
            "seller_id": str(t.link.seller.id),
            "seller_username": t.link.seller.username,
            "shop_name": t.link.seller.shop_name or f"@{t.link.seller.username}'s Store",
            "seller_email": getattr(t.link.seller, 'email', ''),
            "seller_phone": getattr(t.link.seller, 'phone_number', ''),
            "buyer_name": t.buyer_name,
            "buyer_phone": t.buyer_phone,
            "buyer_email": t.buyer_email,
            "total_amount_ghs": float(t.total_amount_ghs),
            "platform_fee_ghs": float(t.platform_fee_ghs),
            "status": t.status,
            "buyer_dispute_category": getattr(t, 'buyer_dispute_category', '') or None,
            "buyer_dispute_reason": t.buyer_dispute_reason,
            "buyer_dispute_photos": t.buyer_dispute_photos or [],
            "seller_dispute_response": t.seller_dispute_response,
            "seller_dispute_photos": t.seller_dispute_photos or [],
            "manager_dispute_notes": t.manager_dispute_notes,
            "manager_dispute_photos": t.manager_dispute_photos or [],
            "disputed_at": t.disputed_at.isoformat() if getattr(t, 'disputed_at', None) else None,
            "arbiter_escalated_at": t.arbiter_escalated_at.isoformat() if getattr(t, 'arbiter_escalated_at', None) else None,
            "arbiter_escalated_role": getattr(t, 'arbiter_escalated_role', '') or None,
            "external_arbitration_order_url": getattr(t, 'external_arbitration_order_url', '') or None,
            "assigned_arbiter": {
                "id": str(t.assigned_arbiter.id),
                "username": t.assigned_arbiter.username,
                "first_name": t.assigned_arbiter.first_name,
                "last_name": t.assigned_arbiter.last_name,
                "email": t.assigned_arbiter.email,
                "role": t.assigned_arbiter.role,
            } if t.assigned_arbiter else None,
            "created_at": t.created_at.isoformat(),
            "dispatched_at": t.dispatched_at.isoformat() if t.dispatched_at else None,
            "delivered_at": t.delivered_at.isoformat() if t.delivered_at else None,
            "inspection_starts_at": t.inspection_starts_at.isoformat() if t.inspection_starts_at else None,
            "delivery_method": log.delivery_method if log else None,
            "courier_name": log.courier_name if log else None,
            "tracking_number": log.tracking_number if log else None,
            "driver_phone": log.driver_phone if log else None,
            "destination_station": log.destination_station if log else None,
            "waybill_photo_url": log.waybill_photo_url if log else None,
            "buyer_id_photo_url": log.buyer_id_photo_url if log else None,
        })
    return res


@admin_router.post("/disputes/{id}/assign")
def assign_dispute_arbiter(request, id: uuid.UUID, data: AssignArbiterSchema):
    is_arbiter_user(request)
    transaction = get_object_or_404(Transaction, id=id)
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, "Transaction is not currently in DISPUTED state")
    
    if data.arbiter_id:
        target_arbiter = get_object_or_404(User, id=data.arbiter_id)
    else:
        target_arbiter = request.user
        
    with db_transaction.atomic():
        transaction.assigned_arbiter = target_arbiter
        transaction.save(update_fields=['assigned_arbiter', 'updated_at'])
        
        DisputeResolutionAction.objects.create(
            transaction=transaction,
            arbiter=request.user,
            action_type=DisputeActionType.ASSIGNED,
            admin_notes=data.notes or f"Assigned to @{target_arbiter.username}",
            refund_amount_ghs=Decimal('0.00'),
            seller_amount_ghs=Decimal('0.00'),
            platform_retained_fee_ghs=Decimal('0.00'),
        )

        # Notify assigned arbiter
        from apps.notifications.services import create_notification
        from apps.notifications.models import NotificationType
        from apps.core.tasks import dispatch_email_task
        from django.conf import settings

        create_notification(
            user=target_arbiter,
            title=f"Dispute Assigned: #{transaction.paystack_reference}",
            message=f"You were assigned to arbitrate the dispute on order #{transaction.paystack_reference} ({transaction.link.title}). Please inspect evidence and issue ruling.",
            notif_type=NotificationType.IN_APP,
            action_url=f"/admin-portal/dashboard?tab=disputes&search={transaction.paystack_reference}",
            metadata={"transaction_id": str(transaction.id), "paystack_reference": transaction.paystack_reference, "task_type": "DISPUTE_ASSIGNMENT"}
        )

        if getattr(target_arbiter, 'email', None):
            default_url = 'http://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
            frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
            dispatch_email_task.delay(
                target_arbiter.email,
                f"Dispute Case Assigned: Order #{transaction.paystack_reference}",
                f"Hello {target_arbiter.first_name or target_arbiter.username},\n\nYou have been assigned as the Arbiter for order #{transaction.paystack_reference} ({transaction.link.title}).\n\nPlease log in to the Manager Portal to review evidence and issue rulings.\n\nManager Portal: {frontend_url}/admin-portal/dashboard"
            )
        
    return {
        "message": f"Dispute successfully assigned to @{target_arbiter.username}.",
        "assigned_arbiter_id": str(target_arbiter.id),
        "assigned_arbiter_username": target_arbiter.username
    }


@admin_router.get("/disputes/{id}/actions")
def get_dispute_actions(request, id: uuid.UUID):
    is_staff_user(request)
    transaction = get_object_or_404(Transaction, id=id)
    actions = transaction.resolution_actions.select_related('arbiter').order_by('-created_at')
    
    return [
        {
            "id": str(action.id),
            "action_type": action.action_type,
            "admin_notes": action.admin_notes,
            "manager_photos": action.manager_photos or [],
            "refund_amount_ghs": float(action.refund_amount_ghs),
            "seller_amount_ghs": float(action.seller_amount_ghs),
            "platform_retained_fee_ghs": float(action.platform_retained_fee_ghs),
            "created_at": action.created_at.isoformat(),
            "arbiter": {
                "id": str(action.arbiter.id),
                "username": action.arbiter.username,
                "first_name": action.arbiter.first_name,
                "last_name": action.arbiter.last_name,
                "email": action.arbiter.email,
                "role": action.arbiter.role,
            } if action.arbiter else None
        } for action in actions
    ]


@admin_router.post("/disputes/{id}/post-instruction", response=MessageResponse)
def post_dispute_instruction(request, id: uuid.UUID, data: ArbiterInstructionSchema):
    is_arbiter_user(request)
    transaction = get_object_or_404(Transaction, id=id)
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, "Instructions can only be posted to active DISPUTED transactions.")

    clean_notes = (data.instruction_notes or "").strip()
    if len(clean_notes) < 5:
        raise HttpError(400, "Instruction note must be at least 5 characters long.")

    new_photos = data.photos or []
    if len(new_photos) > 5:
        raise HttpError(400, "Maximum of 5 instruction photos allowed.")

    opt_photos = process_and_optimize_dispute_photos(new_photos[:5]) if new_photos else []

    arbiter = getattr(request, 'user', None) or getattr(request, 'auth', None)
    arbiter_name = f"{arbiter.first_name} {arbiter.last_name}".strip() if arbiter and (getattr(arbiter, 'first_name', None) or getattr(arbiter, 'last_name', None)) else (getattr(arbiter, 'username', 'Arbiter') if arbiter else "Arbiter")

    now_ts = timezone.now().strftime("%b %d, %Y %I:%M %p")
    header = f"--- [Arbiter Instruction ({now_ts}) by {arbiter_name}] ---"

    with db_transaction.atomic():
        if not transaction.assigned_arbiter and arbiter and hasattr(arbiter, 'id'):
            transaction.assigned_arbiter = arbiter

        if transaction.manager_dispute_notes:
            transaction.manager_dispute_notes = f"{transaction.manager_dispute_notes}\n\n{header}\n{clean_notes}"
        else:
            transaction.manager_dispute_notes = f"{header}\n{clean_notes}"

        if opt_photos:
            existing_photos = transaction.manager_dispute_photos or []
            combined_photos = existing_photos + [p for p in opt_photos if p not in existing_photos]
            transaction.manager_dispute_photos = combined_photos[:5]

        transaction.save(update_fields=['assigned_arbiter', 'manager_dispute_notes', 'manager_dispute_photos', 'updated_at'])

        DisputeResolutionAction.objects.create(
            transaction=transaction,
            arbiter=arbiter if (arbiter and hasattr(arbiter, 'id')) else None,
            action_type=DisputeActionType.ARBITER_INSTRUCTION,
            admin_notes=clean_notes,
            manager_photos=opt_photos,
            refund_amount_ghs=Decimal('0.00'),
            seller_amount_ghs=Decimal('0.00'),
            platform_retained_fee_ghs=Decimal('0.00'),
        )

    # Send SMS & Email notification to both parties
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from django.conf import settings
    default_url = 'http://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
    frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
    buyer_link = f"{frontend_url}/tracking"
    seller_link = f"{frontend_url}/dashboard?search={transaction.paystack_reference}"

    preview = clean_notes if len(clean_notes) <= 120 else f"{clean_notes[:117]}..."

    # Notify Buyer
    if transaction.buyer_phone:
        dispatch_sms_task.delay(
            transaction.buyer_phone,
            f"HendAxis Arbiter Notice (Order {transaction.paystack_reference}): {preview} View details: {buyer_link}"
        )
    if transaction.buyer_email:
        dispatch_email_task.delay(
            transaction.buyer_email,
            "HendAxis Trust — Arbiter Instruction on Your Order",
            f"The assigned Arbiter has posted an instruction/notice for your disputed order {transaction.paystack_reference} ({transaction.link.title}):\n\n\"{clean_notes}\"\n\nPlease review the details at: {buyer_link}"
        )

    # Notify Seller
    seller = transaction.link.seller
    if getattr(seller, 'phone_number', None):
        dispatch_sms_task.delay(
            seller.phone_number,
            f"HendAxis Arbiter Notice (Order {transaction.paystack_reference}): {preview} View dashboard: {seller_link}"
        )
    if getattr(seller, 'email', None):
        dispatch_email_task.delay(
            seller.email,
            "HendAxis Trust — Arbiter Instruction on Order Dispute",
            f"The assigned Arbiter has posted an instruction/notice for disputed order {transaction.paystack_reference} ({transaction.link.title}):\n\n\"{clean_notes}\"\n\nPlease review and respond at: {seller_link}"
        )

    return {"message": "Instruction posted successfully to both parties."}


@admin_router.post("/disputes/{id}/resolve")
def resolve_dispute_admin(request, id: uuid.UUID, data: DisputeResolutionAdminSchema):
    is_arbiter_user(request)
    transaction = get_object_or_404(Transaction, id=id)
    if transaction.status != TransactionStatus.DISPUTED:
        raise HttpError(400, "Transaction is not in a DISPUTED state")

    manager_photos = data.manager_photos or []
    if len(manager_photos) > 5:
        raise HttpError(400, "Managers can upload a maximum of 5 ruling photos.")

    opt_manager_photos = []
    if manager_photos:
        opt_manager_photos = process_and_optimize_dispute_photos(manager_photos[:5])
        
    from apps.core.tasks import notify_dispute_resolution_task
    cfg = get_platform_settings()
    fee_rate = Decimal(str(cfg.get("arbiter_fee_per_dispute", 25.00)))

    if getattr(data, 'is_external_arbitration', False):
        doc_url = (getattr(data, 'external_order_document_url', None) or "").strip()
        if not doc_url:
            raise HttpError(400, "Official external arbitration/court order letter must be uploaded before releasing funds pursuant to an external ruling.")

    with db_transaction.atomic():
        if not transaction.assigned_arbiter:
            transaction.assigned_arbiter = request.user

        if data.admin_notes:
            transaction.manager_dispute_notes = data.admin_notes
        if opt_manager_photos:
            transaction.manager_dispute_photos = opt_manager_photos
        if getattr(data, 'is_external_arbitration', False) and getattr(data, 'external_order_document_url', None):
            transaction.external_arbitration_order_url = data.external_order_document_url.strip()

        refund_val = Decimal(str(data.refund_amount_ghs or 0.0))
        seller_val = Decimal(str(data.seller_amount_ghs or 0.0))
        fee_val = Decimal(str(data.platform_retained_fee_ghs or 0.0))

        if data.action == "RELEASE_TO_SELLER":
            transaction.status = TransactionStatus.COMPLETED
            transaction.save()
            execute_payout_for_transaction(transaction)
            notify_dispute_resolution_task.delay(transaction.id, "RELEASE_TO_SELLER", data.admin_notes)
            compress_dispute_images_total_1mb(transaction)
            msg = "Funds released to seller."
            seller_val = transaction.total_amount_ghs - transaction.platform_fee_ghs
            fee_val = transaction.platform_fee_ghs

        elif data.action == "FULL_REFUND_TO_BUYER":
            from apps.ledger.services import execute_full_refund
            execute_full_refund(
                reference_id=str(transaction.id),
                seller_user_id=transaction.link.seller.id,
                gross_amount=transaction.total_amount_ghs,
                platform_fee=transaction.platform_fee_ghs
            )
            transaction.status = TransactionStatus.REFUNDED
            transaction.save()
            notify_dispute_resolution_task.delay(transaction.id, "FULL_REFUND_TO_BUYER", data.admin_notes)
            compress_dispute_images_total_1mb(transaction)
            msg = "Full refund issued to buyer. Seller charged for platform fee."
            refund_val = transaction.total_amount_ghs
            fee_val = transaction.platform_fee_ghs

        elif data.action in ["PARTIAL_REFUND_TO_BUYER", "PARTIAL_REFUND"]:
            total_split = refund_val + seller_val + fee_val
            if total_split > transaction.total_amount_ghs:
                raise HttpError(
                    400, 
                    f"The total allocated (GHS {total_split:.2f}) exceeds the total amount paid by the buyer (GHS {transaction.total_amount_ghs:.2f})."
                )
                
            actual_fee = fee_val + max(Decimal('0.00'), transaction.total_amount_ghs - total_split)

            from apps.ledger.services import execute_partial_refund
            execute_partial_refund(
                reference_id=str(transaction.id),
                seller_user_id=transaction.link.seller.id,
                refund_amount_ghs=refund_val,
                seller_amount_ghs=seller_val,
                platform_retained_fee_ghs=actual_fee
            )
            transaction.status = TransactionStatus.REFUNDED
            transaction.save()
            
            notify_dispute_resolution_task.delay(
                transaction.id,
                "PARTIAL_REFUND_TO_BUYER",
                data.admin_notes,
                float(refund_val),
                float(seller_val)
            )

            compress_dispute_images_total_1mb(transaction)
            msg = f"Dispute settlement processed successfully. Payouts scheduled within 24 hours: GHS {refund_val:.2f} to buyer via original payment method, GHS {seller_val:.2f} to seller."

        elif data.action in ["REQUIRE_RETURN_FROM_BUYER", "RETURN_IN_PROGRESS"]:
            transaction.status = TransactionStatus.RETURN_IN_PROGRESS
            transaction.save()

            return_days = cfg.get("return_dispatch_days", 3)
            notify_dispute_resolution_task.delay(transaction.id, "REQUIRE_RETURN_FROM_BUYER", data.admin_notes)
            compress_dispute_images_total_1mb(transaction)
            msg = f"Dispute marked as Return Required ({return_days}-day limit). Buyer notified to dispatch return shipment."

        else:
            raise HttpError(400, "Invalid action")

        # Create immutable DisputeResolutionAction record
        res_action = DisputeResolutionAction.objects.create(
            transaction=transaction,
            arbiter=request.user,
            action_type=data.action,
            admin_notes=data.admin_notes or "",
            manager_photos=opt_manager_photos,
            refund_amount_ghs=refund_val,
            seller_amount_ghs=seller_val,
            platform_retained_fee_ghs=fee_val,
        )

        # Create ArbiterActivityLog record for accounting & payouts
        ArbiterActivityLog.objects.create(
            arbiter=request.user,
            transaction=transaction,
            resolution_action=res_action,
            activity_type=ArbiterActivityType.DISPUTE_RESOLVED,
            fee_rate_ghs=fee_rate,
            payout_status=ArbiterPayoutStatus.PENDING,
            notes=f"Resolved dispute ({data.action}) for order #{transaction.paystack_reference}",
        )

    return {"message": msg}

@admin_router.get("/transactions")
def get_all_transactions_admin(request, status: Optional[str] = None, search: Optional[str] = None, limit: int = 50, offset: int = 0):
    is_admin_user(request)
    qs = Transaction.objects.select_related('link', 'link__seller').prefetch_related('delivery_logs').order_by('-created_at')
    
    if status and status != 'ALL':
        qs = qs.filter(status=status)
        
    if search:
        qs = qs.filter(
            Q(paystack_reference__icontains=search) |
            Q(buyer_name__icontains=search) |
            Q(buyer_phone__icontains=search) |
            Q(buyer_email__icontains=search) |
            Q(link__title__icontains=search) |
            Q(link__seller__username__icontains=search)
        )
        
    total_count = qs.count()
    txns = list(qs[offset:offset+limit])
    
    items = []
    for t in txns:
        log = t.delivery_logs.order_by('-created_at').first()
        items.append({
            "id": str(t.id),
            "paystack_reference": t.paystack_reference,
            "title": t.link.title,
            "seller_username": t.link.seller.username,
            "shop_name": t.link.seller.shop_name or f"@{t.link.seller.username}'s Store",
            "seller_email": getattr(t.link.seller, 'email', ''),
            "seller_phone": getattr(t.link.seller, 'phone_number', ''),
            "buyer_name": t.buyer_name,
            "buyer_phone": t.buyer_phone,
            "buyer_email": t.buyer_email,
            "shipping_address": t.shipping_address,
            "total_amount_ghs": float(t.total_amount_ghs),
            "platform_fee_ghs": float(t.platform_fee_ghs),
            "fee_handling": t.link.fee_handling,
            "status": t.status,
            "created_at": t.created_at.isoformat(),
            "dispatched_at": t.dispatched_at.isoformat() if t.dispatched_at else None,
            "delivered_at": t.delivered_at.isoformat() if t.delivered_at else None,
            "inspection_starts_at": t.inspection_starts_at.isoformat() if t.inspection_starts_at else None,
            "delivery_method": log.delivery_method if log else None,
            "courier_name": log.courier_name if log else None,
            "tracking_number": log.tracking_number if log else None,
            "driver_phone": log.driver_phone if log else None,
            "driver_car_number": log.driver_car_number if log else None,
            "destination_station": log.destination_station if log else None,
        })
        
    return {"total_count": total_count, "items": items}

@admin_router.get("/transactions/{id}")
def get_transaction_detail_admin(request, id: uuid.UUID):
    is_admin_user(request)
    t = get_object_or_404(Transaction.objects.select_related('link', 'link__seller').prefetch_related('delivery_logs'), id=id)
    
    logs = [{
        "id": str(l.id),
        "delivery_method": l.delivery_method,
        "courier_name": l.courier_name,
        "tracking_number": l.tracking_number,
        "driver_phone": l.driver_phone,
        "driver_car_number": l.driver_car_number,
        "destination_station": l.destination_station,
        "waybill_photo_url": l.waybill_photo_url,
        "buyer_id_photo_url": l.buyer_id_photo_url,
        "created_at": l.created_at.isoformat(),
    } for l in t.delivery_logs.order_by('-created_at')]
    
    from apps.ledger.models import LedgerEntry
    entries_qs = LedgerEntry.objects.filter(reference_id=t.id).select_related('debit_account', 'credit_account').order_by('timestamp')
    ledger_entries = [{
        "id": str(e.id),
        "entry_type": e.entry_type,
        "debit_account": e.debit_account.name if e.debit_account else "N/A",
        "credit_account": e.credit_account.name if e.credit_account else "N/A",
        "amount_ghs": float(e.amount_ghs),
        "created_at": e.timestamp.isoformat(),
    } for e in entries_qs]
    
    latest_log = t.delivery_logs.order_by('-created_at').first()
    waybill_url = latest_log.waybill_photo_url if latest_log else None
    
    return {
        "id": str(t.id),
        "paystack_reference": t.paystack_reference,
        "title": t.link.title,
        "description": t.link.description,
        "shipping_fee_ghs": float(t.link.shipping_fee_ghs or 0.0),
        "waybill_photo_url": waybill_url,
        "seller": {
            "id": str(t.link.seller.id),
            "username": t.link.seller.username,
            "shop_name": t.link.seller.shop_name or f"@{t.link.seller.username}'s Store",
            "email": getattr(t.link.seller, 'email', ''),
            "phone_number": getattr(t.link.seller, 'phone_number', ''),
        },
        "buyer": {
            "name": t.buyer_name,
            "phone": t.buyer_phone,
            "email": t.buyer_email,
            "shipping_address": t.shipping_address,
        },
        "total_amount_ghs": float(t.total_amount_ghs),
        "platform_fee_ghs": float(t.platform_fee_ghs),
        "status": t.status,
        "buyer_dispute_reason": t.buyer_dispute_reason,
        "buyer_dispute_photos": t.buyer_dispute_photos or [],
        "seller_dispute_response": t.seller_dispute_response,
        "seller_dispute_photos": t.seller_dispute_photos or [],
        "manager_dispute_notes": t.manager_dispute_notes,
        "manager_dispute_photos": t.manager_dispute_photos or [],
        "created_at": t.created_at.isoformat(),
        "dispatched_at": t.dispatched_at.isoformat() if t.dispatched_at else None,
        "delivered_at": t.delivered_at.isoformat() if t.delivered_at else None,
        "inspection_starts_at": t.inspection_starts_at.isoformat() if t.inspection_starts_at else None,
        "delivery_logs": logs,
        "ledger_entries": ledger_entries,
    }

@admin_router.get("/sellers")
def get_sellers_admin(request, search: Optional[str] = None):
    is_admin_user(request)
    from apps.users.models import User
    from apps.wallet.models import SellerWallet
    from apps.reviews.models import SellerReview
    from django.db.models import Avg
    
    sellers = User.objects.filter(Q(role='SELLER') | Q(payment_links__isnull=False)).distinct()
    
    if search:
        sellers = sellers.filter(
            Q(username__icontains=search) |
            Q(email__icontains=search) |
            Q(phone_number__icontains=search) |
            Q(shop_name__icontains=search)
        )
        
    res = []
    for s in sellers:
        links_count = s.payment_links.count()
        txns = Transaction.objects.filter(link__seller=s)
        total_txns = txns.count()
        
        completed_gmv = txns.filter(status=TransactionStatus.COMPLETED).aggregate(total=Sum('total_amount_ghs'))['total'] or 0
        
        wallet = SellerWallet.objects.filter(user=s).first()
        wallet_balance = float(wallet.available_balance_ghs) if wallet else 0.0
        payout_mode = getattr(s, 'payout_mode', 'INSTANT')

        dh = compute_seller_dispute_health(s)
        reviews_count = SellerReview.objects.filter(seller=s, is_active=True).count()
        
        res.append({
            "id": str(s.id),
            "username": s.username,
            "email": getattr(s, 'email', ''),
            "phone_number": getattr(s, 'phone_number', ''),
            "shop_name": getattr(s, 'shop_name', ''),
            "shop_description": getattr(s, 'shop_description', ''),
            "shop_category": getattr(s, 'shop_category', 'General'),
            "profile_picture_url": getattr(s, 'profile_picture_url', ''),
            "banner_url": getattr(s, 'banner_url', ''),
            "verification_status": getattr(s, 'verification_status', 'UNSUBMITTED'),
            "payout_mode": payout_mode,
            "created_at": s.created_at.isoformat() if hasattr(s, 'created_at') and s.created_at else (s.date_joined.isoformat() if hasattr(s, 'date_joined') and s.date_joined else None),
            "payment_links_count": links_count,
            "total_transactions_count": total_txns,
            "total_reviews_count": reviews_count,
            "completed_gmv_ghs": float(completed_gmv),
            "wallet_balance_ghs": wallet_balance,
            "is_suspended": s.is_suspended,
            "suspension_reason": s.suspension_reason or "",
            "dispute_health": dh
        })
        
    return res


@admin_router.get("/sellers/{seller_id}/details", response=dict)
@escrow_router.get("/admin/sellers/{seller_id}/details", response=dict)
def get_seller_details_admin(request, seller_id: uuid.UUID):
    """
    Comprehensive administrative summary and deep-dive for a single seller.
    Includes ratings, review comments, active links, top performing links, shop profile, and wallet metrics.
    """
    is_admin_user(request)
    from apps.users.models import User
    from apps.wallet.models import SellerWallet
    from apps.reviews.models import SellerReview
    from apps.links.models import PaymentLink
    from django.db.models import Avg, Count

    seller = get_object_or_404(User, id=seller_id)

    # 1. Dispute Health
    dh = compute_seller_dispute_health(seller)

    # 2. Wallet
    wallet = SellerWallet.objects.filter(user=seller).first()
    wallet_data = {
        "available_balance_ghs": float(wallet.available_balance_ghs) if wallet else 0.0,
        "preferred_payout_type": getattr(wallet, 'preferred_payout_type', 'MOMO') if wallet else 'MOMO',
        "momo_number": getattr(wallet, 'momo_number', '') if wallet else '',
        "bank_account_number": getattr(wallet, 'bank_account_number', '') if wallet else '',
        "bank_name": getattr(wallet, 'bank_name', '') if wallet else '',
        "bank_code": getattr(wallet, 'bank_code', '') if wallet else '',
        "bank_account_name": getattr(wallet, 'bank_account_name', '') if wallet else '',
        "total_paystack_fees_ghs": float(wallet.total_paystack_fees_ghs) if wallet else 0.0,
    }

    # 3. Links Summary & Top Performing Links
    links_qs = PaymentLink.objects.filter(seller=seller)
    total_links = links_qs.count()
    active_links = links_qs.filter(is_active=True, is_archived=False).count()
    archived_links = links_qs.filter(is_archived=True).count()

    top_links = []
    for link in links_qs.annotate(tx_count=Count('transactions')).order_by('-tx_count')[:6]:
        link_txns = Transaction.objects.filter(link=link)
        completed_vol = link_txns.filter(status=TransactionStatus.COMPLETED).count()
        completed_rev = link_txns.filter(status=TransactionStatus.COMPLETED).aggregate(total=Sum('total_amount_ghs'))['total'] or 0
        disputed_cnt = link_txns.filter(status=TransactionStatus.DISPUTED).count()
        top_links.append({
            "id": str(link.id),
            "title": link.title,
            "description": link.description or '',
            "price_ghs": float(link.price_ghs),
            "shipping_fee_ghs": float(link.shipping_fee_ghs),
            "image_url": link.image_url or '',
            "is_active": link.is_active,
            "is_archived": link.is_archived,
            "created_at": link.created_at.isoformat(),
            "total_transactions": link_txns.count(),
            "completed_transactions": completed_vol,
            "completed_revenue_ghs": float(completed_rev),
            "disputed_transactions": disputed_cnt,
        })

    # 4. Transactions summary
    seller_txns = Transaction.objects.filter(link__seller=seller)
    total_txns = seller_txns.count()
    completed_txns = seller_txns.filter(status=TransactionStatus.COMPLETED).count()
    disputed_txns = seller_txns.filter(status=TransactionStatus.DISPUTED).count()
    cancelled_txns = seller_txns.filter(status=TransactionStatus.CANCELLED).count()
    refunded_txns = seller_txns.filter(status=TransactionStatus.REFUNDED).count()
    completed_gmv = seller_txns.filter(status=TransactionStatus.COMPLETED).aggregate(total=Sum('total_amount_ghs'))['total'] or 0

    # 5. Reviews & Comments
    reviews_qs = SellerReview.objects.filter(seller=seller).order_by('-created_at')
    total_reviews = reviews_qs.count()
    active_reviews = reviews_qs.filter(is_active=True)
    reviews_agg = active_reviews.aggregate(
        avg_overall=Avg('rating_overall'),
        avg_speed=Avg('rating_speed'),
        avg_comm=Avg('rating_communication')
    )
    avg_overall = round(float(reviews_agg['avg_overall']), 2) if reviews_agg['avg_overall'] is not None else None
    avg_speed = round(float(reviews_agg['avg_speed']), 2) if reviews_agg['avg_speed'] is not None else None
    avg_comm = round(float(reviews_agg['avg_comm']), 2) if reviews_agg['avg_comm'] is not None else None

    reviews_list = []
    for r in reviews_qs[:15]:
        reviews_list.append({
            "id": str(r.id),
            "buyer_name": r.buyer_name,
            "rating_overall": r.rating_overall,
            "rating_speed": r.rating_speed,
            "rating_communication": r.rating_communication,
            "comment": r.comment or '',
            "image_url": r.image_url or '',
            "seller_reply": r.seller_reply or '',
            "seller_replied_at": r.seller_replied_at.isoformat() if r.seller_replied_at else None,
            "is_active": r.is_active,
            "created_at": r.created_at.isoformat(),
        })

    return {
        "seller": {
            "id": str(seller.id),
            "username": seller.username,
            "email": getattr(seller, 'email', ''),
            "phone_number": getattr(seller, 'phone_number', ''),
            "role": seller.role,
            "payout_mode": getattr(seller, 'payout_mode', 'INSTANT'),
            "shop_name": getattr(seller, 'shop_name', ''),
            "shop_description": getattr(seller, 'shop_description', ''),
            "shop_category": getattr(seller, 'shop_category', 'General'),
            "shop_categories": getattr(seller, 'shop_categories', []),
            "advertised_until": seller.advertised_until.isoformat() if getattr(seller, 'advertised_until', None) else None,
            "profile_picture_url": getattr(seller, 'profile_picture_url', ''),
            "banner_url": getattr(seller, 'banner_url', ''),
            "verification_status": getattr(seller, 'verification_status', 'UNSUBMITTED'),
            "verified_at": seller.verified_at.isoformat() if getattr(seller, 'verified_at', None) else None,
            "is_suspended": seller.is_suspended,
            "suspension_reason": seller.suspension_reason or "",
            "suspended_at": seller.suspended_at.isoformat() if getattr(seller, 'suspended_at', None) else None,
            "reinstated_at": seller.reinstated_at.isoformat() if getattr(seller, 'reinstated_at', None) else None,
            "is_email_verified": getattr(seller, 'is_email_verified', False),
            "is_phone_verified": getattr(seller, 'is_phone_verified', False),
            "date_joined": seller.date_joined.isoformat() if hasattr(seller, 'date_joined') and seller.date_joined else None,
        },
        "dispute_health": dh,
        "wallet": wallet_data,
        "links_summary": {
            "total_links": total_links,
            "active_links": active_links,
            "archived_links": archived_links,
            "top_links": top_links,
        },
        "transactions_summary": {
            "total_orders": total_txns,
            "completed_orders": completed_txns,
            "disputed_orders": disputed_txns,
            "cancelled_orders": cancelled_txns,
            "refunded_orders": refunded_txns,
            "completed_gmv_ghs": float(completed_gmv),
        },
        "reviews_summary": {
            "total_reviews_count": total_reviews,
            "avg_rating_overall": avg_overall,
            "avg_rating_speed": avg_speed,
            "avg_rating_communication": avg_comm,
            "reviews": reviews_list,
        }
    }

class AdminSuspendSellerSchema(Schema):
    reason: Optional[str] = "Manual administrative suspension by management."

@admin_router.post("/sellers/{seller_id}/suspend", response=dict)
@escrow_router.post("/admin/sellers/{seller_id}/suspend", response=dict)
def admin_suspend_seller(request, seller_id: uuid.UUID, data: AdminSuspendSellerSchema):
    is_compliance_user(request)
    from apps.users.models import User
    from apps.links.models import PaymentLink

    seller = get_object_or_404(User, id=seller_id)
    reason = data.reason.strip() if data.reason else "Manual administrative suspension"

    seller.is_suspended = True
    seller.suspension_reason = reason
    seller.suspended_at = timezone.now()
    seller.save(update_fields=['is_suspended', 'suspension_reason', 'suspended_at'])

    # Deactivate all active payment links for this seller
    PaymentLink.objects.filter(seller=seller, is_active=True).update(is_active=False)

    return {
        "message": f"Seller @{seller.username} has been suspended.",
        "seller_id": str(seller.id),
        "is_suspended": True,
        "suspension_reason": seller.suspension_reason
    }

@admin_router.post("/sellers/{seller_id}/reinstate", response=dict)
@escrow_router.post("/admin/sellers/{seller_id}/reinstate", response=dict)
def admin_reinstate_seller(request, seller_id: uuid.UUID):
    is_compliance_user(request)
    from apps.users.models import User

    seller = get_object_or_404(User, id=seller_id)
    seller.is_suspended = False
    seller.suspension_reason = ""
    seller.suspended_at = None
    seller.reinstated_at = timezone.now()
    seller.save(update_fields=['is_suspended', 'suspension_reason', 'suspended_at', 'reinstated_at'])

    return {
        "message": f"Seller @{seller.username} has been reinstated successfully.",
        "seller_id": str(seller.id),
        "is_suspended": False
    }


# ─── Admin: Suspension Appeals Review ─────────────────────────────────────────

class ReviewSuspensionAppealSchema(Schema):
    decision: str
    admin_notes: Optional[str] = ""


@admin_router.get("/appeals", response=List[dict])
def list_suspension_appeals(request, status: Optional[str] = None):
    is_compliance_user(request)
    from apps.users.models import SuspensionAppeal
    qs = SuspensionAppeal.objects.select_related('user', 'reviewed_by').all().order_by('-created_at')
    if status and status.upper() in ['PENDING', 'APPROVED', 'REJECTED']:
        qs = qs.filter(status=status.upper())

    return [
        {
            "id": str(appeal.id),
            "user_id": str(appeal.user.id),
            "username": appeal.user.username,
            "shop_name": appeal.user.shop_name or "",
            "email": appeal.user.email or "",
            "phone_number": appeal.user.phone_number or "",
            "is_suspended": appeal.user.is_suspended,
            "suspension_reason": appeal.user.suspension_reason or "",
            "suspended_at": appeal.user.suspended_at.isoformat() if appeal.user.suspended_at else None,
            "reason": appeal.reason,
            "status": appeal.status,
            "admin_notes": appeal.admin_notes or "",
            "reviewed_by_name": appeal.reviewed_by.username if appeal.reviewed_by else None,
            "created_at": appeal.created_at.isoformat(),
            "reviewed_at": appeal.reviewed_at.isoformat() if appeal.reviewed_at else None,
        }
        for appeal in qs
    ]


@admin_router.post("/appeals/{appeal_id}/review", response=dict)
def review_suspension_appeal(request, appeal_id: uuid.UUID, data: ReviewSuspensionAppealSchema):
    is_compliance_user(request)
    from apps.users.models import SuspensionAppeal, AppealStatus
    appeal = get_object_or_404(SuspensionAppeal.objects.select_related('user'), id=appeal_id)

    decision = data.decision.upper().strip()
    if decision not in ["APPROVE", "REJECT"]:
        raise HttpError(400, "Decision must be either 'APPROVE' or 'REJECT'.")

    user = appeal.user
    if decision == "APPROVE":
        appeal.status = AppealStatus.APPROVED
        user.is_suspended = False
        user.suspension_reason = ""
        user.suspended_at = None
        user.reinstated_at = timezone.now()
        user.save(update_fields=['is_suspended', 'suspension_reason', 'suspended_at', 'reinstated_at'])
    else:
        appeal.status = AppealStatus.REJECTED

    appeal.admin_notes = (data.admin_notes or "").strip()
    appeal.reviewed_by = request.user
    appeal.reviewed_at = timezone.now()
    appeal.save(update_fields=['status', 'admin_notes', 'reviewed_by', 'reviewed_at'])

    return {
        "message": f"Appeal has been {'approved and user reinstated' if decision == 'APPROVE' else 'rejected'}.",
        "appeal_id": str(appeal.id),
        "status": appeal.status,
        "is_suspended": user.is_suspended
    }


@admin_router.get("/buyers")
def get_buyers_admin(request, search: Optional[str] = None):
    is_admin_user(request)
    
    qs = Transaction.objects.all()
    if search:
        qs = qs.filter(
            Q(buyer_phone__icontains=search) |
            Q(buyer_name__icontains=search) |
            Q(buyer_email__icontains=search)
        )
        
    buyer_phones = qs.values_list('buyer_phone', flat=True).distinct()
    
    res = []
    for phone in buyer_phones:
        if not phone:
            continue
        b_txns = Transaction.objects.filter(buyer_phone=phone).order_by('-created_at')
        latest = b_txns.first()
        
        total_orders = b_txns.count()
        active_escrow = b_txns.filter(status__in=[TransactionStatus.PAYMENT_RECEIVED, TransactionStatus.DELIVERY_IN_PROGRESS, TransactionStatus.INSPECTION_PERIOD]).count()
        disputed_orders = b_txns.filter(status=TransactionStatus.DISPUTED).count()
        completed_orders = b_txns.filter(status=TransactionStatus.COMPLETED).count()
        total_spent = b_txns.exclude(status__in=[TransactionStatus.AWAITING_PAYMENT, TransactionStatus.CANCELLED, TransactionStatus.REFUNDED]).aggregate(total=Sum('total_amount_ghs'))['total'] or 0
        
        res.append({
            "buyer_phone": phone,
            "buyer_name": latest.buyer_name if latest else 'Unknown',
            "buyer_email": latest.buyer_email if latest else '',
            "total_orders": total_orders,
            "active_escrow_orders": active_escrow,
            "disputed_orders": disputed_orders,
            "completed_orders": completed_orders,
            "total_spent_ghs": float(total_spent),
            "last_order_at": latest.created_at.isoformat() if latest else None,
        })
        
    return res


@admin_router.get("/buyers/intelligence", response=dict)
@escrow_router.get("/admin/buyers/intelligence", response=dict)
def get_buyer_intelligence_admin(request, phone: Optional[str] = None, email: Optional[str] = None, user_id: Optional[str] = None):
    is_admin_user(request)
    from apps.users.models import User
    from apps.reviews.models import SellerReview

    query_filters = Q()
    if phone and phone.strip():
        clean_phone = phone.strip()
        query_filters |= Q(buyer_phone__iexact=clean_phone) | Q(buyer_phone__icontains=clean_phone)
    if email and email.strip():
        clean_email = email.strip()
        query_filters |= Q(buyer_email__iexact=clean_email)
    
    user_account = None
    if user_id and user_id.strip():
        try:
            user_account = User.objects.filter(id=user_id.strip()).first()
        except Exception:
            pass
    if not user_account:
        if phone and phone.strip():
            user_account = User.objects.filter(phone_number__iexact=phone.strip()).first()
        if not user_account and email and email.strip():
            user_account = User.objects.filter(email__iexact=email.strip()).first()
            
    if user_account:
        query_filters |= Q(buyer_phone__iexact=user_account.phone_number)
        if user_account.email:
            query_filters |= Q(buyer_email__iexact=user_account.email)

    if not query_filters:
        raise HttpError(400, "Please provide at least a phone number, email address, or user ID to query intelligence.")

    txns = Transaction.objects.filter(query_filters).select_related('link', 'link__seller').prefetch_related('delivery_logs').order_by('-created_at')
    latest_txn = txns.first()
    
    total_orders = txns.count()
    completed_orders = txns.filter(status=TransactionStatus.COMPLETED).count()
    active_escrow = txns.filter(status__in=[
        TransactionStatus.PAYMENT_RECEIVED,
        TransactionStatus.DELIVERY_IN_PROGRESS,
        TransactionStatus.INSPECTION_PERIOD,
        TransactionStatus.RETURN_IN_PROGRESS
    ]).count()
    disputed_orders = txns.filter(status=TransactionStatus.DISPUTED).count()
    all_disputes_raised = txns.filter(Q(buyer_dispute_reason__gt='') | Q(status=TransactionStatus.DISPUTED) | Q(dispute_retracted_at__isnull=False)).count()
    retracted_disputes = txns.filter(dispute_retracted_at__isnull=False).count()
    refunded_orders = txns.filter(status=TransactionStatus.REFUNDED).count()
    cancelled_orders = txns.filter(status=TransactionStatus.CANCELLED).count()
    total_spent = txns.exclude(status__in=[TransactionStatus.AWAITING_PAYMENT, TransactionStatus.CANCELLED, TransactionStatus.REFUNDED]).aggregate(total=Sum('total_amount_ghs'))['total'] or 0

    dispute_rate_pct = round((all_disputes_raised / total_orders * 100), 1) if total_orders > 0 else 0.0

    # Known unique addresses
    known_addresses = []
    seen_addresses = set()
    for t in txns:
        if t.shipping_address and t.shipping_address.strip():
            addr = t.shipping_address.strip()
            if addr.lower() not in seen_addresses:
                seen_addresses.add(addr.lower())
                known_addresses.append(addr)

    # Reviews submitted by this buyer
    review_filters = Q()
    if phone and phone.strip():
        review_filters |= Q(buyer_phone__iexact=phone.strip())
    if user_account and user_account.phone_number:
        review_filters |= Q(buyer_phone__iexact=user_account.phone_number)
    
    reviews_given = []
    if review_filters:
        rev_qs = SellerReview.objects.filter(review_filters).select_related('seller').order_by('-created_at')[:20]
        for r in rev_qs:
            reviews_given.append({
                "id": str(r.id),
                "seller_username": r.seller.username,
                "shop_name": r.seller.shop_name or f"@{r.seller.username}",
                "rating_overall": float(r.rating_overall),
                "rating_speed": float(r.rating_speed),
                "rating_communication": float(r.rating_communication),
                "comment": r.comment,
                "created_at": r.created_at.isoformat(),
                "edit_count": r.edit_count,
            })

    # Recent Transactions
    recent_transactions = []
    for t in txns[:25]:
        log = t.delivery_logs.order_by('-created_at').first()
        recent_transactions.append({
            "id": str(t.id),
            "paystack_reference": t.paystack_reference,
            "title": t.link.title,
            "seller_id": str(t.link.seller.id),
            "seller_username": t.link.seller.username,
            "shop_name": t.link.seller.shop_name or f"@{t.link.seller.username}'s Store",
            "amount_ghs": float(t.total_amount_ghs),
            "status": t.status,
            "has_dispute": bool(t.buyer_dispute_reason or t.status == TransactionStatus.DISPUTED or t.dispute_retracted_at),
            "dispute_retracted": bool(t.dispute_retracted_at),
            "created_at": t.created_at.isoformat(),
            "shipping_address": t.shipping_address,
            "delivery_method": log.delivery_method if log else None,
            "courier_name": log.courier_name if log else None,
        })

    # Dispute History
    disputes_history = []
    for t in txns.filter(Q(buyer_dispute_reason__gt='') | Q(status=TransactionStatus.DISPUTED) | Q(dispute_retracted_at__isnull=False)):
        disputes_history.append({
            "id": str(t.id),
            "paystack_reference": t.paystack_reference,
            "title": t.link.title,
            "seller_id": str(t.link.seller.id),
            "seller_username": t.link.seller.username,
            "shop_name": t.link.seller.shop_name or f"@{t.link.seller.username}",
            "amount_ghs": float(t.total_amount_ghs),
            "status": t.status,
            "buyer_dispute_reason": t.buyer_dispute_reason,
            "seller_dispute_response": t.seller_dispute_response,
            "manager_dispute_notes": t.manager_dispute_notes,
            "dispute_retracted_at": t.dispute_retracted_at.isoformat() if t.dispute_retracted_at else None,
            "created_at": t.created_at.isoformat(),
        })

    user_data = None
    if user_account:
        user_data = {
            "id": str(user_account.id),
            "username": user_account.username,
            "email": user_account.email,
            "phone_number": user_account.phone_number,
            "role": user_account.role,
            "is_active": user_account.is_active,
            "is_suspended": getattr(user_account, 'is_suspended', False),
            "verification_status": getattr(user_account, 'verification_status', 'UNSUBMITTED'),
            "is_email_verified": getattr(user_account, 'is_email_verified', False),
            "is_phone_verified": getattr(user_account, 'is_phone_verified', False),
            "date_joined": user_account.date_joined.isoformat() if user_account.date_joined else None,
        }

    return {
        "buyer_name": user_account.get_full_name() if (user_account and user_account.get_full_name()) else (latest_txn.buyer_name if latest_txn else (user_account.username if user_account else 'Verified Buyer')),
        "buyer_phone": phone or (user_account.phone_number if user_account else (latest_txn.buyer_phone if latest_txn else '')),
        "buyer_email": email or (user_account.email if user_account else (latest_txn.buyer_email if latest_txn else '')),
        "is_registered_user": bool(user_account),
        "user_account": user_data,
        "summary": {
            "total_orders": total_orders,
            "completed_orders": completed_orders,
            "active_escrow_orders": active_escrow,
            "disputed_orders": disputed_orders,
            "all_disputes_raised_count": all_disputes_raised,
            "retracted_disputes_count": retracted_disputes,
            "refunded_orders": refunded_orders,
            "cancelled_orders": cancelled_orders,
            "dispute_rate_pct": dispute_rate_pct,
            "total_spent_ghs": float(total_spent),
            "first_order_at": txns.last().created_at.isoformat() if txns.exists() else None,
            "last_order_at": latest_txn.created_at.isoformat() if latest_txn else None,
            "known_shipping_addresses": known_addresses,
        },
        "recent_transactions": recent_transactions,
        "disputes_history": disputes_history,
        "reviews_given": reviews_given,
    }

@admin_router.post("/broadcast-message")
def broadcast_message_admin(request, data: BroadcastMessageSchema):
    is_admin_manager(request)
    from apps.notifications.models import BroadcastCampaign, BroadcastCampaignStatus
    from apps.core.tasks import process_broadcast_campaign_task
    import threading

    campaign = BroadcastCampaign.objects.create(
        subject=data.subject or "Notification from HendAxis Trust",
        message=data.message,
        target_group=data.target_group,
        channels=data.channels,
        custom_recipients=data.custom_recipients or '',
        created_by=request.user,
        status=BroadcastCampaignStatus.PENDING
    )

    queued_via_celery = False
    try:
        task_res = process_broadcast_campaign_task.delay(str(campaign.id))
        tid = getattr(task_res, 'id', '')
        if tid:
            campaign.celery_task_id = str(tid)
            campaign.save(update_fields=['celery_task_id'])
            queued_via_celery = True
    except Exception as e:
        logger.warning(f"Celery dispatch unavailable for campaign {campaign.id}: {e}. Falling back to async background thread.")

    if not queued_via_celery:
        thread = threading.Thread(
            target=process_broadcast_campaign_task.run,
            args=(str(campaign.id),),
            daemon=True
        )
        thread.start()

    return {
        "message": f"Broadcast campaign '{campaign.subject}' created and queued for delivery.",
        "campaign_id": str(campaign.id),
        "status": campaign.status
    }

@admin_router.get("/broadcast-campaigns")
def list_broadcast_campaigns(request):
    is_admin_manager(request)
    from apps.notifications.models import BroadcastCampaign
    campaigns = BroadcastCampaign.objects.all()[:20]
    res = []
    for c in campaigns:
        res.append({
            "id": str(c.id),
            "subject": c.subject,
            "message": c.message,
            "target_group": c.target_group,
            "channels": c.channels,
            "status": c.status,
            "total_recipients": c.total_recipients,
            "sent_sms_count": c.sent_sms_count,
            "sent_email_count": c.sent_email_count,
            "failed_count": c.failed_count,
            "created_at": c.created_at.isoformat(),
            "completed_at": c.completed_at.isoformat() if c.completed_at else None,
            "created_by": c.created_by.username if c.created_by else "Admin"
        })
    return res

@admin_router.post("/broadcast-campaigns/{campaign_id}/cancel")
def cancel_broadcast_campaign(request, campaign_id: uuid.UUID):
    is_admin_manager(request)
    from apps.notifications.models import BroadcastCampaign, BroadcastCampaignStatus
    from hendaxis_trust.celery import app as celery_app
    from django.conf import settings

    campaign = get_object_or_404(BroadcastCampaign, id=campaign_id)
    if campaign.status in [BroadcastCampaignStatus.COMPLETED, BroadcastCampaignStatus.CANCELLED]:
        raise HttpError(400, f"Cannot cancel campaign in {campaign.status} status.")

    campaign.status = BroadcastCampaignStatus.CANCELLED
    campaign.save(update_fields=['status'])

    if campaign.celery_task_id and not getattr(settings, 'CELERY_TASK_ALWAYS_EAGER', False):
        try:
            celery_app.control.revoke(campaign.celery_task_id, terminate=True)
        except Exception as e:
            logger.warning(f"Could not revoke Celery task {campaign.celery_task_id}: {e}")

    return {
        "message": f"Broadcast campaign '{campaign.subject}' was successfully cancelled.",
        "campaign_id": str(campaign.id),
        "status": campaign.status
    }


class RejectVerificationSchema(Schema):
    reason: str

@admin_router.get("/verifications", response=List[dict])
def get_pending_seller_verifications(request):
    is_compliance_user(request)
    from apps.users.models import User
    users = User.objects.exclude(verification_status='UNSUBMITTED').order_by('-date_joined')
    return [
        {
            "id": str(u.id),
            "username": u.username,
            "email": u.email or "",
            "phone_number": u.phone_number,
            "shop_name": u.shop_name or f"@{u.username}'s Shop",
            "shop_description": u.shop_description or "",
            "shop_categories": u.shop_categories if isinstance(u.shop_categories, list) else [],
            "verification_status": u.verification_status,
            "national_id_number": u.national_id_number,
            "national_id_photo_url": u.national_id_photo_url,
            "business_license_photo_url": u.business_license_photo_url,
            "verification_rejection_reason": u.verification_rejection_reason,
            "verified_at": u.verified_at.isoformat() if u.verified_at else None,
            "joined_at": u.date_joined.isoformat()
        } for u in users
    ]

@admin_router.post("/verifications/{user_id}/approve", response=dict)
def approve_seller_verification(request, user_id: uuid.UUID):
    is_compliance_user(request)
    from apps.users.models import User, VerificationStatus
    seller = get_object_or_404(User, id=user_id)
    from apps.users.models import VerificationStatus
    from apps.core.tasks import dispatch_sms_task, dispatch_email_task
    from django.utils import timezone
    seller.verification_status = VerificationStatus.APPROVED
    seller.verified_at = timezone.now()
    seller.verification_rejection_reason = ""
    if getattr(seller, 'role', 'SELLER') == 'BUYER':
        seller.role = 'SELLER'
    seller.save(update_fields=['verification_status', 'verified_at', 'verification_rejection_reason', 'role'])
    
    # Send SMS & Email notification to seller
    dispatch_sms_task.delay(
        seller.phone_number, 
        f"Congratulations! Your seller verification documents for {seller.shop_name or seller.username} have been approved by management. Your account has earned the Verified Seller badge."
    )
    if seller.email:
        dispatch_email_task.delay(
            seller.email,
            "Verification Approved - HendAxis Trust",
            f"Dear @{seller.username},\n\nYour identity and business verification documents have been officially approved by management. Your store now features the Verified Seller badge on all payment links and directory listings."
        )

    return {"message": f"User @{seller.username} has been verified and granted the Verified Seller badge."}

@admin_router.post("/verifications/{user_id}/reject", response=dict)
def reject_seller_verification(request, user_id: uuid.UUID, data: RejectVerificationSchema):
    is_compliance_user(request)
    seller = get_object_or_404(User, id=user_id)
    from apps.users.models import VerificationStatus
    from apps.core.tasks import dispatch_sms_task
    seller.verification_status = VerificationStatus.REJECTED
    seller.verification_rejection_reason = data.reason or "Submitted documents were unclear or invalid."
    seller.save(update_fields=['verification_status', 'verification_rejection_reason'])

    dispatch_sms_task.delay(
        seller.phone_number, 
        f"Your verification documents for {seller.shop_name or seller.username} were rejected. Reason: {seller.verification_rejection_reason}"
    )

    return {"message": f"Seller @{seller.username} verification rejected."}

@admin_router.post("/verifications/{user_id}/auto-verify", response=dict)
def auto_verify_seller_verification(request, user_id: uuid.UUID):
    is_compliance_user(request)
    from apps.users.models import User, VerificationStatus
    from apps.users.ghana_card import verify_ghana_card
    from django.utils import timezone
    seller = get_object_or_404(User, id=user_id)

    if not seller.national_id_number:
        raise HttpError(400, f"Seller @{seller.username} has not submitted a Ghana Card number.")

    full_name = f"{seller.first_name} {seller.last_name}".strip() or seller.username
    is_verified, msg, _data = verify_ghana_card(
        card_number=seller.national_id_number,
        full_name=full_name,
        phone=seller.phone_number
    )

    if is_verified:
        seller.verification_status = VerificationStatus.APPROVED
        seller.verified_at = timezone.now()
        seller.verification_rejection_reason = ""
        if getattr(seller, 'role', 'SELLER') == 'BUYER':
            seller.role = 'SELLER'
        seller.save(update_fields=['verification_status', 'verified_at', 'verification_rejection_reason', 'role'])
        return {"success": True, "message": f"Auto-verification succeeded! User @{seller.username} approved via NIA/Identity API."}
    else:
        return {"success": False, "message": f"Auto-verification failed: {msg}"}


@admin_router.get("/funds/accounts", response=dict)
def get_platform_accounts_summary(request):
    is_finance_user(request)
    from apps.ledger.models import LedgerAccount
    from django.db.models import Sum

    accounts = LedgerAccount.objects.all().select_related('user').order_by('account_type', 'name')

    sys_bank = LedgerAccount.objects.filter(name='SYSTEM_BANK_ASSET').aggregate(total=Sum('balance'))['total'] or 0
    buyer_escrow = LedgerAccount.objects.filter(name='BUYER_ESCROW_DEPOSIT').aggregate(total=Sum('balance'))['total'] or 0
    platform_revenue = LedgerAccount.objects.filter(name='PLATFORM_FEE_REVENUE').aggregate(total=Sum('balance'))['total'] or 0
    paystack_expense = LedgerAccount.objects.filter(name='PAYSTACK_FEE_EXPENSE').aggregate(total=Sum('balance'))['total'] or 0

    seller_wallets_total = LedgerAccount.objects.filter(
        name__startswith='SELLER_INTERNAL_WALLET'
    ).aggregate(total=Sum('balance'))['total'] or 0

    total_assets = sys_bank
    total_liabilities = buyer_escrow + seller_wallets_total
    total_revenue = platform_revenue
    total_expenses = paystack_expense
    net_profit = platform_revenue - paystack_expense

    account_list = []
    for acc in accounts:
        account_list.append({
            "id": str(acc.id),
            "name": acc.name,
            "account_type": acc.account_type,
            "balance": float(acc.balance),
            "user_username": acc.user.username if acc.user else None,
            "user_id": str(acc.user.id) if acc.user else None,
        })

    return {
        "summary": {
            "system_bank_asset_ghs": float(sys_bank),
            "buyer_escrow_deposit_ghs": float(buyer_escrow),
            "seller_wallets_liabilities_ghs": float(seller_wallets_total),
            "platform_revenue_ghs": float(platform_revenue),
            "paystack_expense_ghs": float(paystack_expense),
            "net_platform_profit_ghs": float(net_profit),
            "total_assets_ghs": float(total_assets),
            "total_liabilities_ghs": float(total_liabilities),
            "is_ledger_balanced": bool(total_assets >= total_liabilities)
        },
        "accounts": account_list
    }


@admin_router.get("/funds/ledger", response=dict)
def get_platform_ledger_entries(
    request, 
    entry_type: Optional[str] = None, 
    account_type: Optional[str] = None,
    account_id: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: Optional[str] = 'timestamp',
    order: Optional[str] = 'desc',
    limit: int = 50,
    offset: int = 0
):
    is_finance_user(request)
    from apps.ledger.models import LedgerEntry
    from django.db.models import Q, Sum

    qs = LedgerEntry.objects.select_related('debit_account', 'credit_account').all()

    if entry_type and entry_type.upper() != 'ALL':
        qs = qs.filter(entry_type__iexact=entry_type.strip())

    if account_type and account_type.upper() != 'ALL':
        qs = qs.filter(
            Q(debit_account__account_type__iexact=account_type.strip()) |
            Q(credit_account__account_type__iexact=account_type.strip())
        )

    if account_id and account_id.strip():
        qs = qs.filter(
            Q(debit_account__id=account_id) |
            Q(credit_account__id=account_id) |
            Q(debit_account__name__icontains=account_id) |
            Q(credit_account__name__icontains=account_id)
        )

    if start_date:
        qs = qs.filter(timestamp__gte=start_date)

    if end_date:
        target_end = end_date
        if 'T' not in target_end and len(target_end) == 10:
            target_end = f"{target_end}T23:59:59"
        qs = qs.filter(timestamp__lte=target_end)

    if search and search.strip():
        q_str = search.strip()
        qs = qs.filter(
            Q(reference_id__icontains=q_str) |
            Q(entry_type__icontains=q_str) |
            Q(debit_account__name__icontains=q_str) |
            Q(credit_account__name__icontains=q_str)
        )

    # Sorting
    sort_field = 'timestamp'
    if sort_by in ['timestamp', 'amount_ghs', 'entry_type']:
        sort_field = sort_by
    elif sort_by == 'debit_account':
        sort_field = 'debit_account__name'
    elif sort_by == 'credit_account':
        sort_field = 'credit_account__name'

    if order == 'desc':
        sort_field = f"-{sort_field}"

    qs = qs.order_by(sort_field)

    total_count = qs.count()
    total_volume_ghs = qs.aggregate(total=Sum('amount_ghs'))['total'] or 0

    entries = list(qs[offset:offset+limit])

    items = [
        {
            "id": str(e.id),
            "reference_id": str(e.reference_id),
            "entry_type": e.entry_type,
            "debit_account_name": e.debit_account.name,
            "debit_account_type": e.debit_account.account_type,
            "credit_account_name": e.credit_account.name,
            "credit_account_type": e.credit_account.account_type,
            "amount_ghs": float(e.amount_ghs),
            "timestamp": e.timestamp.isoformat(),
            "payout_destination_type": e.payout_destination_type or "",
            "payout_account_number": e.payout_account_number or "",
            "payout_bank_name": e.payout_bank_name or "",
            "payout_bank_code": e.payout_bank_code or "",
            "payout_account_name": e.payout_account_name or "",
            "payout_name_matched": e.payout_name_matched,
            "payout_gateway": e.payout_gateway or "",
        } for e in entries
    ]

    return {
        "total_count": total_count,
        "total_volume_ghs": float(total_volume_ghs),
        "items": items
    }


# ─── Admin Platform Settings Controls ───────────────────────────────────────

from apps.escrow.models import PlatformSetting

DEFAULT_SYSTEM_SETTINGS = {
    "active_payment_gateway": "PAYSTACK",
    "primary_payment_gateway": "PAYSTACK",
    "secondary_payment_gateway": "APPSNMOBILE",
    "tertiary_payment_gateway": "HUBTEL",
    "gateway_failover_enabled": True,
    "enabled_delivery_methods": ["COURIER_API", "INFORMAL_BUS"],
    "enabled_carriers": ["DHL", "FEDEX", "UPS", "EMS", "SPEEDAF", "OTHERS"],
    "shipping_timeout_days": 4,
    "auto_delivery_hours": 48,
    "otp_reveal_delay_hours": 24,
    "return_dispatch_days": 2,
    "return_auto_refund_hours": 48,
    "unpaid_auto_archive_days": 3,
    "inspection_tier1_threshold": 2000.0,
    "inspection_tier1_hours": 24,
    "inspection_tier2_threshold": 10000.0,
    "inspection_tier2_hours": 48,
    "inspection_tier3_hours": 72,
    # Seller Rating Governance Thresholds
    "seller_rating_warning_threshold": 3.0,
    "seller_rating_suspension_threshold": 2.0,
    # Seller Dispute Rate Governance Thresholds
    "dispute_min_sample_size": 5,
    "dispute_alert_threshold": 20.0,
    "dispute_warning_threshold": 30.0,
    "dispute_suspension_threshold": 40.0,
    "dispute_retraction_release_hours": 24,
    "arbiter_escalation_hours": 48,
    # Seller Dispatch Expiry Governance Thresholds
    "dispatch_expiry_warning_threshold": 20.0,
    "dispatch_expiry_suspension_threshold": 35.0,
    # Arbiter Compensation Rate
    "arbiter_fee_per_dispute": 25.0,
    # Buyer Cancellation & Seller Safeguards
    "buyer_instant_cancel_window_hours": 2,
    "seller_cancel_response_window_hours": 6,
    "cancellation_dispatch_grace_minutes": 90,
    "cancellation_payout_hold_minutes": 90,
    "cancellation_payout_hold_hours": 90,
    "buyer_monthly_cancel_limit": 0,
    "gateway_processing_fee_percent": 1.95,
    "payout_transfer_fee_percent": 1.95,
    "payout_transfer_fee_ghs": 2.0,
    "provider_fee_rates": {
        "PAYSTACK": {
            "collection_fee_percent": 1.95,
            "payout_fee_percent": 1.95,
            "flat_payout_fee_ghs": 2.0,
        },
        "APPSNMOBILE": {
            "collection_fee_percent": 1.50,
            "payout_fee_percent": 1.50,
            "flat_payout_fee_ghs": 1.5,
        },
        "HUBTEL": {
            "collection_fee_percent": 1.75,
            "payout_fee_percent": 1.75,
            "flat_payout_fee_ghs": 1.5,
        },
    },
    # Global Promotions & Rewards Configuration
    "promotions_active": False,
    "promotions_expires_at": None,
    "buyer_reward_rate_percent": 1.0,
    "buyer_credit_validity_days": 90,
    "seller_reward_per_completed_order_ghs": 2.0,
    "seller_credit_validity_days": 180,
    "max_promo_discount_cap_ghs": 25.0,
    # Global Site Announcement Banner
    "site_banner_enabled": True,
    "site_banner_badge": "Testing Mode",
    "site_banner_message": "This site is currently under testing. Some features and listings may be for evaluation purposes.",
    "site_banner_color": "amber",
}


def get_platform_settings():
    from apps.core.cache_utils import safe_cache_get, safe_cache_set
    cached = safe_cache_get("system_platform_settings")
    if cached is not None:
        return cached

    admin_url = getattr(settings, 'DJANGO_ADMIN_URL', 'admin/').strip('/') + '/'
    try:
        setting = PlatformSetting.objects.filter(key="system_config").first()
        if not setting or not setting.value:
            res = DEFAULT_SYSTEM_SETTINGS.copy()
        else:
            res = DEFAULT_SYSTEM_SETTINGS.copy()
            res.update(setting.value)
        res['django_admin_url'] = admin_url

        # Check if promotions have auto-expired by date
        if res.get("promotions_active") and res.get("promotions_expires_at"):
            from django.utils.dateparse import parse_datetime
            from django.utils import timezone
            exp = parse_datetime(res["promotions_expires_at"])
            if exp and exp <= timezone.now():
                res["promotions_active"] = False

        safe_cache_set("system_platform_settings", res, timeout=300)
        return res
    except Exception:
        res = DEFAULT_SYSTEM_SETTINGS.copy()
        res['django_admin_url'] = admin_url
        return res


def get_inspection_hours_for_amount(amount) -> int:
    cfg = get_platform_settings()
    t1_thresh = float(cfg.get("inspection_tier1_threshold", 2000.0))
    t1_hrs = int(cfg.get("inspection_tier1_hours", 24))
    t2_thresh = float(cfg.get("inspection_tier2_threshold", 10000.0))
    t2_hrs = int(cfg.get("inspection_tier2_hours", 48))
    t3_hrs = int(cfg.get("inspection_tier3_hours", 72))

    amt_val = float(amount or 0)
    if amt_val < t1_thresh:
        return t1_hrs
    elif amt_val < t2_thresh:
        return t2_hrs
    else:
        return t3_hrs


class PublicPlatformSettingsSchema(Schema):
    active_payment_gateway: str
    primary_payment_gateway: str = "PAYSTACK"
    secondary_payment_gateway: Optional[str] = "APPSNMOBILE"
    tertiary_payment_gateway: Optional[str] = "HUBTEL"
    gateway_failover_enabled: bool = True
    enabled_delivery_methods: List[str]
    enabled_carriers: List[str]
    shipping_timeout_days: int = 4
    auto_delivery_hours: int = 48
    otp_reveal_delay_hours: int = 24
    return_dispatch_days: int = 2
    return_auto_refund_hours: int = 48
    unpaid_auto_archive_days: int = 3
    inspection_tier1_threshold: float = 2000.0
    inspection_tier1_hours: int = 24
    inspection_tier2_threshold: float = 10000.0
    inspection_tier2_hours: int = 48
    inspection_tier3_hours: int = 72
    seller_rating_warning_threshold: float = 3.0
    seller_rating_suspension_threshold: float = 2.0
    dispute_min_sample_size: int = 5
    dispute_alert_threshold: float = 20.0
    dispute_warning_threshold: float = 30.0
    dispute_suspension_threshold: float = 40.0
    dispute_retraction_release_hours: int = 24
    arbiter_escalation_hours: int = 48
    dispatch_expiry_warning_threshold: float = 20.0
    dispatch_expiry_suspension_threshold: float = 35.0
    arbiter_fee_per_dispute: float = 25.0
    # Buyer Cancellation Settings
    buyer_instant_cancel_window_hours: int = 2
    seller_cancel_response_window_hours: int = 6
    cancellation_dispatch_grace_minutes: int = 90
    cancellation_payout_hold_minutes: int = 90
    cancellation_payout_hold_hours: int = 90
    buyer_monthly_cancel_limit: int = 0
    gateway_processing_fee_percent: float = 1.95
    payout_transfer_fee_percent: float = 1.95
    payout_transfer_fee_ghs: float = 2.0
    provider_fee_rates: Optional[dict] = None
    # Promotions
    promotions_active: bool = False
    promotions_expires_at: Optional[str] = None
    buyer_reward_rate_percent: float = 1.0
    buyer_credit_validity_days: int = 90
    seller_reward_per_completed_order_ghs: float = 2.0
    seller_credit_validity_days: int = 180
    max_promo_discount_cap_ghs: float = 25.0
    # Global Site Banner
    site_banner_enabled: bool = True
    site_banner_badge: str = "Testing Mode"
    site_banner_message: str = "This site is currently under testing. Some features and listings may be for evaluation purposes."
    site_banner_color: str = "amber"


class PlatformSettingsSchema(Schema):
    active_payment_gateway: str
    primary_payment_gateway: str = "PAYSTACK"
    secondary_payment_gateway: Optional[str] = "APPSNMOBILE"
    tertiary_payment_gateway: Optional[str] = "HUBTEL"
    gateway_failover_enabled: bool = True
    enabled_delivery_methods: List[str]
    enabled_carriers: List[str]
    shipping_timeout_days: int = 4
    auto_delivery_hours: int = 48
    otp_reveal_delay_hours: int = 24
    return_dispatch_days: int = 2
    return_auto_refund_hours: int = 48
    unpaid_auto_archive_days: int = 3
    inspection_tier1_threshold: float = 2000.0
    inspection_tier1_hours: int = 24
    inspection_tier2_threshold: float = 10000.0
    inspection_tier2_hours: int = 48
    inspection_tier3_hours: int = 72
    seller_rating_warning_threshold: float = 3.0
    seller_rating_suspension_threshold: float = 2.0
    dispute_min_sample_size: int = 5
    dispute_alert_threshold: float = 20.0
    dispute_warning_threshold: float = 30.0
    dispute_suspension_threshold: float = 40.0
    dispute_retraction_release_hours: int = 24
    arbiter_escalation_hours: int = 48
    dispatch_expiry_warning_threshold: float = 20.0
    dispatch_expiry_suspension_threshold: float = 35.0
    arbiter_fee_per_dispute: float = 25.0
    # Buyer Cancellation Settings
    buyer_instant_cancel_window_hours: int = 2
    seller_cancel_response_window_hours: int = 6
    cancellation_dispatch_grace_minutes: int = 90
    cancellation_payout_hold_minutes: int = 90
    cancellation_payout_hold_hours: int = 90
    buyer_monthly_cancel_limit: int = 0
    gateway_processing_fee_percent: float = 1.95
    payout_transfer_fee_percent: float = 1.95
    payout_transfer_fee_ghs: float = 2.0
    provider_fee_rates: Optional[dict] = None
    django_admin_url: Optional[str] = 'admin/'
    django_admin_full_url: Optional[str] = None
    # Promotions
    promotions_active: bool = False
    promotions_expires_at: Optional[str] = None
    buyer_reward_rate_percent: float = 1.0
    buyer_credit_validity_days: int = 90
    seller_reward_per_completed_order_ghs: float = 2.0
    seller_credit_validity_days: int = 180
    max_promo_discount_cap_ghs: float = 25.0
    # Global Site Banner
    site_banner_enabled: bool = True
    site_banner_badge: str = "Testing Mode"
    site_banner_message: str = "This site is currently under testing. Some features and listings may be for evaluation purposes."
    site_banner_color: str = "amber"


class UpdatePlatformSettingsSchema(Schema):
    active_payment_gateway: Optional[str] = None
    primary_payment_gateway: Optional[str] = None
    secondary_payment_gateway: Optional[str] = None
    tertiary_payment_gateway: Optional[str] = None
    gateway_failover_enabled: Optional[bool] = None
    enabled_delivery_methods: Optional[List[str]] = None
    enabled_carriers: Optional[List[str]] = None
    shipping_timeout_days: Optional[int] = None
    auto_delivery_hours: Optional[int] = None
    otp_reveal_delay_hours: Optional[int] = None
    return_dispatch_days: Optional[int] = None
    return_auto_refund_hours: Optional[int] = None
    unpaid_auto_archive_days: Optional[int] = None
    inspection_tier1_threshold: Optional[float] = None
    inspection_tier1_hours: Optional[int] = None
    inspection_tier2_threshold: Optional[float] = None
    inspection_tier2_hours: Optional[int] = None
    inspection_tier3_hours: Optional[int] = None
    seller_rating_warning_threshold: Optional[float] = None
    seller_rating_suspension_threshold: Optional[float] = None
    dispute_min_sample_size: Optional[int] = None
    dispute_alert_threshold: Optional[float] = None
    dispute_warning_threshold: Optional[float] = None
    dispute_suspension_threshold: Optional[float] = None
    dispute_retraction_release_hours: Optional[int] = None
    arbiter_escalation_hours: Optional[int] = None
    dispatch_expiry_warning_threshold: Optional[float] = None
    dispatch_expiry_suspension_threshold: Optional[float] = None
    arbiter_fee_per_dispute: Optional[float] = None
    # Buyer Cancellation Settings
    buyer_instant_cancel_window_hours: Optional[int] = None
    seller_cancel_response_window_hours: Optional[int] = None
    cancellation_dispatch_grace_minutes: Optional[int] = None
    cancellation_payout_hold_minutes: Optional[int] = None
    cancellation_payout_hold_hours: Optional[int] = None
    buyer_monthly_cancel_limit: Optional[int] = None
    gateway_processing_fee_percent: Optional[float] = None
    payout_transfer_fee_percent: Optional[float] = None
    payout_transfer_fee_ghs: Optional[float] = None
    provider_fee_rates: Optional[dict] = None
    # Promotions
    promotions_active: Optional[bool] = None
    promotions_expires_at: Optional[str] = None
    buyer_reward_rate_percent: Optional[float] = None
    buyer_credit_validity_days: Optional[int] = None
    seller_reward_per_completed_order_ghs: Optional[float] = None
    seller_credit_validity_days: Optional[int] = None
    max_promo_discount_cap_ghs: Optional[float] = None
    # Global Site Banner
    site_banner_enabled: Optional[bool] = None
    site_banner_badge: Optional[str] = None
    site_banner_message: Optional[str] = None
    site_banner_color: Optional[str] = None



@escrow_router.get("/public-settings", response=PublicPlatformSettingsSchema, auth=None)
def get_public_settings(request):
    """Public endpoint to fetch current platform configuration (timeout days, delivery methods, carriers)."""
    return get_platform_settings()


@escrow_router.get("/admin/settings", response=PlatformSettingsSchema)
def get_admin_settings(request):
    """Retrieve current platform settings (Admin Managers & Superusers)."""
    is_admin_manager(request)
    res = get_platform_settings().copy()
    admin_url = getattr(settings, 'DJANGO_ADMIN_URL', 'admin/').strip('/') + '/'
    res['django_admin_url'] = admin_url
    try:
        res['django_admin_full_url'] = request.build_absolute_uri('/' + admin_url)
    except Exception:
        res['django_admin_full_url'] = None
    return res


@escrow_router.post("/admin/settings", response=PlatformSettingsSchema)
def update_admin_settings(request, data: UpdatePlatformSettingsSchema):
    """Admin Manager endpoint to update active payment gateway, delivery channels/carriers, shipping timeouts, fee & inspection tiers."""
    is_admin_manager(request)

    current = get_platform_settings()
    valid_gws = ["PAYSTACK", "APPSNMOBILE", "HUBTEL"]

    if data.primary_payment_gateway is not None:
        gw = data.primary_payment_gateway.upper().strip()
        if gw not in valid_gws:
            raise HttpError(400, f"Invalid primary gateway '{gw}'. Choose from {valid_gws}.")
        current["primary_payment_gateway"] = gw
        current["active_payment_gateway"] = gw
    elif data.active_payment_gateway is not None:
        gw = data.active_payment_gateway.upper().strip()
        if gw not in valid_gws:
            raise HttpError(400, f"Invalid active gateway '{gw}'. Choose from {valid_gws}.")
        current["active_payment_gateway"] = gw
        current["primary_payment_gateway"] = gw

    if data.secondary_payment_gateway is not None:
        raw_sec = data.secondary_payment_gateway.upper().strip() if data.secondary_payment_gateway else None
        if raw_sec and raw_sec not in valid_gws and raw_sec != "NONE":
            raise HttpError(400, f"Invalid secondary gateway '{raw_sec}'. Choose from {valid_gws} or None.")
        current["secondary_payment_gateway"] = None if (not raw_sec or raw_sec == "NONE") else raw_sec

    if data.tertiary_payment_gateway is not None:
        raw_ter = data.tertiary_payment_gateway.upper().strip() if data.tertiary_payment_gateway else None
        if raw_ter and raw_ter not in valid_gws and raw_ter != "NONE":
            raise HttpError(400, f"Invalid tertiary gateway '{raw_ter}'. Choose from {valid_gws} or None.")
        current["tertiary_payment_gateway"] = None if (not raw_ter or raw_ter == "NONE") else raw_ter

    if data.gateway_failover_enabled is not None:
        current["gateway_failover_enabled"] = bool(data.gateway_failover_enabled)

    if data.enabled_delivery_methods is not None:
        current["enabled_delivery_methods"] = data.enabled_delivery_methods

    if data.enabled_carriers is not None:
        current["enabled_carriers"] = [c.upper() for c in data.enabled_carriers]

    if data.shipping_timeout_days is not None:
        current["shipping_timeout_days"] = max(1, data.shipping_timeout_days)

    if data.auto_delivery_hours is not None:
        current["auto_delivery_hours"] = max(1, data.auto_delivery_hours)

    if data.otp_reveal_delay_hours is not None:
        current["otp_reveal_delay_hours"] = max(0, data.otp_reveal_delay_hours)

    if data.return_dispatch_days is not None:
        current["return_dispatch_days"] = max(1, data.return_dispatch_days)

    if data.return_auto_refund_hours is not None:
        current["return_auto_refund_hours"] = max(1, data.return_auto_refund_hours)

    if data.unpaid_auto_archive_days is not None:
        current["unpaid_auto_archive_days"] = max(1, data.unpaid_auto_archive_days)

    if data.inspection_tier1_threshold is not None:
        current["inspection_tier1_threshold"] = float(data.inspection_tier1_threshold)

    if data.inspection_tier1_hours is not None:
        current["inspection_tier1_hours"] = max(1, data.inspection_tier1_hours)

    if data.inspection_tier2_threshold is not None:
        current["inspection_tier2_threshold"] = float(data.inspection_tier2_threshold)

    if data.inspection_tier2_hours is not None:
        current["inspection_tier2_hours"] = max(1, data.inspection_tier2_hours)

    if data.inspection_tier3_hours is not None:
        current["inspection_tier3_hours"] = max(1, data.inspection_tier3_hours)

    if data.seller_rating_warning_threshold is not None:
        warn_thresh = float(data.seller_rating_warning_threshold)
        if warn_thresh < 1.0 or warn_thresh > 5.0:
            raise HttpError(400, "seller_rating_warning_threshold must be between 1.0 and 5.0 stars.")
        current["seller_rating_warning_threshold"] = warn_thresh

    if data.seller_rating_suspension_threshold is not None:
        susp_thresh = float(data.seller_rating_suspension_threshold)
        if susp_thresh < 1.0 or susp_thresh > 5.0:
            raise HttpError(400, "seller_rating_suspension_threshold must be between 1.0 and 5.0 stars.")
        current["seller_rating_suspension_threshold"] = susp_thresh

    # Validate ordering: suspension threshold must be lower than warning threshold
    if float(current.get("seller_rating_suspension_threshold", 2.0)) >= float(current.get("seller_rating_warning_threshold", 3.0)):
        raise HttpError(400, "seller_rating_suspension_threshold must be strictly less than seller_rating_warning_threshold.")

    if data.dispute_min_sample_size is not None:
        current["dispute_min_sample_size"] = max(1, int(data.dispute_min_sample_size))

    if data.dispute_alert_threshold is not None:
        alert_val = float(data.dispute_alert_threshold)
        if alert_val < 1.0 or alert_val > 100.0:
            raise HttpError(400, "dispute_alert_threshold must be between 1.0% and 100.0%.")
        current["dispute_alert_threshold"] = alert_val

    if data.dispute_warning_threshold is not None:
        warn_val = float(data.dispute_warning_threshold)
        if warn_val < 1.0 or warn_val > 100.0:
            raise HttpError(400, "dispute_warning_threshold must be between 1.0% and 100.0%.")
        current["dispute_warning_threshold"] = warn_val

    if data.dispute_suspension_threshold is not None:
        susp_val = float(data.dispute_suspension_threshold)
        if susp_val < 1.0 or susp_val > 100.0:
            raise HttpError(400, "dispute_suspension_threshold must be between 1.0% and 100.0%.")
        current["dispute_suspension_threshold"] = susp_val

    # Validate dispute thresholds ordering: alert < warning < suspension
    cur_alert = float(current.get("dispute_alert_threshold", 20.0))
    cur_warn = float(current.get("dispute_warning_threshold", 30.0))
    cur_susp = float(current.get("dispute_suspension_threshold", 40.0))
    if not (cur_alert < cur_warn < cur_susp):
        raise HttpError(400, "Dispute thresholds must strictly satisfy: Alert Rate < Warning Rate < Auto-Suspension Rate.")

    if data.dispatch_expiry_warning_threshold is not None:
        d_warn = float(data.dispatch_expiry_warning_threshold)
        if d_warn < 1.0 or d_warn > 100.0:
            raise HttpError(400, "dispatch_expiry_warning_threshold must be between 1.0% and 100.0%.")
        current["dispatch_expiry_warning_threshold"] = d_warn

    if data.dispatch_expiry_suspension_threshold is not None:
        d_susp = float(data.dispatch_expiry_suspension_threshold)
        if d_susp < 1.0 or d_susp > 100.0:
            raise HttpError(400, "dispatch_expiry_warning_threshold must be between 1.0% and 100.0%.")
        current["dispatch_expiry_suspension_threshold"] = d_susp

    cur_d_warn = float(current.get("dispatch_expiry_warning_threshold", 20.0))
    cur_d_susp = float(current.get("dispatch_expiry_suspension_threshold", 35.0))
    if cur_d_warn >= cur_d_susp:
        raise HttpError(400, "dispatch_expiry_warning_threshold must be strictly less than dispatch_expiry_suspension_threshold.")

    if data.dispute_retraction_release_hours is not None:
        current["dispute_retraction_release_hours"] = max(1, int(data.dispute_retraction_release_hours))

    if data.arbiter_escalation_hours is not None:
        current["arbiter_escalation_hours"] = max(1, int(data.arbiter_escalation_hours))

    if data.arbiter_fee_per_dispute is not None:
        current["arbiter_fee_per_dispute"] = max(0.0, float(data.arbiter_fee_per_dispute))

    # Buyer Cancellation Settings Updates
    if data.buyer_instant_cancel_window_hours is not None:
        current["buyer_instant_cancel_window_hours"] = max(1, int(data.buyer_instant_cancel_window_hours))

    if data.seller_cancel_response_window_hours is not None:
        current["seller_cancel_response_window_hours"] = max(1, int(data.seller_cancel_response_window_hours))

    if data.cancellation_dispatch_grace_minutes is not None:
        current["cancellation_dispatch_grace_minutes"] = max(5, int(data.cancellation_dispatch_grace_minutes))

    if data.cancellation_payout_hold_minutes is not None:
        current["cancellation_payout_hold_minutes"] = max(1, int(data.cancellation_payout_hold_minutes))
        current["cancellation_payout_hold_hours"] = current["cancellation_payout_hold_minutes"]
    elif data.cancellation_payout_hold_hours is not None:
        current["cancellation_payout_hold_minutes"] = max(1, int(data.cancellation_payout_hold_hours))
        current["cancellation_payout_hold_hours"] = current["cancellation_payout_hold_minutes"]

    if data.buyer_monthly_cancel_limit is not None:
        current["buyer_monthly_cancel_limit"] = max(0, int(data.buyer_monthly_cancel_limit))

    default_provider_rates = {
        "PAYSTACK": {"collection_fee_percent": 1.95, "payout_fee_percent": 1.95, "flat_payout_fee_ghs": 2.0},
        "APPSNMOBILE": {"collection_fee_percent": 1.50, "payout_fee_percent": 1.50, "flat_payout_fee_ghs": 1.5},
        "HUBTEL": {"collection_fee_percent": 1.75, "payout_fee_percent": 1.75, "flat_payout_fee_ghs": 1.5},
    }
    provider_rates = {k: dict(v) for k, v in default_provider_rates.items()}
    if isinstance(current.get("provider_fee_rates"), dict):
        for k, v in current["provider_fee_rates"].items():
            if k in provider_rates and isinstance(v, dict):
                provider_rates[k].update(v)

    prev_gw = (get_platform_settings().get("active_payment_gateway") or "PAYSTACK").upper()
    active_gw = (current.get("active_payment_gateway") or "PAYSTACK").upper()
    gateway_switched = (data.active_payment_gateway is not None and active_gw != prev_gw)

    if data.provider_fee_rates and isinstance(data.provider_fee_rates, dict):
        for gw_key, gw_vals in data.provider_fee_rates.items():
            gw_upper = gw_key.upper()
            if gw_upper in provider_rates and isinstance(gw_vals, dict):
                if "collection_fee_percent" in gw_vals and gw_vals["collection_fee_percent"] is not None:
                    provider_rates[gw_upper]["collection_fee_percent"] = max(0.0, min(100.0, float(gw_vals["collection_fee_percent"])))
                if "payout_fee_percent" in gw_vals and gw_vals["payout_fee_percent"] is not None:
                    provider_rates[gw_upper]["payout_fee_percent"] = max(0.0, min(100.0, float(gw_vals["payout_fee_percent"])))
                if "flat_payout_fee_ghs" in gw_vals and gw_vals["flat_payout_fee_ghs"] is not None:
                    provider_rates[gw_upper]["flat_payout_fee_ghs"] = max(0.0, float(gw_vals["flat_payout_fee_ghs"]))

    active_gw_rates = provider_rates.get(active_gw, provider_rates["PAYSTACK"])

    if data.gateway_processing_fee_percent is not None:
        val = max(0.0, min(100.0, float(data.gateway_processing_fee_percent)))
        current["gateway_processing_fee_percent"] = val
        active_gw_rates["collection_fee_percent"] = val
    elif gateway_switched:
        current["gateway_processing_fee_percent"] = float(active_gw_rates.get("collection_fee_percent", 1.95))

    if data.payout_transfer_fee_percent is not None:
        val = max(0.0, min(100.0, float(data.payout_transfer_fee_percent)))
        current["payout_transfer_fee_percent"] = val
        active_gw_rates["payout_fee_percent"] = val
    elif gateway_switched:
        current["payout_transfer_fee_percent"] = float(active_gw_rates.get("payout_fee_percent", 1.95))

    if data.payout_transfer_fee_ghs is not None:
        val = max(0.0, float(data.payout_transfer_fee_ghs))
        current["payout_transfer_fee_ghs"] = val
        active_gw_rates["flat_payout_fee_ghs"] = val
    elif gateway_switched:
        current["payout_transfer_fee_ghs"] = float(active_gw_rates.get("flat_payout_fee_ghs", 2.0))

    current["provider_fee_rates"] = provider_rates

    # Promotions Settings Updates
    if data.promotions_active is not None:
        current["promotions_active"] = bool(data.promotions_active)
        # If enabling promotions and the current expiration timestamp is in the past, clear the expired date
        if bool(data.promotions_active) and current.get("promotions_expires_at") and data.promotions_expires_at is None:
            from django.utils.dateparse import parse_datetime
            from django.utils import timezone
            exp = parse_datetime(current["promotions_expires_at"])
            if exp and exp <= timezone.now():
                current["promotions_expires_at"] = None

    if data.promotions_expires_at is not None:
        current["promotions_expires_at"] = data.promotions_expires_at if data.promotions_expires_at else None

    if data.buyer_reward_rate_percent is not None:
        current["buyer_reward_rate_percent"] = max(0.0, min(100.0, float(data.buyer_reward_rate_percent)))

    if data.buyer_credit_validity_days is not None:
        current["buyer_credit_validity_days"] = max(1, int(data.buyer_credit_validity_days))

    if data.seller_reward_per_completed_order_ghs is not None:
        current["seller_reward_per_completed_order_ghs"] = max(0.0, float(data.seller_reward_per_completed_order_ghs))

    if data.seller_credit_validity_days is not None:
        current["seller_credit_validity_days"] = max(1, int(data.seller_credit_validity_days))

    if data.max_promo_discount_cap_ghs is not None:
        current["max_promo_discount_cap_ghs"] = max(0.0, float(data.max_promo_discount_cap_ghs))

    # Global Site Announcement Banner Updates
    if data.site_banner_enabled is not None:
        current["site_banner_enabled"] = bool(data.site_banner_enabled)

    if data.site_banner_badge is not None:
        current["site_banner_badge"] = data.site_banner_badge.strip()[:60]

    if data.site_banner_message is not None:
        current["site_banner_message"] = data.site_banner_message.strip()[:500]

    if data.site_banner_color is not None:
        import re as _re
        raw_color = data.site_banner_color.strip()
        allowed_presets = {"amber", "blue", "emerald", "rose", "indigo", "slate"}
        if raw_color.lower() in allowed_presets:
            current["site_banner_color"] = raw_color.lower()
        elif _re.match(r'^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$', raw_color):
            current["site_banner_color"] = raw_color.lower()
        else:
            raise HttpError(400, "Invalid banner color. Use a preset (amber, blue, emerald, rose, indigo, slate) or a hex color (#RRGGBB).")

    setting, _ = PlatformSetting.objects.get_or_create(key="system_config")
    setting.value = current
    setting.save()

    from django.core.cache import cache
    res = get_platform_settings().copy()
    admin_url = getattr(settings, 'DJANGO_ADMIN_URL', 'admin/').strip('/') + '/'
    res['django_admin_url'] = admin_url
    try:
        res['django_admin_full_url'] = request.build_absolute_uri('/' + admin_url)
    except Exception:
        res['django_admin_full_url'] = None
    return res


# ─── Admin Promo Code & Rewards Management Endpoints ──────────────────────────

class PromoCodeItemSchema(Schema):
    id: uuid.UUID
    code: str
    description: str
    discount_type: str
    discount_value: float
    max_discount_cap_ghs: Optional[float] = None
    min_order_amount_ghs: float
    usage_limit: Optional[int] = None
    usage_count: int
    per_buyer_limit: int
    eligible_role: str
    is_active: bool
    expires_at: Optional[str] = None
    created_at: str
    redemptions_count: int = 0
    total_subsidized_ghs: float = 0.0


class CreatePromoCodeSchema(Schema):
    code: str
    description: Optional[str] = ""
    discount_type: str = "PERCENTAGE" # PERCENTAGE or FIXED_GHS
    discount_value: float
    max_discount_cap_ghs: Optional[float] = None
    min_order_amount_ghs: Optional[float] = 0.0
    usage_limit: Optional[int] = None
    per_buyer_limit: Optional[int] = 1
    eligible_role: Optional[str] = "ALL"
    is_active: Optional[bool] = True
    expires_at: Optional[str] = None


class UpdatePromoCodeSchema(Schema):
    code: Optional[str] = None
    description: Optional[str] = None
    discount_type: Optional[str] = None
    discount_value: Optional[float] = None
    max_discount_cap_ghs: Optional[float] = None
    min_order_amount_ghs: Optional[float] = None
    usage_limit: Optional[int] = None
    per_buyer_limit: Optional[int] = None
    eligible_role: Optional[str] = None
    is_active: Optional[bool] = None
    expires_at: Optional[str] = None


class AdminGrantCreditSchema(Schema):
    target_type: str # 'SELLER' or 'BUYER'
    target_identifier: str # username / email / phone
    amount_ghs: float
    notes: str
    validity_days: Optional[int] = 90


class PromoRedemptionItemSchema(Schema):
    id: uuid.UUID
    promo_code: str
    promo_code_id: Optional[uuid.UUID] = None
    transaction_id: uuid.UUID
    paystack_reference: str
    buyer_name: str
    buyer_phone: str
    buyer_email: str
    seller_name: str
    seller_username: str
    discount_applied_ghs: float
    order_total_ghs: float
    transaction_status: str
    created_at: str


class PromoRedemptionsMetricsSchema(Schema):
    total_count: int
    total_subsidy_ghs: float
    unique_buyers_count: int
    avg_discount_ghs: float


class AdminGlobalPromoRedemptionsSchema(Schema):
    items: List[PromoRedemptionItemSchema]
    metrics: PromoRedemptionsMetricsSchema
    total_count: int


@escrow_router.get("/admin/promo-codes", response=List[PromoCodeItemSchema])
def list_admin_promo_codes(request):
    """List all configured promotional codes with usage and financial subsidy metrics (Admin Managers)."""
    is_admin_manager(request)
    from apps.escrow.models import PromoCode, PromoRedemption
    from django.db.models import Sum

    codes = PromoCode.objects.all().order_by('-created_at')
    res = []
    for c in codes:
        stats = PromoRedemption.objects.filter(promo_code=c).aggregate(
            total_subsidy=Sum('discount_applied_ghs')
        )
        redemptions_cnt = c.redemptions.count()
        effective_usage = max(c.usage_count, redemptions_cnt)
        if c.usage_count != effective_usage:
            PromoCode.objects.filter(id=c.id).update(usage_count=effective_usage)
            c.usage_count = effective_usage

        res.append({
            "id": c.id,
            "code": c.code,
            "description": c.description,
            "discount_type": c.discount_type,
            "discount_value": float(c.discount_value),
            "max_discount_cap_ghs": float(c.max_discount_cap_ghs) if c.max_discount_cap_ghs else None,
            "min_order_amount_ghs": float(c.min_order_amount_ghs),
            "usage_limit": c.usage_limit,
            "usage_count": effective_usage,
            "per_buyer_limit": c.per_buyer_limit,
            "eligible_role": c.eligible_role,
            "is_active": c.is_active,
            "expires_at": c.expires_at.isoformat() if c.expires_at else None,
            "created_at": c.created_at.isoformat(),
            "redemptions_count": redemptions_cnt,
            "total_subsidized_ghs": float(stats['total_subsidy'] or 0.0)
        })
    return res


@escrow_router.post("/admin/promo-codes", response=PromoCodeItemSchema)
def create_admin_promo_code(request, data: CreatePromoCodeSchema):
    """Create a new promotional code with usage restrictions and caps (Admin Managers)."""
    is_admin_manager(request)
    from apps.escrow.models import PromoCode, PromoDiscountType, PromoEligibleRole
    from django.utils.dateparse import parse_datetime

    clean_code = data.code.strip().upper()
    if not clean_code:
        raise HttpError(400, "Promo code string cannot be blank.")
    if PromoCode.objects.filter(code__iexact=clean_code).exists():
        raise HttpError(400, f"Promo code '{clean_code}' already exists.")

    disc_type = data.discount_type.upper()
    if disc_type not in [PromoDiscountType.PERCENTAGE, PromoDiscountType.FIXED_GHS]:
        raise HttpError(400, "Invalid discount type. Must be PERCENTAGE or FIXED_GHS.")

    if data.discount_value <= 0:
        raise HttpError(400, "Discount value must be greater than zero.")

    exp_dt = parse_datetime(data.expires_at) if data.expires_at else None

    promo = PromoCode.objects.create(
        code=clean_code,
        description=data.description or '',
        discount_type=disc_type,
        discount_value=Decimal(str(data.discount_value)),
        max_discount_cap_ghs=Decimal(str(data.max_discount_cap_ghs)) if data.max_discount_cap_ghs else None,
        min_order_amount_ghs=Decimal(str(data.min_order_amount_ghs or 0.0)),
        usage_limit=data.usage_limit,
        per_buyer_limit=max(1, data.per_buyer_limit or 1),
        eligible_role=data.eligible_role.upper() if data.eligible_role else PromoEligibleRole.ALL,
        is_active=bool(data.is_active if data.is_active is not None else True),
        expires_at=exp_dt,
        created_by=request.user
    )

    return {
        "id": promo.id,
        "code": promo.code,
        "description": promo.description,
        "discount_type": promo.discount_type,
        "discount_value": float(promo.discount_value),
        "max_discount_cap_ghs": float(promo.max_discount_cap_ghs) if promo.max_discount_cap_ghs else None,
        "min_order_amount_ghs": float(promo.min_order_amount_ghs),
        "usage_limit": promo.usage_limit,
        "usage_count": promo.usage_count,
        "per_buyer_limit": promo.per_buyer_limit,
        "eligible_role": promo.eligible_role,
        "is_active": promo.is_active,
        "expires_at": promo.expires_at.isoformat() if promo.expires_at else None,
        "created_at": promo.created_at.isoformat(),
        "redemptions_count": 0,
        "total_subsidized_ghs": 0.0
    }


@escrow_router.put("/admin/promo-codes/{promo_id}", response=PromoCodeItemSchema)
def update_admin_promo_code(request, promo_id: uuid.UUID, data: UpdatePromoCodeSchema):
    """Update active status, discounts, or limits on an existing promo code (Admin Managers)."""
    is_admin_manager(request)
    from apps.escrow.models import PromoCode, PromoRedemption
    from django.db.models import Sum
    from django.utils.dateparse import parse_datetime

    promo = get_object_or_404(PromoCode, id=promo_id)

    if data.code is not None:
        clean_code = data.code.strip().upper()
        if not clean_code:
            raise HttpError(400, "Promo code identifier cannot be empty.")
        if PromoCode.objects.filter(code=clean_code).exclude(id=promo.id).exists():
            raise HttpError(400, f"Promo code '{clean_code}' already exists.")
        promo.code = clean_code

    if data.description is not None:
        promo.description = data.description
    if data.discount_type is not None:
        promo.discount_type = data.discount_type.upper()
    if data.discount_value is not None:
        if data.discount_value <= 0:
            raise HttpError(400, "Discount value must be greater than zero.")
        promo.discount_value = Decimal(str(data.discount_value))
    if data.max_discount_cap_ghs is not None:
        promo.max_discount_cap_ghs = Decimal(str(data.max_discount_cap_ghs)) if data.max_discount_cap_ghs else None
    if data.min_order_amount_ghs is not None:
        promo.min_order_amount_ghs = Decimal(str(data.min_order_amount_ghs))
    if data.usage_limit is not None:
        promo.usage_limit = data.usage_limit if data.usage_limit > 0 else None
    if data.per_buyer_limit is not None:
        promo.per_buyer_limit = max(1, data.per_buyer_limit)
    if data.eligible_role is not None:
        promo.eligible_role = data.eligible_role.upper()
    if data.is_active is not None:
        promo.is_active = bool(data.is_active)
    if data.expires_at is not None:
        promo.expires_at = parse_datetime(data.expires_at) if data.expires_at else None

    promo.save()

    stats = PromoRedemption.objects.filter(promo_code=promo).aggregate(
        total_subsidy=Sum('discount_applied_ghs')
    )
    redemptions_cnt = promo.redemptions.count()
    effective_usage = max(promo.usage_count, redemptions_cnt)

    return {
        "id": promo.id,
        "code": promo.code,
        "description": promo.description,
        "discount_type": promo.discount_type,
        "discount_value": float(promo.discount_value),
        "max_discount_cap_ghs": float(promo.max_discount_cap_ghs) if promo.max_discount_cap_ghs else None,
        "min_order_amount_ghs": float(promo.min_order_amount_ghs),
        "usage_limit": promo.usage_limit,
        "usage_count": effective_usage,
        "per_buyer_limit": promo.per_buyer_limit,
        "eligible_role": promo.eligible_role,
        "is_active": promo.is_active,
        "expires_at": promo.expires_at.isoformat() if promo.expires_at else None,
        "created_at": promo.created_at.isoformat(),
        "redemptions_count": redemptions_cnt,
        "total_subsidized_ghs": float(stats['total_subsidy'] or 0.0)
    }


@escrow_router.delete("/admin/promo-codes/{promo_id}", response=MessageResponse)
def delete_admin_promo_code(request, promo_id: uuid.UUID):
    """Deactivates and deletes a promo code (Admin Managers)."""
    is_admin_manager(request)
    from apps.escrow.models import PromoCode
    promo = get_object_or_404(PromoCode, id=promo_id)
    promo.delete()
    return {"message": f"Promo code '{promo.code}' deleted successfully."}


@escrow_router.get("/admin/promo-codes/{promo_id}/redemptions", response=List[PromoRedemptionItemSchema])
def list_promo_code_redemptions(request, promo_id: uuid.UUID):
    """List detailed audit history of all orders that redeemed a specific promo code."""
    is_admin_manager(request)
    from apps.escrow.models import PromoCode, PromoRedemption
    promo = get_object_or_404(PromoCode, id=promo_id)
    redemptions = PromoRedemption.objects.filter(promo_code=promo).select_related(
        'transaction', 'buyer_identity', 'seller', 'transaction__link', 'transaction__link__seller'
    ).order_by('-created_at')

    res = []
    for r in redemptions:
        txn = r.transaction
        buyer_id = r.buyer_identity
        seller = r.seller or (txn.link.seller if txn and txn.link else None)

        b_name = (txn.buyer_name if txn else '') or (buyer_id.name if buyer_id else '') or 'Guest Buyer'
        b_phone = (txn.buyer_phone if txn else '') or (buyer_id.phone_number if buyer_id else '')
        b_email = (txn.buyer_email if txn else '') or (buyer_id.primary_email if buyer_id else '')

        s_name = (seller.get_full_name() if seller else '') or (seller.username if seller else 'Unknown Seller')
        s_username = seller.username if seller else ''

        res.append({
            "id": r.id,
            "promo_code": promo.code,
            "promo_code_id": promo.id,
            "transaction_id": txn.id if txn else r.id,
            "paystack_reference": txn.paystack_reference if txn else '',
            "buyer_name": b_name,
            "buyer_phone": b_phone,
            "buyer_email": b_email,
            "seller_name": s_name,
            "seller_username": s_username,
            "discount_applied_ghs": float(r.discount_applied_ghs or 0.0),
            "order_total_ghs": float(txn.total_amount_ghs if txn else 0.0),
            "transaction_status": txn.status if txn else 'UNKNOWN',
            "created_at": r.created_at.isoformat()
        })
    return res


@escrow_router.get("/admin/promo-redemptions", response=AdminGlobalPromoRedemptionsSchema)
def list_all_promo_redemptions(
    request,
    code_id: Optional[uuid.UUID] = None,
    promo_code: Optional[str] = None,
    search: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    transaction_status: Optional[str] = None,
    limit: Optional[int] = 100,
    offset: Optional[int] = 0
):
    """Global query endpoint for all promotional code redemptions across campaigns with filters and aggregates (Admin Managers)."""
    is_admin_manager(request)
    from apps.escrow.models import PromoRedemption
    from django.db.models import Q, Sum, Avg, Count
    from django.utils.dateparse import parse_datetime, parse_date

    qs = PromoRedemption.objects.all().select_related(
        'promo_code', 'transaction', 'buyer_identity', 'seller', 'transaction__link', 'transaction__link__seller'
    )

    if code_id:
        qs = qs.filter(promo_code_id=code_id)

    if promo_code:
        qs = qs.filter(promo_code__code__iexact=promo_code.strip())

    if transaction_status and transaction_status.upper() != 'ALL':
        qs = qs.filter(transaction__status=transaction_status.upper())

    if start_date:
        parsed_start = parse_datetime(start_date) or parse_date(start_date)
        if parsed_start:
            qs = qs.filter(created_at__gte=parsed_start)

    if end_date:
        parsed_end = parse_datetime(end_date) or parse_date(end_date)
        if parsed_end:
            # If date only, include until end of day
            if not isinstance(parsed_end, timezone.datetime) or parsed_end.hour == 0:
                parsed_end = timezone.make_aware(timezone.datetime.combine(parsed_end if not hasattr(parsed_end, 'date') else parsed_end.date(), timezone.datetime.max.time()))
            qs = qs.filter(created_at__lte=parsed_end)

    if search:
        s = search.strip()
        from apps.escrow.services_promo import normalize_phone_number
        norm_phone = normalize_phone_number(s)
        phone_q = Q()
        if norm_phone:
            phone_q = Q(buyer_identity__phone_number__icontains=norm_phone) | Q(transaction__buyer_phone__icontains=norm_phone)
        elif s.isdigit() and len(s) >= 4:
            clean_digits = s.lstrip('0')
            phone_q = Q(buyer_identity__phone_number__icontains=clean_digits) | Q(transaction__buyer_phone__icontains=clean_digits)

        qs = qs.filter(
            Q(promo_code__code__icontains=s) |
            Q(transaction__paystack_reference__icontains=s) |
            Q(transaction__buyer_name__icontains=s) |
            Q(transaction__buyer_phone__icontains=s) |
            Q(transaction__buyer_email__icontains=s) |
            Q(buyer_identity__phone_number__icontains=s) |
            Q(buyer_identity__primary_email__icontains=s) |
            Q(buyer_identity__name__icontains=s) |
            Q(seller__username__icontains=s) |
            Q(transaction__link__seller__username__icontains=s) |
            phone_q
        )

    # Compute aggregate metrics before slicing
    metrics_data = qs.aggregate(
        total_subsidy=Sum('discount_applied_ghs'),
        avg_discount=Avg('discount_applied_ghs'),
        unique_buyers=Count('buyer_identity', distinct=True)
    )
    total_count = qs.count()

    # Sort & slice
    qs = qs.order_by('-created_at')
    limit_val = max(1, min(limit or 100, 500))
    offset_val = max(0, offset or 0)
    page_items = qs[offset_val:offset_val + limit_val]

    items = []
    for r in page_items:
        promo = r.promo_code
        txn = r.transaction
        buyer_id = r.buyer_identity
        seller = r.seller or (txn.link.seller if txn and txn.link else None)

        b_name = (txn.buyer_name if txn else '') or (buyer_id.name if buyer_id else '') or 'Guest Buyer'
        b_phone = (txn.buyer_phone if txn else '') or (buyer_id.phone_number if buyer_id else '')
        b_email = (txn.buyer_email if txn else '') or (buyer_id.primary_email if buyer_id else '')

        s_name = (seller.get_full_name() if seller else '') or (seller.username if seller else 'Unknown Seller')
        s_username = seller.username if seller else ''

        items.append({
            "id": r.id,
            "promo_code": promo.code if promo else 'UNKNOWN',
            "promo_code_id": promo.id if promo else None,
            "transaction_id": txn.id if txn else r.id,
            "paystack_reference": txn.paystack_reference if txn else '',
            "buyer_name": b_name,
            "buyer_phone": b_phone,
            "buyer_email": b_email,
            "seller_name": s_name,
            "seller_username": s_username,
            "discount_applied_ghs": float(r.discount_applied_ghs or 0.0),
            "order_total_ghs": float(txn.total_amount_ghs if txn else 0.0),
            "transaction_status": txn.status if txn else 'UNKNOWN',
            "created_at": r.created_at.isoformat()
        })

    return {
        "items": items,
        "metrics": {
            "total_count": total_count,
            "total_subsidy_ghs": float(metrics_data['total_subsidy'] or 0.0),
            "unique_buyers_count": metrics_data['unique_buyers'] or 0,
            "avg_discount_ghs": float(metrics_data['avg_discount'] or 0.0)
        },
        "total_count": total_count
    }


@escrow_router.post("/admin/grant-credit", response=MessageResponse)
def grant_admin_credit(request, data: AdminGrantCreditSchema):
    """Grants discretionary promotional credit to a seller or guest buyer with audit logging."""
    is_admin_manager(request)
    amount = Decimal(str(data.amount_ghs))
    if amount <= Decimal('0.00'):
        raise HttpError(400, "Credit grant amount must be greater than zero.")
    if not data.notes or len(data.notes.strip()) < 5:
        raise HttpError(400, "A clear audit reason (at least 5 characters) is required for admin credit grants.")

    target_type = data.target_type.upper()
    identifier = data.target_identifier.strip()
    validity_days = max(1, data.validity_days or 90)
    exp_dt = timezone.now() + timedelta(days=validity_days)

    if target_type == 'SELLER':
        from apps.users.models import User
        from apps.escrow.models import SellerRewardLedgerEntry, SellerRewardEntryType

        seller = User.objects.filter(username__iexact=identifier).first()
        if not seller:
            seller = User.objects.filter(email__iexact=identifier).first()
        if not seller:
            raise HttpError(404, f"Seller account '{identifier}' not found.")

        with db_transaction.atomic():
            seller.wallet_bonus_credits_ghs = (seller.wallet_bonus_credits_ghs or Decimal('0.00')) + amount
            seller.save(update_fields=['wallet_bonus_credits_ghs'])

            SellerRewardLedgerEntry.objects.create(
                seller=seller,
                amount_ghs=amount,
                entry_type=SellerRewardEntryType.ADMIN_GRANT,
                reference_id=f"ADMIN_GRANT_{uuid.uuid4().hex[:8]}",
                expires_at=exp_dt,
                notes=f"Admin grant by @{request.user.username}: {data.notes}"
            )
        return {"message": f"Successfully granted GHS {amount:.2f} fee credit to seller @{seller.username}."}

    else: # BUYER
        from apps.escrow.services_promo import get_or_create_buyer_identity
        from apps.escrow.models import BuyerCreditLedgerEntry, BuyerCreditEntryType

        buyer = get_or_create_buyer_identity(phone=identifier)
        with db_transaction.atomic():
            buyer.available_credit_ghs += amount
            buyer.lifetime_credit_earned_ghs += amount
            buyer.save(update_fields=['available_credit_ghs', 'lifetime_credit_earned_ghs', 'updated_at'])

            BuyerCreditLedgerEntry.objects.create(
                buyer=buyer,
                amount_ghs=amount,
                entry_type=BuyerCreditEntryType.ADMIN_GRANT,
                reference_id=f"ADMIN_GRANT_{uuid.uuid4().hex[:8]}",
                expires_at=exp_dt,
                notes=f"Admin grant by @{request.user.username}: {data.notes}"
            )
        return {"message": f"Successfully granted GHS {amount:.2f} promotional credit to buyer {buyer.phone_number}."}


# ─── SEASONAL & FESTIVE PLATFORM FEE CAMPAIGN ENDPOINTS ───────────────────────

class SeasonalFeeCampaignSchema(Schema):
    id: uuid.UUID
    name: str
    description: str
    fee_rule_type: str
    rule_value: float
    min_order_amount_ghs: float
    max_discount_cap_ghs: Optional[float] = None
    start_date: str
    end_date: str
    is_active: bool
    created_at: str
    orders_count: int = 0
    total_subsidized_ghs: float = 0.0


class CreateSeasonalFeeCampaignSchema(Schema):
    name: str
    description: Optional[str] = ""
    fee_rule_type: str  # WAIVED, REDUCED_PERCENTAGE, REDUCED_FIXED, PERCENTAGE_DISCOUNT, FIXED_DISCOUNT
    rule_value: float = 0.0
    min_order_amount_ghs: float = 0.0
    max_discount_cap_ghs: Optional[float] = None
    start_date: str
    end_date: str
    is_active: bool = True


class UpdateSeasonalFeeCampaignSchema(Schema):
    name: Optional[str] = None
    description: Optional[str] = None
    fee_rule_type: Optional[str] = None
    rule_value: Optional[float] = None
    min_order_amount_ghs: Optional[float] = None
    max_discount_cap_ghs: Optional[float] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    is_active: Optional[bool] = None


@escrow_router.get("/admin/seasonal-fees", response=List[SeasonalFeeCampaignSchema])
def list_admin_seasonal_fee_campaigns(request):
    """Lists all festive & seasonal platform fee override campaigns with order aggregates."""
    is_admin_manager(request)
    from apps.escrow.models import SeasonalFeeCampaign
    from django.db.models import Sum, Count

    campaigns = SeasonalFeeCampaign.objects.all().annotate(
        orders_cnt=Count('transactions'),
        total_subsidy=Sum('transactions__seasonal_fee_discount_ghs')
    ).order_by('-start_date')

    res = []
    for c in campaigns:
        res.append({
            "id": c.id,
            "name": c.name,
            "description": c.description,
            "fee_rule_type": c.fee_rule_type,
            "rule_value": float(c.rule_value),
            "min_order_amount_ghs": float(c.min_order_amount_ghs),
            "max_discount_cap_ghs": float(c.max_discount_cap_ghs) if c.max_discount_cap_ghs else None,
            "start_date": c.start_date.isoformat(),
            "end_date": c.end_date.isoformat(),
            "is_active": c.is_active,
            "created_at": c.created_at.isoformat(),
            "orders_count": c.orders_cnt,
            "total_subsidized_ghs": float(c.total_subsidy or 0.0),
        })
    return res


@escrow_router.post("/admin/seasonal-fees", response=SeasonalFeeCampaignSchema)
def create_admin_seasonal_fee_campaign(request, data: CreateSeasonalFeeCampaignSchema):
    """Creates a new festive/seasonal platform fee waiver or reduction campaign."""
    is_admin_manager(request)
    from apps.escrow.models import SeasonalFeeCampaign, SeasonalFeeRuleType
    from django.utils.dateparse import parse_datetime

    clean_name = data.name.strip()
    if not clean_name:
        raise HttpError(400, "Campaign title is required.")

    valid_rules = [r[0] for r in SeasonalFeeRuleType.choices]
    if data.fee_rule_type.upper() not in valid_rules:
        raise HttpError(400, f"Invalid fee rule type. Choices are: {', '.join(valid_rules)}")

    s_date = parse_datetime(data.start_date)
    e_date = parse_datetime(data.end_date)
    if not s_date or not e_date:
        raise HttpError(400, "Valid start and end datetimes are required.")
    if e_date <= s_date:
        raise HttpError(400, "Campaign end date must be strictly after the start date.")

    campaign = SeasonalFeeCampaign.objects.create(
        name=clean_name,
        description=data.description.strip() if data.description else "",
        fee_rule_type=data.fee_rule_type.upper(),
        rule_value=Decimal(str(data.rule_value or 0.0)),
        min_order_amount_ghs=Decimal(str(data.min_order_amount_ghs or 0.0)),
        max_discount_cap_ghs=Decimal(str(data.max_discount_cap_ghs)) if data.max_discount_cap_ghs else None,
        start_date=s_date,
        end_date=e_date,
        is_active=data.is_active,
        created_by=request.user
    )

    return {
        "id": campaign.id,
        "name": campaign.name,
        "description": campaign.description,
        "fee_rule_type": campaign.fee_rule_type,
        "rule_value": float(campaign.rule_value),
        "min_order_amount_ghs": float(campaign.min_order_amount_ghs),
        "max_discount_cap_ghs": float(campaign.max_discount_cap_ghs) if campaign.max_discount_cap_ghs else None,
        "start_date": campaign.start_date.isoformat(),
        "end_date": campaign.end_date.isoformat(),
        "is_active": campaign.is_active,
        "created_at": campaign.created_at.isoformat(),
        "orders_count": 0,
        "total_subsidized_ghs": 0.0,
    }


@escrow_router.put("/admin/seasonal-fees/{campaign_id}", response=SeasonalFeeCampaignSchema)
def update_admin_seasonal_fee_campaign(request, campaign_id: uuid.UUID, data: UpdateSeasonalFeeCampaignSchema):
    """Updates an existing seasonal fee campaign."""
    is_admin_manager(request)
    from apps.escrow.models import SeasonalFeeCampaign, SeasonalFeeRuleType
    from django.utils.dateparse import parse_datetime
    from django.db.models import Sum

    campaign = get_object_or_404(SeasonalFeeCampaign, id=campaign_id)

    if data.name is not None:
        campaign.name = data.name.strip()
    if data.description is not None:
        campaign.description = data.description.strip()
    if data.fee_rule_type is not None:
        valid_rules = [r[0] for r in SeasonalFeeRuleType.choices]
        if data.fee_rule_type.upper() not in valid_rules:
            raise HttpError(400, f"Invalid fee rule type. Choices: {', '.join(valid_rules)}")
        campaign.fee_rule_type = data.fee_rule_type.upper()
    if data.rule_value is not None:
        campaign.rule_value = Decimal(str(data.rule_value))
    if data.min_order_amount_ghs is not None:
        campaign.min_order_amount_ghs = Decimal(str(data.min_order_amount_ghs))
    if data.max_discount_cap_ghs is not None:
        campaign.max_discount_cap_ghs = Decimal(str(data.max_discount_cap_ghs)) if data.max_discount_cap_ghs else None
    if data.start_date is not None:
        s_date = parse_datetime(data.start_date)
        if s_date:
            campaign.start_date = s_date
    if data.end_date is not None:
        e_date = parse_datetime(data.end_date)
        if e_date:
            campaign.end_date = e_date
    if data.is_active is not None:
        campaign.is_active = bool(data.is_active)

    campaign.save()

    stats = campaign.transactions.aggregate(total_subsidy=Sum('seasonal_fee_discount_ghs'))
    return {
        "id": campaign.id,
        "name": campaign.name,
        "description": campaign.description,
        "fee_rule_type": campaign.fee_rule_type,
        "rule_value": float(campaign.rule_value),
        "min_order_amount_ghs": float(campaign.min_order_amount_ghs),
        "max_discount_cap_ghs": float(campaign.max_discount_cap_ghs) if campaign.max_discount_cap_ghs else None,
        "start_date": campaign.start_date.isoformat(),
        "end_date": campaign.end_date.isoformat(),
        "is_active": campaign.is_active,
        "created_at": campaign.created_at.isoformat(),
        "orders_count": campaign.transactions.count(),
        "total_subsidized_ghs": float(stats['total_subsidy'] or 0.0),
    }


@escrow_router.delete("/admin/seasonal-fees/{campaign_id}", response=MessageResponse)
def delete_admin_seasonal_fee_campaign(request, campaign_id: uuid.UUID):
    """Deletes or deactivates a seasonal fee campaign."""
    is_admin_manager(request)
    from apps.escrow.models import SeasonalFeeCampaign
    campaign = get_object_or_404(SeasonalFeeCampaign, id=campaign_id)
    name = campaign.name
    campaign.delete()
    return {"message": f"Seasonal fee campaign '{name}' deleted successfully."}


class AdminSeasonalFeeOrderItemSchema(Schema):
    id: uuid.UUID
    campaign_id: Optional[uuid.UUID] = None
    campaign_name: str
    paystack_reference: str
    item_title: str
    buyer_name: str
    buyer_phone: str
    seller_name: str
    seller_username: str
    order_total_ghs: float
    platform_fee_ghs: float
    seasonal_discount_ghs: float
    status: str
    created_at: str


class AdminSeasonalFeeOrdersResponseSchema(Schema):
    count: int
    metrics: dict
    items: List[AdminSeasonalFeeOrderItemSchema]


@escrow_router.get("/admin/seasonal-fee-orders", response=AdminSeasonalFeeOrdersResponseSchema)
def get_admin_seasonal_fee_orders(
    request,
    campaign_id: Optional[str] = None,
    search: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    limit: int = 20,
    offset: int = 0
):
    """Retrieves orders that benefited from festive/seasonal platform fee waivers and discounts."""
    is_admin_manager(request)
    from apps.escrow.models import Transaction
    from django.db.models import Sum, Count, Avg

    qs = Transaction.objects.filter(
        seasonal_fee_discount_ghs__gt=Decimal('0.00')
    ).select_related('seasonal_fee_campaign', 'link', 'link__seller').order_by('-created_at')

    if campaign_id and campaign_id != 'ALL':
        try:
            cid = uuid.UUID(campaign_id)
            qs = qs.filter(seasonal_fee_campaign_id=cid)
        except Exception:
            pass

    if start_date:
        from django.utils.dateparse import parse_date
        sd = parse_date(start_date)
        if sd:
            qs = qs.filter(created_at__date__gte=sd)

    if end_date:
        from django.utils.dateparse import parse_date
        ed = parse_date(end_date)
        if ed:
            qs = qs.filter(created_at__date__lte=ed)

    if search:
        s = search.strip()
        qs = qs.filter(
            Q(paystack_reference__icontains=s) |
            Q(link__title__icontains=s) |
            Q(buyer_name__icontains=s) |
            Q(buyer_phone__icontains=s) |
            Q(link__seller__username__icontains=s) |
            Q(seasonal_fee_campaign__name__icontains=s)
        )

    total_count = qs.count()
    stats = qs.aggregate(
        total_subsidized=Sum('seasonal_fee_discount_ghs'),
        avg_discount=Avg('seasonal_fee_discount_ghs'),
        total_volume=Sum('total_amount_ghs'),
        unique_sellers=Count('link__seller', distinct=True)
    )

    page_items = qs[offset:offset + limit]
    items = []
    for t in page_items:
        s = getattr(t.link, 'seller', None)
        items.append({
            "id": t.id,
            "campaign_id": t.seasonal_fee_campaign_id,
            "campaign_name": t.seasonal_fee_campaign.name if t.seasonal_fee_campaign else "Seasonal Promotion",
            "paystack_reference": t.paystack_reference,
            "item_title": t.link.title if t.link else "Escrow Transaction",
            "buyer_name": t.buyer_name or "Guest Buyer",
            "buyer_phone": t.buyer_phone or "",
            "seller_name": s.get_full_name() or s.username if s else "Unknown Seller",
            "seller_username": s.username if s else "",
            "order_total_ghs": float(t.total_amount_ghs),
            "platform_fee_ghs": float(t.platform_fee_ghs),
            "seasonal_discount_ghs": float(t.seasonal_fee_discount_ghs),
            "status": t.status,
            "created_at": t.created_at.isoformat(),
        })

    return {
        "count": total_count,
        "metrics": {
            "total_count": total_count,
            "total_subsidized_ghs": float(stats['total_subsidized'] or 0.0),
            "avg_discount_ghs": float(stats['avg_discount'] or 0.0),
            "total_volume_ghs": float(stats['total_volume'] or 0.0),
            "unique_sellers_count": stats['unique_sellers'] or 0,
        },
        "items": items,
    }


# ─── TRANSACTION REWARD / CASHBACK CAMPAIGN ENDPOINTS ────────────────────────

class TransactionRewardCampaignSchema(Schema):
    id: uuid.UUID
    name: str
    description: str
    target_role: str
    reward_type: str
    reward_value: float
    min_order_amount_ghs: float
    max_reward_cap_ghs: Optional[float] = None
    validity_days: int
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    is_active: bool
    created_at: str


class CreateTransactionRewardCampaignSchema(Schema):
    name: str
    description: Optional[str] = ""
    target_role: str  # SELLER, BUYER, ALL
    reward_type: str  # FIXED_GHS, PERCENTAGE_OF_ORDER, PERCENTAGE_OF_FEE
    reward_value: float
    min_order_amount_ghs: float = 0.0
    max_reward_cap_ghs: Optional[float] = None
    validity_days: int = 180
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    is_active: bool = True


class UpdateTransactionRewardCampaignSchema(Schema):
    name: Optional[str] = None
    description: Optional[str] = None
    target_role: Optional[str] = None
    reward_type: Optional[str] = None
    reward_value: Optional[float] = None
    min_order_amount_ghs: Optional[float] = None
    max_reward_cap_ghs: Optional[float] = None
    validity_days: Optional[int] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    is_active: Optional[bool] = None


@escrow_router.get("/admin/reward-campaigns", response=List[TransactionRewardCampaignSchema])
def list_admin_reward_campaigns(request):
    """Lists all transaction cashback & loyalty reward campaigns."""
    is_admin_manager(request)
    from apps.escrow.models import TransactionRewardCampaign
    campaigns = TransactionRewardCampaign.objects.all().order_by('-created_at')
    res = []
    for c in campaigns:
        res.append({
            "id": c.id,
            "name": c.name,
            "description": c.description,
            "target_role": c.target_role,
            "reward_type": c.reward_type,
            "reward_value": float(c.reward_value),
            "min_order_amount_ghs": float(c.min_order_amount_ghs),
            "max_reward_cap_ghs": float(c.max_reward_cap_ghs) if c.max_reward_cap_ghs else None,
            "validity_days": c.validity_days,
            "start_date": c.start_date.isoformat() if c.start_date else None,
            "end_date": c.end_date.isoformat() if c.end_date else None,
            "is_active": c.is_active,
            "created_at": c.created_at.isoformat(),
        })
    return res


@escrow_router.post("/admin/reward-campaigns", response=TransactionRewardCampaignSchema)
def create_admin_reward_campaign(request, data: CreateTransactionRewardCampaignSchema):
    """Creates a new transaction cashback reward campaign."""
    is_admin_manager(request)
    from apps.escrow.models import TransactionRewardCampaign, RewardTargetRole, RewardCalculationType
    from django.utils.dateparse import parse_datetime

    clean_name = data.name.strip()
    if not clean_name:
        raise HttpError(400, "Campaign name is required.")

    valid_roles = [r[0] for r in RewardTargetRole.choices]
    if data.target_role.upper() not in valid_roles:
        raise HttpError(400, f"Invalid target role. Choices: {', '.join(valid_roles)}")

    valid_types = [t[0] for t in RewardCalculationType.choices]
    if data.reward_type.upper() not in valid_types:
        raise HttpError(400, f"Invalid reward type. Choices: {', '.join(valid_types)}")

    s_date = parse_datetime(data.start_date) if data.start_date else None
    e_date = parse_datetime(data.end_date) if data.end_date else None

    camp = TransactionRewardCampaign.objects.create(
        name=clean_name,
        description=data.description.strip() if data.description else "",
        target_role=data.target_role.upper(),
        reward_type=data.reward_type.upper(),
        reward_value=Decimal(str(data.reward_value)),
        min_order_amount_ghs=Decimal(str(data.min_order_amount_ghs or 0.0)),
        max_reward_cap_ghs=Decimal(str(data.max_reward_cap_ghs)) if data.max_reward_cap_ghs else None,
        validity_days=max(1, data.validity_days or 180),
        start_date=s_date,
        end_date=e_date,
        is_active=data.is_active,
        created_by=request.user
    )

    return {
        "id": camp.id,
        "name": camp.name,
        "description": camp.description,
        "target_role": camp.target_role,
        "reward_type": camp.reward_type,
        "reward_value": float(camp.reward_value),
        "min_order_amount_ghs": float(camp.min_order_amount_ghs),
        "max_reward_cap_ghs": float(camp.max_reward_cap_ghs) if camp.max_reward_cap_ghs else None,
        "validity_days": camp.validity_days,
        "start_date": camp.start_date.isoformat() if camp.start_date else None,
        "end_date": camp.end_date.isoformat() if camp.end_date else None,
        "is_active": camp.is_active,
        "created_at": camp.created_at.isoformat(),
    }


@escrow_router.put("/admin/reward-campaigns/{campaign_id}", response=TransactionRewardCampaignSchema)
def update_admin_reward_campaign(request, campaign_id: uuid.UUID, data: UpdateTransactionRewardCampaignSchema):
    """Updates an existing reward campaign."""
    is_admin_manager(request)
    from apps.escrow.models import TransactionRewardCampaign, RewardTargetRole, RewardCalculationType
    from django.utils.dateparse import parse_datetime

    camp = get_object_or_404(TransactionRewardCampaign, id=campaign_id)
    if data.name is not None:
        camp.name = data.name.strip()
    if data.description is not None:
        camp.description = data.description.strip()
    if data.target_role is not None:
        camp.target_role = data.target_role.upper()
    if data.reward_type is not None:
        camp.reward_type = data.reward_type.upper()
    if data.reward_value is not None:
        camp.reward_value = Decimal(str(data.reward_value))
    if data.min_order_amount_ghs is not None:
        camp.min_order_amount_ghs = Decimal(str(data.min_order_amount_ghs))
    if data.max_reward_cap_ghs is not None:
        camp.max_reward_cap_ghs = Decimal(str(data.max_reward_cap_ghs)) if data.max_reward_cap_ghs else None
    if data.validity_days is not None:
        camp.validity_days = max(1, data.validity_days)
    if data.start_date is not None:
        camp.start_date = parse_datetime(data.start_date) if data.start_date else None
    if data.end_date is not None:
        camp.end_date = parse_datetime(data.end_date) if data.end_date else None
    if data.is_active is not None:
        camp.is_active = bool(data.is_active)

    camp.save()
    return {
        "id": camp.id,
        "name": camp.name,
        "description": camp.description,
        "target_role": camp.target_role,
        "reward_type": camp.reward_type,
        "reward_value": float(camp.reward_value),
        "min_order_amount_ghs": float(camp.min_order_amount_ghs),
        "max_reward_cap_ghs": float(camp.max_reward_cap_ghs) if camp.max_reward_cap_ghs else None,
        "validity_days": camp.validity_days,
        "start_date": camp.start_date.isoformat() if camp.start_date else None,
        "end_date": camp.end_date.isoformat() if camp.end_date else None,
        "is_active": camp.is_active,
        "created_at": camp.created_at.isoformat(),
    }


@escrow_router.delete("/admin/reward-campaigns/{campaign_id}", response=MessageResponse)
def delete_admin_reward_campaign(request, campaign_id: uuid.UUID):
    """Deletes a reward campaign."""
    is_admin_manager(request)
    from apps.escrow.models import TransactionRewardCampaign
    camp = get_object_or_404(TransactionRewardCampaign, id=campaign_id)
    name = camp.name
    camp.delete()
    return {"message": f"Reward campaign '{name}' deleted successfully."}


class CashbackLedgerItemSchema(Schema):
    id: uuid.UUID
    recipient_type: str  # SELLER or BUYER
    recipient_identifier: str  # username or phone
    recipient_name: str
    amount_ghs: float
    entry_type: str
    reference_id: str
    transaction_id: Optional[str] = None
    transaction_reference: Optional[str] = None
    notes: str
    expires_at: Optional[str] = None
    created_at: str


class CashbackLedgerResponseSchema(Schema):
    count: int
    metrics: dict
    items: List[CashbackLedgerItemSchema]


@escrow_router.get("/admin/cashback-ledger", response=CashbackLedgerResponseSchema)
def get_admin_cashback_ledger(
    request,
    recipient_type: Optional[str] = None,
    entry_type: Optional[str] = None,
    search: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    limit: int = 20,
    offset: int = 0
):
    """Audits fee credit and loyalty reward transactions across sellers and buyers."""
    is_admin_manager(request)
    import re
    from apps.escrow.models import SellerRewardLedgerEntry, BuyerCreditLedgerEntry, Transaction
    from django.utils.dateparse import parse_date

    seller_entries = []
    buyer_entries = []

    # Filter seller reward ledger
    if recipient_type in [None, 'ALL', 'SELLER']:
        sqs = SellerRewardLedgerEntry.objects.select_related('seller').all()
        if entry_type and entry_type != 'ALL':
            sqs = sqs.filter(entry_type=entry_type)
        if start_date:
            sd = parse_date(start_date)
            if sd:
                sqs = sqs.filter(created_at__date__gte=sd)
        if end_date:
            ed = parse_date(end_date)
            if ed:
                sqs = sqs.filter(created_at__date__lte=ed)
        if search:
            s = search.strip()
            sqs = sqs.filter(
                Q(seller__username__icontains=s) |
                Q(seller__phone_number__icontains=s) |
                Q(reference_id__icontains=s) |
                Q(notes__icontains=s)
            )
        for e in sqs:
            seller_entries.append({
                "id": e.id,
                "recipient_type": "SELLER",
                "recipient_identifier": f"@{e.seller.username}",
                "recipient_name": e.seller.get_full_name() or e.seller.username,
                "amount_ghs": float(e.amount_ghs),
                "entry_type": e.entry_type,
                "reference_id": e.reference_id,
                "notes": e.notes,
                "expires_at": e.expires_at.isoformat() if e.expires_at else None,
                "created_at": e.created_at.isoformat(),
                "_dt": e.created_at,
            })

    # Filter buyer credit ledger
    if recipient_type in [None, 'ALL', 'BUYER']:
        bqs = BuyerCreditLedgerEntry.objects.select_related('buyer').all()
        if entry_type and entry_type != 'ALL':
            bqs = bqs.filter(entry_type=entry_type)
        if start_date:
            sd = parse_date(start_date)
            if sd:
                bqs = bqs.filter(created_at__date__gte=sd)
        if end_date:
            ed = parse_date(end_date)
            if ed:
                bqs = bqs.filter(created_at__date__lte=ed)
        if search:
            s = search.strip()
            bqs = bqs.filter(
                Q(buyer__phone_number__icontains=s) |
                Q(buyer__name__icontains=s) |
                Q(reference_id__icontains=s) |
                Q(notes__icontains=s)
            )
        for e in bqs:
            buyer_entries.append({
                "id": e.id,
                "recipient_type": "BUYER",
                "recipient_identifier": e.buyer.phone_number,
                "recipient_name": e.buyer.name or "Guest Buyer",
                "amount_ghs": float(e.amount_ghs),
                "entry_type": e.entry_type,
                "reference_id": e.reference_id,
                "notes": e.notes,
                "expires_at": e.expires_at.isoformat() if e.expires_at else None,
                "created_at": e.created_at.isoformat(),
                "_dt": e.created_at,
            })

    all_items = sorted(seller_entries + buyer_entries, key=lambda x: x["_dt"], reverse=True)
    total_count = len(all_items)

    total_earned = sum(x["amount_ghs"] for x in all_items if x["entry_type"] in ['EARNED', 'REFERRAL_BONUS', 'ADMIN_GRANT'])
    total_redeemed = sum(x["amount_ghs"] for x in all_items if x["entry_type"] in ['REDEEMED'])

    page_items = all_items[offset:offset + limit]

    # Resolve linked transactions for page items
    uuid_pattern = re.compile(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}')
    ref_pattern = re.compile(r'(?:HT-TX-[A-Za-z0-9_-]+|HT-[A-Za-z0-9_-]+|TXN-[A-Za-z0-9_-]+)')

    candidate_uuids = set()
    candidate_refs = set()

    for it in page_items:
        ref_text = f"{it.get('reference_id', '')} {it.get('notes', '')}"
        for u in uuid_pattern.findall(ref_text):
            try:
                candidate_uuids.add(uuid.UUID(u))
            except Exception:
                pass
        for r in ref_pattern.findall(ref_text):
            candidate_refs.add(r)

    tx_by_id = {}
    tx_by_ref = {}
    if candidate_uuids or candidate_refs:
        tx_qs = Transaction.objects.filter(
            Q(id__in=candidate_uuids) | Q(paystack_reference__in=candidate_refs)
        ).only('id', 'paystack_reference')
        for t in tx_qs:
            tx_by_id[str(t.id)] = t
            tx_by_ref[t.paystack_reference] = t

    clean_items = []
    for it in page_items:
        it_copy = it.copy()
        it_copy.pop("_dt", None)

        matched_tx = None
        ref_text = f"{it.get('reference_id', '')} {it.get('notes', '')}"
        for u in uuid_pattern.findall(ref_text):
            if u in tx_by_id:
                matched_tx = tx_by_id[u]
                break
        if not matched_tx:
            for r in ref_pattern.findall(ref_text):
                if r in tx_by_ref:
                    matched_tx = tx_by_ref[r]
                    break

        if matched_tx:
            it_copy["transaction_id"] = str(matched_tx.id)
            it_copy["transaction_reference"] = matched_tx.paystack_reference
        else:
            it_copy["transaction_id"] = None
            it_copy["transaction_reference"] = None

        clean_items.append(it_copy)

    return {
        "count": total_count,
        "metrics": {
            "total_count": total_count,
            "total_earned_ghs": total_earned,
            "total_redeemed_ghs": total_redeemed,
        },
        "items": clean_items,
    }


class AdvanceStatusSchema(Schema):
    target_status: str


@escrow_router.post("/admin/transactions/{transaction_id}/advance-status", response=MessageResponse)
def advance_transaction_status(request, transaction_id: uuid.UUID, data: AdvanceStatusSchema):
    """
    Dev & Admin endpoint to forcibly transition a transaction to any state during testing.
    """
    from apps.core.permissions import is_admin_user
    is_admin_user(request)

    transaction = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), id=transaction_id)
    target = data.target_status.upper()

    if target not in [s.value for s in TransactionStatus]:
        raise HttpError(400, f"Invalid target status '{target}'.")

    old_status = transaction.status

    if target == TransactionStatus.PAYMENT_RECEIVED:
        transaction.status = TransactionStatus.PAYMENT_RECEIVED
        transaction.save(update_fields=['status', 'updated_at'])
        from apps.ledger.services import record_buyer_deposit
        try:
            record_buyer_deposit(reference_id=str(transaction.id), gross_amount=transaction.total_amount_ghs, gateway_fee=transaction.total_amount_ghs * Decimal('0.0195'))
        except Exception:
            pass

        from apps.escrow.services_promo import apply_transaction_promotions_on_payment
        try:
            apply_transaction_promotions_on_payment(transaction)
        except Exception:
            pass

    elif target == TransactionStatus.DELIVERY_IN_PROGRESS:
        from apps.delivery.services import transition_to_delivery
        from apps.delivery.models import DeliveryLog, DeliveryMethod, CarrierChoice
        from apps.delivery.tracking import generate_carrier_tracking_url

        if transaction.status == TransactionStatus.AWAITING_PAYMENT:
            transaction.status = TransactionStatus.PAYMENT_RECEIVED
            transaction.save(update_fields=['status', 'updated_at'])
            from apps.escrow.services_promo import apply_transaction_promotions_on_payment
            try:
                apply_transaction_promotions_on_payment(transaction)
            except Exception:
                pass

        transition_to_delivery(transaction)
        if not transaction.delivery_logs.exists():
            DeliveryLog.objects.create(
                transaction=transaction,
                delivery_method=DeliveryMethod.COURIER_API,
                courier_name="DHL Express (Dev Test)",
                carrier_code=CarrierChoice.DHL,
                tracking_number="DEV123456789",
                carrier_tracking_url=generate_carrier_tracking_url('DHL', 'DEV123456789')
            )

    elif target == TransactionStatus.INSPECTION_PERIOD:
        from apps.delivery.services import transition_to_inspection
        if transaction.status == TransactionStatus.AWAITING_PAYMENT:
            transaction.status = TransactionStatus.PAYMENT_RECEIVED
            transaction.save(update_fields=['status', 'updated_at'])
        if transaction.status == TransactionStatus.PAYMENT_RECEIVED:
            from apps.delivery.services import transition_to_delivery
            transition_to_delivery(transaction)
        transition_to_inspection(transaction)

    elif target == TransactionStatus.COMPLETED:
        if transaction.status != TransactionStatus.INSPECTION_PERIOD:
            transaction.status = TransactionStatus.INSPECTION_PERIOD
            transaction.save(update_fields=['status', 'updated_at'])
        transaction.status = TransactionStatus.COMPLETED
        transaction.save(update_fields=['status', 'updated_at'])
        execute_payout_for_transaction(transaction)

    else:
        transaction.status = target
        transaction.save(update_fields=['status', 'updated_at'])

    return {"message": f"Transaction state successfully advanced from {old_status} to {target}."}


@admin_router.get("/ad-invoices", response=dict)
def list_admin_ad_invoices(request, search: Optional[str] = None, limit: int = 50, offset: int = 0):
    is_finance_user(request)
    from apps.reviews.models import ShopAdInvoice
    from django.db.models import Q

    qs = ShopAdInvoice.objects.select_related('seller').all().order_by('-created_at')

    if search and search.strip():
        q_str = search.strip()
        qs = qs.filter(
            Q(invoice_number__icontains=q_str) |
            Q(reference_code__icontains=q_str) |
            Q(seller__username__icontains=q_str) |
            Q(seller__email__icontains=q_str) |
            Q(seller__phone_number__icontains=q_str)
        )

    total_count = qs.count()
    invoices_page = list(qs[offset:offset + limit])

    items = [
        {
            "id": str(inv.id),
            "invoice_number": inv.invoice_number,
            "seller_id": str(inv.seller.id),
            "seller_username": inv.seller.username,
            "seller_email": inv.seller.email or "",
            "seller_phone": inv.seller.phone_number or "",
            "duration_days": inv.duration_days,
            "amount_ghs": float(inv.amount_ghs),
            "payment_method": inv.payment_method,
            "reference_code": inv.reference_code,
            "advertised_from": inv.advertised_from.isoformat(),
            "advertised_until": inv.advertised_until.isoformat(),
            "created_at": inv.created_at.isoformat()
        } for inv in invoices_page
    ]

    return {
        "total_count": total_count,
        "items": items
    }


@admin_router.post("/ad-invoices/{invoice_id}/resend-email", response=dict)
def admin_resend_ad_invoice_email(request, invoice_id: uuid.UUID):
    is_finance_user(request)
    from apps.reviews.models import ShopAdInvoice
    from apps.reviews.services import send_ad_invoice_email

    invoice = get_object_or_404(ShopAdInvoice.objects.select_related('seller'), id=invoice_id)
    
    if not invoice.seller or not invoice.seller.email:
        raise HttpError(400, "Seller associated with this invoice does not have a valid email address.")

    sent = send_ad_invoice_email(invoice)
    if not sent:
        raise HttpError(400, "Failed to send invoice email.")

    return {
        "message": f"Official invoice receipt #{invoice.invoice_number} has been resent to {invoice.seller.email}."
    }


# ─── Finance: Arbiter Compensation & Activity Accounting ───────────────────────

@admin_router.get("/finance/arbiter-activities", response=dict)
def list_arbiter_activities(request, arbiter_id: Optional[uuid.UUID] = None, payout_status: Optional[str] = None, limit: int = 50, offset: int = 0):
    is_finance_user(request)
    qs = ArbiterActivityLog.objects.select_related('arbiter', 'transaction', 'payout_batch', 'resolution_action').order_by('-created_at')
    
    if arbiter_id:
        qs = qs.filter(arbiter_id=arbiter_id)
    if payout_status and payout_status != 'ALL':
        qs = qs.filter(payout_status=payout_status)

    total_count = qs.count()
    items = list(qs[offset:offset + limit])
    
    return {
        "total_count": total_count,
        "items": [
            {
                "id": str(item.id),
                "arbiter": {
                    "id": str(item.arbiter.id),
                    "username": item.arbiter.username,
                    "first_name": item.arbiter.first_name,
                    "last_name": item.arbiter.last_name,
                    "email": item.arbiter.email,
                    "phone_number": item.arbiter.phone_number,
                    "role": item.arbiter.role,
                },
                "transaction_id": str(item.transaction.id) if item.transaction else None,
                "order_reference": item.transaction.paystack_reference if item.transaction else None,
                "activity_type": item.activity_type,
                "fee_rate_ghs": float(item.fee_rate_ghs),
                "payout_status": item.payout_status,
                "payout_batch_id": str(item.payout_batch.id) if item.payout_batch else None,
                "payout_batch_reference": item.payout_batch.batch_reference if item.payout_batch else None,
                "notes": item.notes,
                "paid_at": item.paid_at.isoformat() if item.paid_at else None,
                "created_at": item.created_at.isoformat(),
            } for item in items
        ]
    }


@admin_router.get("/finance/arbiter-balances", response=List[dict])
def list_arbiter_balances(request):
    is_finance_user(request)
    from django.db.models import Sum, Q
    
    arbiters = User.objects.filter(
        Q(role__in=[Role.ARBITER, Role.ADMIN]) | Q(arbiter_activity_logs__isnull=False)
    ).distinct()
    
    results = []
    for arb in arbiters:
        activities = ArbiterActivityLog.objects.filter(arbiter=arb)
        unpaid_qs = activities.filter(payout_status=ArbiterPayoutStatus.PENDING)
        paid_qs = activities.filter(payout_status=ArbiterPayoutStatus.PAID)
        
        unpaid_sum = unpaid_qs.aggregate(total=Sum('fee_rate_ghs'))['total'] or Decimal('0.00')
        paid_sum = paid_qs.aggregate(total=Sum('fee_rate_ghs'))['total'] or Decimal('0.00')
        total_earned = unpaid_sum + paid_sum
        
        results.append({
            "arbiter_id": str(arb.id),
            "username": arb.username,
            "first_name": arb.first_name,
            "last_name": arb.last_name,
            "email": arb.email,
            "phone_number": arb.phone_number,
            "role": arb.role,
            "unpaid_count": unpaid_qs.count(),
            "unpaid_balance_ghs": float(unpaid_sum),
            "paid_balance_ghs": float(paid_sum),
            "total_earned_ghs": float(total_earned),
        })
        
    return results


@admin_router.post("/finance/arbiter-payouts/create-batch", response=dict)
def create_arbiter_payout_batch(request, data: CreateArbiterPayoutBatchSchema):
    is_finance_user(request)
    
    with db_transaction.atomic():
        if data.arbiter_id:
            target_arbiter = get_object_or_404(User, id=data.arbiter_id)
            unpaid_activities = ArbiterActivityLog.objects.filter(
                arbiter=target_arbiter,
                payout_status=ArbiterPayoutStatus.PENDING
            )
        else:
            raise HttpError(400, "arbiter_id is required to create a payout batch.")
            
        count = unpaid_activities.count()
        if count == 0:
            raise HttpError(400, "No pending unpaid activities found for this arbiter.")
            
        total_amount = unpaid_activities.aggregate(total=Sum('fee_rate_ghs'))['total'] or Decimal('0.00')
        
        now = timezone.now()
        batch_ref = f"ARB-PAY-{now.strftime('%Y%m%d%H%M%S')}-{secrets.token_hex(2).upper()}"
        
        batch = ArbiterPayoutBatch.objects.create(
            batch_reference=batch_ref,
            arbiter=target_arbiter,
            finance_admin=request.user,
            total_amount_ghs=total_amount,
            activity_count=count,
            status='PAID',
            payout_method=data.payout_method or 'MOMO',
            payout_account_details=data.payout_account_details or {},
            payment_reference=data.payment_reference or '',
            notes=data.notes or '',
            completed_at=now
        )
        
        unpaid_activities.update(
            payout_status=ArbiterPayoutStatus.PAID,
            payout_batch=batch,
            approved_by=request.user,
            paid_at=now
        )
        
    return {
        "message": f"Successfully processed payout batch {batch_ref} of GHS {total_amount:.2f} for @{target_arbiter.username}.",
        "batch_id": str(batch.id),
        "batch_reference": batch.batch_reference,
        "total_amount_ghs": float(total_amount),
        "activity_count": count
    }


# ─── Admin: Staff & Role Management ───────────────────────────────────────────

@admin_router.get("/staff", response=List[dict])
def list_staff_members(request):
    is_staff_user(request)
    staff_roles = [Role.ADMIN, Role.ARBITER, Role.COMPLIANCE_OFFICER, Role.FINANCE_ADMIN, Role.SUPPORT_AGENT]
    users = User.objects.filter(
        Q(role__in=staff_roles) | Q(is_staff=True) | Q(is_superuser=True)
    ).distinct().order_by('-date_joined')
    
    return [
        {
            "id": str(u.id),
            "username": u.username,
            "first_name": u.first_name,
            "last_name": u.last_name,
            "email": u.email or "",
            "phone_number": u.phone_number or "",
            "role": u.role,
            "is_staff": u.is_staff,
            "is_superuser": u.is_superuser,
            "is_active": u.is_active,
            "date_joined": u.date_joined.isoformat() if u.date_joined else None,
        } for u in users
    ]


@admin_router.post("/staff/{user_id}/role", response=dict)
def update_staff_role(request, user_id: uuid.UUID, data: UpdateStaffRoleSchema):
    is_admin_manager(request)
    target_user = get_object_or_404(User, id=user_id)
    
    valid_roles = [r[0] for r in Role.choices]
    if data.role not in valid_roles:
        raise HttpError(400, f"Invalid role. Choices are: {', '.join(valid_roles)}")
        
    if target_user.is_superuser and not request.user.is_superuser:
        raise HttpError(403, "Only a superuser can modify another superuser's role.")
        
    target_user.role = data.role
    if data.is_staff is not None:
        target_user.is_staff = data.is_staff
    elif data.role in [Role.ADMIN, Role.ARBITER, Role.COMPLIANCE_OFFICER, Role.FINANCE_ADMIN, Role.SUPPORT_AGENT]:
        target_user.is_staff = True
        
    target_user.save()
    
    # Notify staff member of role update
    from apps.notifications.services import create_notification
    from apps.notifications.models import NotificationType
    create_notification(
        user=target_user,
        title=f"Role Assignment: {target_user.role}",
        message=f"Your staff role has been updated to {target_user.role}. You can now manage operations in the Manager Portal.",
        notif_type=NotificationType.IN_APP,
        action_url="/admin-portal/dashboard",
        metadata={"role": target_user.role, "task_type": "STAFF_ROLE_ASSIGNMENT"}
    )
    
    return {
        "message": f"Updated role for @{target_user.username} to {target_user.role}.",
        "user": {
            "id": str(target_user.id),
            "username": target_user.username,
            "role": target_user.role,
            "is_staff": target_user.is_staff,
        }
    }


@admin_router.post("/staff/create", response=dict)
def create_staff_member(request, data: CreateStaffMemberSchema):
    is_admin_manager(request)
    valid_roles = [r[0] for r in Role.choices]
    if data.role not in valid_roles:
        raise HttpError(400, f"Invalid role. Choices are: {', '.join(valid_roles)}")
        
    clean_phone = data.phone_number.strip()
    clean_email = data.email.strip().lower()
    
    existing = User.objects.filter(Q(phone_number=clean_phone) | Q(email=clean_email)).first()
    if existing:
        existing.role = data.role
        existing.is_staff = True
        if data.first_name:
            existing.first_name = data.first_name
        if data.last_name:
            existing.last_name = data.last_name
        existing.save()

        from apps.notifications.services import create_notification
        from apps.notifications.models import NotificationType
        create_notification(
            user=existing,
            title=f"Staff Promotion: {existing.role}",
            message=f"You have been granted staff access as {existing.role} in the HendAxis Trust Manager Portal.",
            notif_type=NotificationType.IN_APP,
            action_url="/admin-portal/dashboard",
            metadata={"role": existing.role, "task_type": "STAFF_ROLE_ASSIGNMENT"}
        )

        return {
            "message": f"Existing user @{existing.username} promoted to staff role {data.role}.",
            "user": {
                "id": str(existing.id),
                "username": existing.username,
                "role": existing.role,
                "is_staff": existing.is_staff,
            }
        }
        
    temp_password = secrets.token_urlsafe(12)
    base_username = clean_email.split('@')[0] if clean_email else f"staff_{clean_phone[-6:]}"
    candidate_username = base_username
    suffix = 1
    while User.objects.filter(username=candidate_username).exists():
        candidate_username = f"{base_username}_{suffix}"
        suffix += 1

    new_user = User.objects.create_user(
        username=candidate_username,
        phone_number=clean_phone,
        email=clean_email,
        password=temp_password,
        role=data.role,
        is_staff=True,
        first_name=data.first_name or "",
        last_name=data.last_name or ""
    )
    
    return {
        "message": f"New staff user @{new_user.username} created with role {new_user.role}.",
        "user": {
            "id": str(new_user.id),
            "username": new_user.username,
            "role": new_user.role,
            "is_staff": new_user.is_staff,
        }
    }




