import re
from ninja import Router, Schema
from ninja.errors import HttpError
from django.shortcuts import get_object_or_404
from django.db.models import Avg, Count, Q
from django.utils import timezone
from hendaxis_trust.auth import JWTCookieAuth
from apps.escrow.models import Transaction, TransactionStatus
from apps.users.models import User
from apps.reviews.models import SellerReview
from typing import Optional, List
import uuid

from django.conf import settings

reviews_router = Router(tags=["Seller Reviews & Public Storefronts"])

class SubmitReviewSchema(Schema):
    transaction_id: uuid.UUID
    rating_speed: int
    rating_communication: int
    rating_overall: int
    comment: Optional[str] = ""
    image_url: Optional[str] = ""
    review_token: Optional[str] = None

class RequestEditLinkSchema(Schema):
    paystack_reference: str
    buyer_phone: str

class TransactionReviewDetailSchema(Schema):
    has_existing_review: bool
    transaction_id: uuid.UUID
    paystack_reference: str
    item_title: str
    seller_name: str
    buyer_name: str
    rating_speed: int = 5
    rating_communication: int = 5
    rating_overall: int = 5
    comment: str = ""
    review_id: Optional[str] = None
    edit_count: int = 0
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

class SellerReplySchema(Schema):
    reply: str

class ReviewVoteSchema(Schema):
    vote_type: str  # 'UP' or 'DOWN'

class BuyerReviewDetailSchema(Schema):
    id: str
    transaction_id: str
    item_title: str
    transaction_title: str
    paystack_reference: str
    seller_username: str
    shop_name: str
    seller_shop_name: str
    seller_profile_picture_url: str = ""
    rating_overall: int
    rating_speed: int
    rating_communication: int
    comment: str = ""
    image_url: str = ""
    seller_reply: str = ""
    seller_replied_at: Optional[str] = None
    created_at: str
    updated_at: str
    edit_count: int = 0

class RecentReviewShopSchema(Schema):
    seller_id: uuid.UUID
    seller_username: str
    shop_name: str
    profile_picture_url: Optional[str] = ""

class RecentReviewItemSchema(Schema):
    id: uuid.UUID
    buyer_name: str
    rating_speed: int
    rating_communication: int
    rating_overall: int
    comment: str
    seller_reply: Optional[str] = ""
    seller_replied_at: Optional[str] = None
    created_at: str
    updated_at: Optional[str] = None
    edit_count: int = 0
    item_title: str
    item_image_url: Optional[str] = ""
    upvotes_count: int
    downvotes_count: int
    user_voted: Optional[str] = None
    shop: RecentReviewShopSchema

class ReviewItemSchema(Schema):
    id: uuid.UUID
    buyer_name: str
    rating_speed: int
    rating_communication: int
    rating_overall: int
    comment: str
    seller_reply: Optional[str] = ""
    seller_replied_at: Optional[str] = None
    created_at: str
    updated_at: Optional[str] = None
    edit_count: int = 0
    item_title: str
    item_image_url: Optional[str] = ""
    upvotes_count: int = 0
    downvotes_count: int = 0
    user_voted: Optional[str] = None


class ProductCardSchema(Schema):
    link_id: str
    title: str
    description: str
    price_ghs: float
    image_url: Optional[str] = ""
    category: Optional[str] = ""
    escrow_url: str
    seller_id: str
    seller_username: str
    seller_shop_name: str
    seller_phone: Optional[str] = ""
    seller_profile_picture_url: Optional[str] = ""
    badge_verified_seller: bool = False
    badge_title: Optional[str] = None
    seller_avg_rating: float = 0.0
    seller_total_reviews: int = 0
    whatsapp_contact_url: str
    created_at: str


class SellerStorefrontSchema(Schema):
    seller_id: uuid.UUID
    seller_username: str
    shop_name: Optional[str] = ""
    shop_description: Optional[str] = ""
    shop_category: Optional[str] = "General Marketplace"
    shop_categories: List[str] = []
    profile_picture_url: Optional[str] = ""
    banner_url: Optional[str] = ""
    joined_at: str
    total_completed_escrows: int
    total_reviews_count: int
    avg_overall: float
    avg_speed: float
    avg_communication: float
    badge_verified_seller: bool
    badge_top_rated: bool
    badge_title: Optional[str] = None
    active_products: List[ProductCardSchema] = []
    reviews: List[ReviewItemSchema]

@reviews_router.post("/submit", response=dict)
def submit_seller_review(request, data: SubmitReviewSchema):
    transaction = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), id=data.transaction_id)
    
    if transaction.buyer_review_token and data.review_token != transaction.buyer_review_token:
        raise HttpError(403, "Invalid review authorization token. Only the verified buyer can submit or edit this review.")

    if transaction.status in [TransactionStatus.CANCELLED, TransactionStatus.REFUNDED]:
        raise HttpError(400, "Cannot review a cancelled or refunded transaction.")
        
    if transaction.status == TransactionStatus.DISPUTED or bool(transaction.buyer_dispute_reason) or transaction.dispute_retracted_at:
        raise HttpError(400, "Seller reviews are permanently disabled for transactions where a dispute was initiated.")

    if transaction.status not in [TransactionStatus.INSPECTION_PERIOD, TransactionStatus.COMPLETED]:
        raise HttpError(400, "Reviews unlock once the package is delivered and inspection begins.")

    for field, val in [('rating_speed', data.rating_speed), ('rating_communication', data.rating_communication), ('rating_overall', data.rating_overall)]:
        if val < 1 or val > 5:
            raise HttpError(400, f"{field} must be between 1 and 5 stars.")

    existing_review = SellerReview.objects.filter(transaction=transaction).first()
    if existing_review:
        existing_review.seller = transaction.link.seller
        existing_review.buyer_name = transaction.buyer_name
        existing_review.buyer_phone = transaction.buyer_phone
        existing_review.rating_speed = data.rating_speed
        existing_review.rating_communication = data.rating_communication
        existing_review.rating_overall = data.rating_overall
        existing_review.comment = data.comment or ""
        existing_review.image_url = data.image_url or ""
        existing_review.is_active = True
        existing_review.edit_count = (existing_review.edit_count or 0) + 1
        existing_review.save()
        review = existing_review
        created = False
    else:
        review = SellerReview.objects.create(
            transaction=transaction,
            seller=transaction.link.seller,
            buyer_name=transaction.buyer_name,
            buyer_phone=transaction.buyer_phone,
            rating_speed=data.rating_speed,
            rating_communication=data.rating_communication,
            rating_overall=data.rating_overall,
            comment=data.comment or "",
            image_url=data.image_url or "",
            is_active=True,
            edit_count=0
        )
        created = True

    action = "created" if created else f"updated ({review.edit_count} time{'s' if review.edit_count > 1 else ''})"
    return {
        "message": f"Thank you! Your rating and review have been {action} on the seller's storefront profile.",
        "review_id": str(review.id),
        "review_token": transaction.buyer_review_token,
        "edit_count": review.edit_count,
        "created_at": review.created_at.isoformat(),
        "updated_at": review.updated_at.isoformat()
    }

@reviews_router.get("/transaction-review/{paystack_reference}", response=TransactionReviewDetailSchema, auth=None)
def get_transaction_review_detail(request, paystack_reference: str, token: Optional[str] = None):
    transaction = get_object_or_404(Transaction.objects.select_related('link', 'link__seller'), paystack_reference=paystack_reference)

    if transaction.buyer_review_token and token != transaction.buyer_review_token:
        raise HttpError(403, "Invalid review authorization token.")

    review = SellerReview.objects.filter(transaction=transaction).first()
    seller = transaction.link.seller if (transaction.link and transaction.link.seller) else None
    seller_title = seller.shop_name or seller.username if seller else "Seller"

    return {
        "has_existing_review": bool(review),
        "transaction_id": transaction.id,
        "paystack_reference": transaction.paystack_reference,
        "item_title": transaction.link.title if transaction.link else "Escrow Purchase",
        "seller_name": seller_title,
        "buyer_name": transaction.buyer_name,
        "rating_speed": review.rating_speed if review else 5,
        "rating_communication": review.rating_communication if review else 5,
        "rating_overall": review.rating_overall if review else 5,
        "comment": review.comment if review else "",
        "review_id": str(review.id) if review else None,
        "edit_count": review.edit_count if review else 0,
        "created_at": review.created_at.isoformat() if review and review.created_at else None,
        "updated_at": review.updated_at.isoformat() if review and review.updated_at else None,
    }

@reviews_router.post("/request-edit-link", response=dict, auth=None)
def request_review_edit_link(request, data: RequestEditLinkSchema):
    transaction = Transaction.objects.filter(
        paystack_reference__iexact=data.paystack_reference.strip(),
        buyer_phone__icontains=data.buyer_phone.strip()
    ).first()

    if not transaction:
        raise HttpError(404, "No transaction found matching the reference and buyer phone number.")

    if not transaction.buyer_email:
        raise HttpError(400, "No buyer email address was provided during checkout for this transaction.")

    frontend_url = getattr(settings, 'FRONTEND_URL', 'https://localhost:5173')
    magic_link = f"{frontend_url}/reviews?ref={transaction.paystack_reference}&token={transaction.buyer_review_token}"

    try:
        from django.core.mail import send_mail
        send_mail(
            subject="HendAxis Trust - Edit Your Seller Review",
            message=f"Hi {transaction.buyer_name or 'Buyer'},\n\nUse the link below to view or edit your review for transaction {transaction.paystack_reference}:\n\n{magic_link}\n\nThank you for using HendAxis Trust!",
            from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@hendaxis.com'),
            recipient_list=[transaction.buyer_email],
            fail_silently=True
        )
    except Exception as e:
        print(f"Error sending review magic link email: {e}")

    return {
        "message": f"A secure edit link has been sent to {transaction.buyer_email}."
    }

@reviews_router.get("/buyer/my-reviews", response=List[BuyerReviewDetailSchema], auth=JWTCookieAuth())
def get_buyer_my_reviews(request):
    """Retrieve all reviews submitted by the authenticated buyer."""
    user = request.user
    phone = (getattr(user, 'phone_number', '') or '').strip()
    email = (getattr(user, 'email', '') or '').strip()

    query = Q()
    if phone:
        digits = re.sub(r'\D', '', phone)
        phone_variants = {phone}
        if len(digits) >= 9:
            last9 = digits[-9:]
            phone_variants.add(f"0{last9}")
            phone_variants.add(f"+233{last9}")
            phone_variants.add(f"233{last9}")
            phone_variants.add(last9)
            query |= Q(transaction__buyer_phone__endswith=last9) | Q(transaction__buyer_identity__phone_number__endswith=last9) | Q(buyer_phone__endswith=last9)
        for p in phone_variants:
            query |= Q(transaction__buyer_phone=p) | Q(transaction__buyer_identity__phone_number=p) | Q(buyer_phone=p)

    if email:
        query |= Q(transaction__buyer_email__iexact=email) | Q(transaction__buyer_identity__primary_email__iexact=email)

    if not query:
        return []

    reviews = SellerReview.objects.filter(query).select_related(
        'transaction', 'transaction__link', 'seller'
    ).order_by('-created_at')

    results = []
    for r in reviews:
        txn = r.transaction
        seller = r.seller
        title = (txn.title if txn and getattr(txn, 'title', None) else (txn.link.title if (txn and txn.link) else "Escrow Purchase"))
        shop = getattr(seller, 'shop_name', '') or (seller.username if seller else "Seller")
        results.append({
            "id": str(r.id),
            "transaction_id": str(txn.id) if txn else "",
            "item_title": title,
            "transaction_title": title,
            "paystack_reference": txn.paystack_reference if txn else "",
            "seller_username": seller.username if seller else "",
            "shop_name": shop,
            "seller_shop_name": shop,
            "seller_profile_picture_url": getattr(seller, 'profile_picture_url', '') or "",
            "rating_overall": r.rating_overall,
            "rating_speed": r.rating_speed,
            "rating_communication": r.rating_communication,
            "comment": r.comment or "",
            "image_url": r.image_url or "",
            "seller_reply": r.seller_reply or "",
            "seller_replied_at": r.seller_replied_at.isoformat() if r.seller_replied_at else None,
            "created_at": r.created_at.isoformat(),
            "updated_at": r.updated_at.isoformat(),
            "edit_count": r.edit_count,
        })
    return results

@reviews_router.get("/seller/{identifier}", response=SellerStorefrontSchema, auth=None)
def get_seller_storefront(request, identifier: str):
    from django.db.models import Q
    from apps.users.api import _get_request_frontend_url
    from apps.core.cache_utils import make_versioned_key, safe_cache_get, safe_cache_set

    base_frontend_url = _get_request_frontend_url(request)
    cache_key = make_versioned_key("seller_storefront", base_frontend_url, identifier.strip().lower())
    cached_storefront = safe_cache_get(cache_key)
    if cached_storefront is not None:
        return cached_storefront

    try:
        seller_uuid = uuid.UUID(identifier)
        seller = get_object_or_404(User, id=seller_uuid)
    except ValueError:
        seller = User.objects.filter(
            Q(username__iexact=identifier) | Q(shop_name__iexact=identifier)
        ).first()
        if not seller:
            raise HttpError(404, "Seller profile not found")

    # Completed escrows count
    completed_escrows = Transaction.objects.filter(
        link__seller=seller,
        status=TransactionStatus.COMPLETED
    ).count()

    active_reviews = SellerReview.objects.filter(seller=seller, is_active=True).select_related('transaction', 'transaction__link')

    totals = active_reviews.aggregate(
        avg_o=Avg('rating_overall'),
        avg_s=Avg('rating_speed'),
        avg_c=Avg('rating_communication'),
        count=Count('id')
    )

    avg_overall = round(totals['avg_o'] or 0.0, 1)
    avg_speed = round(totals['avg_s'] or 0.0, 1)
    avg_comm = round(totals['avg_c'] or 0.0, 1)
    total_reviews = totals['count'] or 0

    # Badge Logic ("Earned Trust") - Verified badge ONLY granted if manager approved documents!
    from apps.users.models import VerificationStatus
    badge_verified_seller = (seller.verification_status == VerificationStatus.APPROVED)
    badge_top_rated = badge_verified_seller and completed_escrows >= 10 and avg_overall >= 4.5 and total_reviews >= 5

    badge_title = None
    if badge_top_rated:
        badge_title = "⭐ Top-Rated Verified Merchant"
    elif badge_verified_seller:
        badge_title = "🛡️ Verified Seller"

    reviews_list = [
        {
            "id": r.id,
            "buyer_name": r.buyer_name,
            "rating_speed": r.rating_speed,
            "rating_communication": r.rating_communication,
            "rating_overall": r.rating_overall,
            "comment": r.comment,
            "seller_reply": r.seller_reply,
            "seller_replied_at": r.seller_replied_at.isoformat() if r.seller_replied_at else None,
            "created_at": r.created_at.isoformat(),
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            "edit_count": r.edit_count or 0,
            "item_title": r.transaction.link.title if (r.transaction and r.transaction.link) else "Item Purchase",
            "item_image_url": r.image_url or (r.transaction.link.image_url if (r.transaction and r.transaction.link) else ""),
            "upvotes_count": r.upvotes_count,
            "downvotes_count": r.downvotes_count,
            "user_voted": None
        } for r in active_reviews
    ]

    from apps.links.models import PaymentLink
    from apps.users.api import _get_request_frontend_url
    import urllib.parse

    base_frontend_url = _get_request_frontend_url(request)

    seller_active_links = PaymentLink.objects.filter(
        seller=seller,
        is_active=True,
        is_archived=False
    ).order_by('-created_at')

    # Helper for WhatsApp contact link with prefilled create-link URL for the seller
    def _format_whatsapp_url(phone_raw: str, p_title: str, p_price: float, s_name: str, p_category: str = "", p_img: str = "", p_desc: str = "") -> str:
        clean = (phone_raw or '').strip().replace(' ', '').replace('-', '').replace('+', '')
        if clean.startswith('0'):
            clean = '233' + clean[1:]
        params = []
        if p_title:
            params.append(f"title={urllib.parse.quote(p_title)}")
        if p_price:
            params.append(f"price={p_price:.2f}")
        if p_category:
            params.append(f"category={urllib.parse.quote(p_category)}")
        if p_img and p_img.startswith(('http://', 'https://')) and len(p_img) <= 500:
            params.append(f"img={urllib.parse.quote(p_img)}")
        if p_desc:
            params.append(f"desc={urllib.parse.quote(p_desc[:200])}")
        q_str = "&".join(params)
        create_link_url = f"{base_frontend_url}/create-link?{q_str}" if q_str else f"{base_frontend_url}/create-link"
        msg = (
            f"Hi {s_name}, I saw your product \"{p_title}\" (GH₵ {p_price:.2f}) on HendAxis Trust.\n\n"
            f"My delivery location is: [Your Town / Region]\n"
            f"Could you confirm availability and total price with shipping?\n\n"
            f"Generate Escrow Link for this order:\n{create_link_url}"
        )
        return f"https://api.whatsapp.com/send?phone={clean}&text={urllib.parse.quote(msg)}" if clean else f"https://api.whatsapp.com/send?text={urllib.parse.quote(msg)}"

    active_products_list = [
        {
            "link_id": str(pl.id),
            "title": pl.title,
            "description": pl.description or "",
            "price_ghs": float(pl.price_ghs),
            "image_url": pl.image_url or "",
            "category": pl.category or getattr(seller, 'shop_category', '') or "General Marketplace",
            "escrow_url": f"{base_frontend_url}/l/{pl.id}",
            "seller_id": str(seller.id),
            "seller_username": seller.username or "",
            "seller_shop_name": seller.shop_name or f"@{seller.username}'s Store",
            "seller_phone": seller.phone_number or "",
            "seller_profile_picture_url": seller.profile_picture_url or "",
            "badge_verified_seller": badge_verified_seller,
            "badge_title": badge_title,
            "seller_avg_rating": avg_overall,
            "seller_total_reviews": total_reviews,
            "whatsapp_contact_url": _format_whatsapp_url(seller.phone_number, pl.title, float(pl.price_ghs), seller.shop_name or f"@{seller.username}", pl.category or getattr(seller, 'shop_category', ''), pl.image_url or "", pl.description or ""),
            "created_at": pl.created_at.isoformat()
        } for pl in seller_active_links
    ]

    cats = seller.shop_categories if isinstance(seller.shop_categories, list) else []
    if not cats and seller.shop_category:
        cats = [seller.shop_category]

    storefront_payload = {
        "seller_id": seller.id,
        "seller_username": seller.username or seller.email.split('@')[0],
        "shop_name": seller.shop_name or f"@{seller.username}'s Store",
        "shop_description": seller.shop_description or f"Escrow Merchant on HendAxis Trust.",
        "shop_category": seller.shop_category or "General Marketplace",
        "shop_categories": cats,
        "profile_picture_url": seller.profile_picture_url or "",
        "banner_url": seller.banner_url or "",
        "joined_at": seller.date_joined.isoformat(),
        "total_completed_escrows": completed_escrows,
        "total_reviews_count": total_reviews,
        "avg_overall": avg_overall,
        "avg_speed": avg_speed,
        "avg_communication": avg_comm,
        "badge_verified_seller": badge_verified_seller,
        "badge_top_rated": badge_top_rated,
        "badge_title": badge_title,
        "active_products": active_products_list,
        "reviews": reviews_list
    }
    safe_cache_set(cache_key, storefront_payload, timeout=120)
    return storefront_payload

@reviews_router.post("/{review_id}/seller-reply", response=dict, auth=JWTCookieAuth())
def seller_reply_review(request, review_id: uuid.UUID, data: SellerReplySchema):
    review = get_object_or_404(SellerReview, id=review_id)
    if review.seller != request.user:
        raise HttpError(403, "You can only reply to reviews on your own seller profile.")
        
    review.seller_reply = data.reply
    review.seller_replied_at = timezone.now()
    review.save(update_fields=['seller_reply', 'seller_replied_at'])

    return {"message": "Reply published successfully."}


class UpdateShopProfileSchema(Schema):
    shop_name: Optional[str] = ""
    shop_description: Optional[str] = ""
    shop_category: Optional[str] = "General"
    profile_picture_url: Optional[str] = None
    banner_url: Optional[str] = None

class PromoteShopSchema(Schema):
    duration_days: int # 7 or 30
    pay_via_gateway: Optional[bool] = False
    approved_wallet_deduction: Optional[bool] = False

class ShopAdInvoiceSchema(Schema):
    id: uuid.UUID
    invoice_number: str
    seller_name: str
    seller_username: str
    seller_email: str
    seller_phone: str
    duration_days: int
    amount_ghs: float
    payment_method: str
    reference_code: str
    advertised_from: str
    advertised_until: str
    created_at: str

class ShopProductSchema(Schema):
    link_id: str
    title: str
    price_ghs: float
    image_url: Optional[str] = ""
    description: Optional[str] = ""

class ShopCardSchema(Schema):
    seller_id: uuid.UUID
    seller_username: str
    shop_name: str
    shop_description: str
    shop_category: str
    shop_categories: List[str] = []
    profile_picture_url: Optional[str] = ""
    banner_url: Optional[str] = ""
    joined_at: str
    total_completed_escrows: int
    total_reviews_count: int
    avg_overall: float
    badge_title: Optional[str] = None
    is_featured: bool
    advertised_until: Optional[str] = None
    seller_phone: Optional[str] = ""
    featured_products: List[ShopProductSchema]

class MarketplaceDirectorySchema(Schema):
    matched_products: List[ProductCardSchema] = []
    featured_shops: List[ShopCardSchema]
    standard_shops: List[ShopCardSchema]
    total_standard_shops: int = 0
    page: int = 1
    page_size: int = 24
    has_more: bool = False


DIRECTORY_DEFAULT_PAGE_SIZE = 24
DIRECTORY_MAX_PAGE_SIZE = 60


@reviews_router.get("/shops", response=MarketplaceDirectorySchema, auth=None)
def get_marketplace_directory(
    request,
    query: Optional[str] = None,
    category: Optional[str] = None,
    page: int = 1,
    page_size: int = DIRECTORY_DEFAULT_PAGE_SIZE,
):
    from django.db.models import Q, Prefetch, Count, Avg
    from apps.links.models import PaymentLink
    from apps.users.models import VerificationStatus
    from apps.users.api import _get_request_frontend_url
    from apps.core.cache_utils import make_versioned_key, safe_cache_get, safe_cache_set
    import urllib.parse

    base_frontend_url = _get_request_frontend_url(request)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or DIRECTORY_DEFAULT_PAGE_SIZE), DIRECTORY_MAX_PAGE_SIZE))
    cache_key = make_versioned_key(
        "marketplace_dir", base_frontend_url, (query or "").strip().lower(), (category or "").strip().lower(), page, page_size
    )
    cached_payload = safe_cache_get(cache_key)
    if cached_payload is not None:
        return cached_payload

    now = timezone.now()

    # Helper for WhatsApp contact link with prefilled create-link URL for the seller
    def _format_whatsapp_url(phone_raw: str, p_title: str, p_price: float, s_name: str, p_category: str = "", p_img: str = "", p_desc: str = "") -> str:
        clean = (phone_raw or '').strip().replace(' ', '').replace('-', '').replace('+', '')
        if clean.startswith('0'):
            clean = '233' + clean[1:]
        params = []
        if p_title:
            params.append(f"title={urllib.parse.quote(p_title)}")
        if p_price:
            params.append(f"price={p_price:.2f}")
        if p_category:
            params.append(f"category={urllib.parse.quote(p_category)}")
        if p_img and p_img.startswith(('http://', 'https://')) and len(p_img) <= 500:
            params.append(f"img={urllib.parse.quote(p_img)}")
        if p_desc:
            params.append(f"desc={urllib.parse.quote(p_desc[:200])}")
        q_str = "&".join(params)
        create_link_url = f"{base_frontend_url}/create-link?{q_str}" if q_str else f"{base_frontend_url}/create-link"
        msg = (
            f"Hi {s_name}, I saw your product \"{p_title}\" (GH₵ {p_price:.2f}) on HendAxis Trust.\n\n"
            f"My delivery location is: [Your Town / Region]\n"
            f"Could you confirm availability and total price with shipping?\n\n"
            f"Generate Escrow Link for this order:\n{create_link_url}"
        )
        return f"https://api.whatsapp.com/send?phone={clean}&text={urllib.parse.quote(msg)}" if clean else f"https://api.whatsapp.com/send?text={urllib.parse.quote(msg)}"

    # ── 1. Matched Products Search ────────────────────────────────────────────
    matched_products_list = []
    
    product_links_qs = PaymentLink.objects.filter(
        is_active=True,
        is_archived=False
    ).select_related('seller')

    if category and category.lower() != 'all':
        product_links_qs = product_links_qs.filter(
            Q(category__iexact=category) |
            Q(category__icontains=category) |
            Q(seller__shop_category__iexact=category) |
            Q(seller__shop_categories__icontains=category)
        )

    if query and query.strip():
        q_clean = query.strip()
        tokens = [t for t in q_clean.split() if len(t) >= 2]
        if tokens:
            p_filter = Q()
            for token in tokens:
                p_filter &= (
                    Q(title__icontains=token) |
                    Q(description__icontains=token) |
                    Q(category__icontains=token) |
                    Q(seller__shop_name__icontains=token) |
                    Q(seller__username__icontains=token) |
                    Q(seller__shop_category__icontains=token) |
                    Q(seller__shop_categories__icontains=token)
                )
            product_links_qs = product_links_qs.filter(p_filter)
        else:
            product_links_qs = product_links_qs.filter(
                Q(title__icontains=q_clean) |
                Q(description__icontains=q_clean) |
                Q(category__icontains=q_clean) |
                Q(seller__shop_name__icontains=q_clean) |
                Q(seller__shop_category__icontains=q_clean)
            )

    product_limit = 40 if (query and query.strip()) else 24
    matched_product_links = list(
        product_links_qs.only(
            'id', 'title', 'description', 'price_ghs', 'image_url', 'category', 'created_at',
            'seller__id', 'seller__username', 'seller__shop_name', 'seller__phone_number',
            'seller__profile_picture_url', 'seller__verification_status', 'seller__shop_category'
        ).order_by('-created_at')[:product_limit]
    )

    if matched_product_links:
        p_seller_ids = list({pl.seller_id for pl in matched_product_links})
        
        p_review_stats = {
            row[0]: (float(row[1] or 0.0), int(row[2]))
            for row in SellerReview.objects.filter(seller_id__in=p_seller_ids, is_active=True)
            .values('seller_id')
            .annotate(avg_o=Avg('rating_overall'), total=Count('id'))
            .values_list('seller_id', 'avg_o', 'total')
        }

        for pl in matched_product_links:
            s = pl.seller
            s_avg_o, s_tot_rev = p_review_stats.get(s.id, (0.0, 0)) if s else (0.0, 0)
            is_verified = (s.verification_status == VerificationStatus.APPROVED) if s else False
            b_title = "🛡️ Verified Seller" if is_verified else None

            s_name = (s.shop_name or f"@{s.username}'s Store") if s else "Merchant"
            s_username = s.username if s else ""
            s_phone = s.phone_number if s else ""
            s_pic = s.profile_picture_url if s else ""
            link_escrow_url = f"{base_frontend_url}/l/{pl.id}"
            p_cat = pl.category or (s.shop_category if s else '') or "General Marketplace"

            matched_products_list.append({
                "link_id": str(pl.id),
                "title": pl.title,
                "description": pl.description or "",
                "price_ghs": float(pl.price_ghs),
                "image_url": pl.image_url or "",
                "category": p_cat,
                "escrow_url": link_escrow_url,
                "seller_id": str(s.id) if s else "",
                "seller_username": s_username,
                "seller_shop_name": s_name,
                "seller_phone": s_phone,
                "seller_profile_picture_url": s_pic or "",
                "badge_verified_seller": is_verified,
                "badge_title": b_title,
                "seller_avg_rating": round(float(s_avg_o or 0.0), 1),
                "seller_total_reviews": int(s_tot_rev or 0),
                "whatsapp_contact_url": _format_whatsapp_url(s_phone, pl.title, float(pl.price_ghs), s_name, p_cat, pl.image_url or "", pl.description or ""),
                "created_at": pl.created_at.isoformat()
            })

    # ── 2. Matched Shops & Sellers Search ─────────────────────────────────────
    sellers_qs = User.objects.filter(
        is_active=True,
        is_suspended=False,
    ).filter(
        Q(role='SELLER') | Q(payment_links__isnull=False) | ~Q(shop_name='') | ~Q(verification_status='UNSUBMITTED')
    ).distinct().only(
        'id', 'username', 'email', 'shop_name', 'shop_description', 'shop_category',
        'shop_categories', 'profile_picture_url', 'banner_url', 'date_joined',
        'verification_status', 'advertised_until', 'phone_number', 'role', 'is_superuser', 'is_staff'
    ).prefetch_related(
        Prefetch(
            'payment_links',
            queryset=PaymentLink.objects.filter(is_active=True, is_archived=False)
            .only('id', 'seller_id', 'title', 'price_ghs', 'image_url', 'description', 'created_at')
            .order_by('-created_at'),
            to_attr='active_links'
        )
    )

    if category and category.lower() != 'all':
        sellers_qs = sellers_qs.filter(
            Q(shop_category__iexact=category) | Q(shop_categories__icontains=category)
        )

    if query and query.strip():
        q_str = query.strip()
        tokens = [t for t in q_str.split() if len(t) >= 2]
        if tokens:
            s_filter = Q()
            for token in tokens:
                matching_link_seller_ids = PaymentLink.objects.filter(
                    Q(title__icontains=token) | Q(description__icontains=token),
                    is_active=True,
                    is_archived=False
                ).values_list('seller_id', flat=True)

                s_filter &= (
                    Q(username__icontains=token) |
                    Q(shop_name__icontains=token) |
                    Q(shop_description__icontains=token) |
                    Q(shop_category__icontains=token) |
                    Q(shop_categories__icontains=token) |
                    Q(id__in=matching_link_seller_ids)
                )
            sellers_qs = sellers_qs.filter(s_filter)
        else:
            matching_link_seller_ids = PaymentLink.objects.filter(
                Q(title__icontains=q_str) | Q(description__icontains=q_str),
                is_active=True,
                is_archived=False
            ).values_list('seller_id', flat=True)

            sellers_qs = sellers_qs.filter(
                Q(username__icontains=q_str) |
                Q(shop_name__icontains=q_str) |
                Q(shop_description__icontains=q_str) |
                Q(shop_category__icontains=q_str) |
                Q(shop_categories__icontains=q_str) |
                Q(id__in=matching_link_seller_ids)
            )

    sellers = list(sellers_qs)
    seller_ids = [s.id for s in sellers]

    # Pre-fetch completed escrows count per seller in 1 batch query
    escrow_counts = dict(
        Transaction.objects.filter(
            link__seller_id__in=seller_ids,
            status=TransactionStatus.COMPLETED
        ).values('link__seller_id').annotate(total=Count('id')).values_list('link__seller_id', 'total')
    )

    # Pre-fetch review stats per seller in 1 batch query
    review_stats_qs = SellerReview.objects.filter(
        seller_id__in=seller_ids,
        is_active=True
    ).values('seller_id').annotate(
        avg_o=Avg('rating_overall'),
        total=Count('id')
    )
    review_stats = {r['seller_id']: (r['avg_o'], r['total']) for r in review_stats_qs}

    featured_list = []
    standard_list = []

    for seller in sellers:
        seller_links = getattr(seller, 'active_links', [])
        # Skip internal superusers without links or shop name
        if (seller.is_superuser or seller.is_staff) and seller.role != 'SELLER' and len(seller_links) == 0 and not seller.shop_name:
            continue

        completed_escrows = escrow_counts.get(seller.id, 0)
        avg_o_val, total_reviews_val = review_stats.get(seller.id, (0.0, 0))
        
        avg_overall = round(avg_o_val or 0.0, 1)
        total_reviews = total_reviews_val or 0

        # Badge Logic - Verified badge ONLY granted if manager approved documents!
        badge_verified_seller = (seller.verification_status == VerificationStatus.APPROVED)
        badge_top_rated = badge_verified_seller and completed_escrows >= 10 and avg_overall >= 4.5 and total_reviews >= 5
        badge_title = None
        if badge_top_rated:
            badge_title = "⭐ Top-Rated Merchant"
        elif badge_verified_seller:
            badge_title = "🛡️ Verified Seller"
        else:
            badge_title = "🆕 New Shop"

        is_featured = bool(seller.advertised_until and seller.advertised_until > now)

        # Top 3 products
        products = [
            {
                "link_id": str(link.id),
                "title": link.title,
                "price_ghs": float(link.price_ghs),
                "image_url": link.image_url or "",
                "description": link.description or "",
            } for link in seller_links[:3]
        ]

        # Categories (up to 3)
        cats = seller.shop_categories if isinstance(seller.shop_categories, list) else []
        if not cats and seller.shop_category:
            cats = [seller.shop_category]

        shop_data = {
            "seller_id": seller.id,
            "seller_username": seller.username or seller.email.split('@')[0],
            "shop_name": seller.shop_name or f"@{seller.username}'s Store",
            "shop_description": seller.shop_description or f"Escrow Merchant on HendAxis Trust.",
            "shop_category": seller.shop_category or "General Marketplace",
            "shop_categories": cats[:3],
            "profile_picture_url": seller.profile_picture_url or "",
            "banner_url": seller.banner_url or "",
            "joined_at": seller.date_joined.isoformat(),
            "total_completed_escrows": completed_escrows,
            "total_reviews_count": total_reviews,
            "avg_overall": avg_overall,
            "badge_title": badge_title,
            "is_featured": is_featured,
            "advertised_until": seller.advertised_until.isoformat() if seller.advertised_until else None,
            "seller_phone": seller.phone_number or "",
            "featured_products": products
        }

        if is_featured:
            featured_list.append(shop_data)
        else:
            standard_list.append(shop_data)

    # Stable, relevance-first ordering so pages never overlap or reshuffle between requests.
    standard_list.sort(key=lambda s: (
        -s["total_completed_escrows"], -s["avg_overall"], -s["total_reviews_count"], s["shop_name"].lower(), str(s["seller_id"])
    ))
    total_standard = len(standard_list)
    start = (page - 1) * page_size
    page_slice = standard_list[start:start + page_size]

    result = {
        "matched_products": matched_products_list if page == 1 else [],
        # Featured (paid) shops are always returned on the first page only.
        "featured_shops": featured_list if page == 1 else [],
        "standard_shops": page_slice,
        "total_standard_shops": total_standard,
        "page": page,
        "page_size": page_size,
        "has_more": start + page_size < total_standard,
    }
    safe_cache_set(cache_key, result, timeout=300)
    return result



@reviews_router.put("/shop/profile", response=dict, auth=JWTCookieAuth())
def update_shop_profile(request, data: UpdateShopProfileSchema):
    user = request.user
    update_fields = []
    if data.shop_name is not None:
        user.shop_name = data.shop_name.strip()
        update_fields.append('shop_name')
    if data.shop_description is not None:
        user.shop_description = data.shop_description.strip()
        update_fields.append('shop_description')
    if data.shop_category is not None:
        user.shop_category = data.shop_category.strip()
        update_fields.append('shop_category')
    if data.profile_picture_url is not None:
        user.profile_picture_url = data.profile_picture_url.strip()
        update_fields.append('profile_picture_url')
    if data.banner_url is not None:
        user.banner_url = data.banner_url.strip()
        update_fields.append('banner_url')

    if update_fields:
        user.save(update_fields=update_fields)
        from apps.core.cache_utils import invalidate_marketplace_caches
        invalidate_marketplace_caches()
    return {"message": "Shop profile updated successfully."}


@reviews_router.post("/shop/promote", response=dict, auth=JWTCookieAuth())
def promote_shop_ad(request, data: PromoteShopSchema):
    from decimal import Decimal
    from datetime import timedelta
    from django.conf import settings
    from apps.wallet.models import SellerWallet
    from apps.ledger.services import record_ad_promotion_fee
    from apps.checkout.services import initialize_transaction_with_failover
    from apps.reviews.services import create_and_send_ad_invoice
    import uuid6

    if data.duration_days not in [7, 30]:
        raise HttpError(400, "Invalid duration. Choose 7 Days (GHS 50) or 30 Days (GHS 150).")

    fee = Decimal("50.00") if data.duration_days == 7 else Decimal("150.00")
    wallet, _ = SellerWallet.objects.get_or_create(user=request.user)

    payout_mode = getattr(request.user, 'payout_mode', 'INSTANT')
    has_sufficient_wallet = (wallet.available_balance_ghs >= fee and payout_mode != 'INSTANT')

    # Option A: Pay via Gateway (if explicitly requested OR if wallet balance is insufficient / seller is on INSTANT payout mode)
    if data.pay_via_gateway or not has_sufficient_wallet:
        default_url = 'https://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
        frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
        callback_url = f"{frontend_url}/shops?ad_success=true"
        reference = f"AD_{data.duration_days}D_{request.user.id}_{int(timezone.now().timestamp())}"

        try:
            pay_data = initialize_transaction_with_failover(
                email=request.user.email or f"{request.user.username}@hendaxis.com",
                amount_ghs=float(fee),
                reference=reference,
                callback_url=callback_url
            )
            return {
                "message": f"Redirecting to {pay_data.get('gateway_used', 'gateway')} for store promotion payment...",
                "requires_paystack": True,
                "requires_approval": False,
                "checkout_url": pay_data['authorization_url'],
                "reference": reference
            }
        except Exception as e:
            raise HttpError(400, f"Failed to initialize ad promotion payment: {str(e)}")

    # Option B: Wallet Balance Available - Prompt for Explicit Approval
    if not data.approved_wallet_deduction:
        rem_balance = wallet.available_balance_ghs - fee
        return {
            "message": f"Deduction of GHS {fee:.2f} from your wallet balance requires your confirmation.",
            "requires_approval": True,
            "requires_paystack": False,
            "available_balance_ghs": float(wallet.available_balance_ghs),
            "fee_amount_ghs": float(fee),
            "remaining_balance_ghs": float(rem_balance),
            "duration_days": data.duration_days
        }

    # Approved Wallet Deduction: Execute transaction & dispatch downloadable invoice receipt
    ref_id = uuid6.uuid7()
    record_ad_promotion_fee(reference_id=ref_id, seller_user_id=request.user.id, fee_amount=fee)

    now = timezone.now()
    current_expiry = request.user.advertised_until if (request.user.advertised_until and request.user.advertised_until > now) else now
    new_expiry = current_expiry + timedelta(days=data.duration_days)

    request.user.advertised_until = new_expiry
    request.user.save(update_fields=['advertised_until'])
    from apps.core.cache_utils import invalidate_marketplace_caches
    invalidate_marketplace_caches()

    # Create & Send Invoice Email Receipt
    invoice = create_and_send_ad_invoice(
        seller=request.user,
        duration_days=data.duration_days,
        fee_amount=fee,
        payment_method='WALLET',
        reference_code=str(ref_id),
        advertised_from=current_expiry,
        advertised_until=new_expiry
    )

    default_url = 'http://localhost:5173' if getattr(settings, 'DEBUG', False) else 'https://trust.hendaxis.com'
    frontend_url = getattr(settings, 'FRONTEND_URL', default_url).rstrip('/')
    invoice_url = f"{frontend_url}/ad-invoice/{invoice.id}"

    return {
        "message": f"Success! GHS {fee:.2f} deducted from your wallet balance. Your shop is featured for {data.duration_days} days.",
        "requires_paystack": False,
        "requires_approval": False,
        "advertised_until": new_expiry.isoformat(),
        "fee_paid_ghs": float(fee),
        "invoice_id": str(invoice.id),
        "invoice_number": invoice.invoice_number,
        "invoice_url": invoice_url
    }


@reviews_router.get("/shop/ad-invoice/{invoice_id}", response=ShopAdInvoiceSchema, auth=None)
def get_shop_ad_invoice(request, invoice_id: uuid.UUID):
    from apps.reviews.models import ShopAdInvoice
    invoice = get_object_or_404(ShopAdInvoice.objects.select_related('seller'), id=invoice_id)
    return {
        "id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "seller_name": invoice.seller.first_name or invoice.seller.username,
        "seller_username": invoice.seller.username,
        "seller_email": invoice.seller.email or "",
        "seller_phone": invoice.seller.phone_number or "",
        "duration_days": invoice.duration_days,
        "amount_ghs": float(invoice.amount_ghs),
        "payment_method": invoice.payment_method,
        "reference_code": invoice.reference_code,
        "advertised_from": invoice.advertised_from.isoformat(),
        "advertised_until": invoice.advertised_until.isoformat(),
        "created_at": invoice.created_at.isoformat()
    }


@reviews_router.get("/recent", response=List[RecentReviewItemSchema], auth=None)
def get_recent_reviews_feed(request, limit: int = 15):
    from apps.reviews.models import ReviewVote
    from apps.core.cache_utils import make_versioned_key, safe_cache_get, safe_cache_set

    safe_limit = max(1, min(int(limit or 15), 50))
    cache_key = make_versioned_key("recent_reviews", safe_limit)
    base_result = safe_cache_get(cache_key)

    if base_result is None:
        reviews = SellerReview.objects.filter(is_active=True).select_related(
            'seller', 'transaction', 'transaction__link'
        ).order_by('-created_at')[:safe_limit]

        base_result = []
        for r in reviews:
            seller = r.seller
            item_title = r.transaction.link.title if (r.transaction and r.transaction.link) else "Verified Purchase"
            item_image_url = r.image_url or (r.transaction.link.image_url if (r.transaction and r.transaction.link) else "")
            base_result.append({
                "id": r.id,
                "buyer_name": r.buyer_name or "Verified Customer",
                "rating_speed": r.rating_speed,
                "rating_communication": r.rating_communication,
                "rating_overall": r.rating_overall,
                "comment": r.comment,
                "seller_reply": r.seller_reply,
                "seller_replied_at": r.seller_replied_at.isoformat() if r.seller_replied_at else None,
                "created_at": r.created_at.isoformat(),
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
                "edit_count": r.edit_count or 0,
                "item_title": item_title,
                "item_image_url": item_image_url,
                "upvotes_count": r.upvotes_count,
                "downvotes_count": r.downvotes_count,
                "user_voted": None,
                "shop": {
                    "seller_id": seller.id,
                    "seller_username": seller.username or seller.email.split('@')[0],
                    "shop_name": seller.shop_name or f"@{seller.username}'s Store",
                    "profile_picture_url": seller.profile_picture_url or ""
                }
            })
        safe_cache_set(cache_key, base_result, timeout=120)

    # Try optional user authentication from cookie/header if present
    user = None
    try:
        auth = JWTCookieAuth()
        user = auth(request)
    except Exception:
        pass

    if user and getattr(user, 'is_authenticated', False) and base_result:
        review_ids = [item["id"] for item in base_result]
        votes = ReviewVote.objects.filter(review_id__in=review_ids, user=user)
        user_votes_map = {v.review_id: v.vote_type for v in votes}
        return [
            {**item, "user_voted": user_votes_map.get(item["id"])}
            for item in base_result
        ]

    return base_result


@reviews_router.post("/{review_id}/vote", response=dict, auth=JWTCookieAuth())
def vote_on_review(request, review_id: uuid.UUID, data: ReviewVoteSchema):
    from apps.reviews.models import ReviewVote
    from django.db import transaction

    vote_type = data.vote_type.upper().strip()
    if vote_type not in ['UP', 'DOWN']:
        raise HttpError(400, "Invalid vote_type. Must be 'UP' or 'DOWN'.")

    review = get_object_or_404(SellerReview, id=review_id)
    user = request.user

    with transaction.atomic():
        existing_vote = ReviewVote.objects.filter(review=review, user=user).first()
        
        if existing_vote:
            if existing_vote.vote_type == vote_type:
                # User clicked same vote button again -> cancel vote
                existing_vote.delete()
                user_voted = None
                message = "Vote removed."
            else:
                # User switched vote
                existing_vote.vote_type = vote_type
                existing_vote.save(update_fields=['vote_type'])
                user_voted = vote_type
                message = f"Vote updated to {vote_type.capitalize()}."
        else:
            # New vote
            ReviewVote.objects.create(review=review, user=user, vote_type=vote_type)
            user_voted = vote_type
            message = f"Voted {vote_type.capitalize()}!"

        # Recalculate upvotes and downvotes counts
        up_count = ReviewVote.objects.filter(review=review, vote_type='UP').count()
        down_count = ReviewVote.objects.filter(review=review, vote_type='DOWN').count()

        review.upvotes_count = up_count
        review.downvotes_count = down_count
        review.save(update_fields=['upvotes_count', 'downvotes_count'])

    return {
        "message": message,
        "upvotes_count": up_count,
        "downvotes_count": down_count,
        "user_voted": user_voted
    }


