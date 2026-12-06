import React, { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { 
  BarChart3, Package, Shield, ShieldAlert, Users, PhoneCall, Send, Search, Filter, 
  TrendingUp, DollarSign, Lock, Eye, X, Zap, Clock,
  RefreshCw, Layers, CheckCircle2, UserCheck, FileCheck, ShieldCheck, Store,
  Coins, UserPlus, Scale, History, UserCog, Gift, Menu, ChevronLeft, ChevronRight,
  ExternalLink, MessageSquare, Bell, CheckCheck, Trash2, Megaphone
} from 'lucide-react';
import NotificationDropdown from '../components/NotificationDropdown';
import { BANNER_COLOR_PRESETS, SiteBannerPreview } from '../components/TestingBanner';
import { useNotificationStore } from '../store/notificationStore';
import { 
  useAdminMetricsQuery, 
  useAdminTransactionsQuery, 
  useAdminTransactionDetailQuery, 
  useAdminDisputesQuery, 
  useAdminSellersQuery, 
  useAdminBuyersQuery, 
  useResolveDisputeMutation, 
  usePostArbiterInstructionMutation,
  useBroadcastMessageMutation,
  useAdminBroadcastCampaignsQuery,
  useCancelBroadcastCampaignMutation,
  useAdminAppealsQuery,
  useReviewAppealMutation,
  useAssignDisputeArbiterMutation,
  useAdminStaffQuery,
  type SuspensionAppealItem
} from '../hooks/api/useAdminPortal';
import { compressImageToWebP } from '../utils/imageUtils';
import { apiClient, getErrorMessage } from '../api/client';
import { useAuthStore } from '../store/authStore';
import { ExportButton } from '../components/ExportButton';
import type { ExportColumn } from '../utils/exportUtils';
import { AdminSellerDetailsModal } from '../components/AdminSellerDetailsModal';
import { AdminBuyerDetailsModal, type AdminBuyerTarget } from '../components/AdminBuyerDetailsModal';
import DisputeChatTimeline from '../components/DisputeChatTimeline';
import { AdminDisputeAuditModal } from '../components/AdminDisputeAuditModal';
import { AdminStaffManagement } from '../components/AdminStaffManagement';
import { AdminArbiterPayouts } from '../components/AdminArbiterPayouts';
import { AdminPromotionsManager } from '../components/AdminPromotionsManager';
import { useEscapeKey } from '../utils/useEscapeKey';
import { useModal } from '../context/ModalContext';
import { getRoleDetails } from '../utils/roleUtils';

const adminTxnExportHeaders: ExportColumn[] = [
  { label: 'Transaction ID', key: 'id' },
  { label: 'Paystack Reference', key: 'paystack_reference' },
  { label: 'Date Created', key: 'created_at' },
  { label: 'Item Title', key: 'title' },
  { label: 'Status', key: 'status' },
  { label: 'Total Amount (GHS)', key: 'total_amount_ghs' },
  { label: 'Platform Fee (GHS)', key: 'platform_fee_ghs' },
  { label: 'Seller Username', key: 'seller_username' },
  { label: 'Seller Email', key: 'seller_email' },
  { label: 'Seller Phone', key: 'seller_phone' },
  { label: 'Buyer Name', key: 'buyer_name' },
  { label: 'Buyer Phone', key: 'buyer_phone' },
  { label: 'Buyer Email', key: 'buyer_email' },
  { label: 'Delivery Method', key: 'delivery_method' },
  { label: 'Courier Name', key: 'courier_name' },
  { label: 'Tracking Number', key: 'tracking_number' },
];

const disputeExportHeaders: ExportColumn[] = [
  { label: 'Transaction ID', key: 'id' },
  { label: 'Paystack Reference', key: 'paystack_reference' },
  { label: 'Item Title', key: 'link_title' },
  { label: 'Status', key: 'status' },
  { label: 'Total Amount (GHS)', key: 'total_amount_ghs' },
  { label: 'Platform Fee (GHS)', key: 'platform_fee_ghs' },
  { label: 'Seller Username', key: 'seller_username' },
  { label: 'Seller Phone', key: 'seller_phone' },
  { label: 'Buyer Name', key: 'buyer_name' },
  { label: 'Buyer Phone', key: 'buyer_phone' },
  { label: 'Buyer Dispute Reason', key: 'buyer_dispute_reason' },
  { label: 'Seller Response', key: 'seller_dispute_response' },
  { label: 'Manager Notes', key: 'manager_dispute_notes' },
];

const accountsExportHeaders: ExportColumn[] = [
  { label: 'Account ID', key: 'id' },
  { label: 'Account Name', key: 'name' },
  { label: 'Account Type', key: 'account_type' },
  { label: 'Balance (GHS)', key: 'balance' },
  { label: 'Username', key: 'user_username' },
];

const ledgerExportHeaders: ExportColumn[] = [
  { label: 'Entry ID', key: 'id' },
  { label: 'Reference ID', key: 'reference_id' },
  { label: 'Timestamp', key: 'timestamp' },
  { label: 'Entry Type', key: 'entry_type' },
  { label: 'Debit Account Name', key: 'debit_account_name' },
  { label: 'Debit Account Type', key: 'debit_account_type' },
  { label: 'Credit Account Name', key: 'credit_account_name' },
  { label: 'Credit Account Type', key: 'credit_account_type' },
  { label: 'Amount (GHS)', key: 'amount_ghs' },
];

const sellerExportHeaders: ExportColumn[] = [
  { label: 'Seller ID', key: 'id' },
  { label: 'Shop Name', key: 'shop_name' },
  { label: 'Username', key: 'username' },
  { label: 'Email', key: 'email' },
  { label: 'Phone Number', key: 'phone_number' },
  { label: 'Payout Mode', key: 'payout_mode' },
  { label: 'Payment Links Count', key: 'payment_links_count' },
  { label: 'Total Transactions', key: 'total_transactions_count' },
  { label: 'Completed Volume (GHS)', key: 'completed_gmv_ghs' },
  { label: 'Wallet Balance (GHS)', key: 'wallet_balance_ghs' },
  { label: 'Date Joined', key: 'created_at' },
];

const buyerExportHeaders: ExportColumn[] = [
  { label: 'Buyer Phone', key: 'buyer_phone' },
  { label: 'Buyer Name', key: 'buyer_name' },
  { label: 'Buyer Email', key: 'buyer_email' },
  { label: 'Total Orders', key: 'total_orders' },
  { label: 'Active Escrow Orders', key: 'active_escrow_orders' },
  { label: 'Disputed Orders', key: 'disputed_orders' },
  { label: 'Completed Orders', key: 'completed_orders' },
  { label: 'Total Spent (GHS)', key: 'total_spent_ghs' },
  { label: 'Last Order Date', key: 'last_order_at' },
];

const adInvoicesExportHeaders: ExportColumn[] = [
  { label: 'Invoice Number', key: 'invoice_number' },
  { label: 'Date Created', key: 'created_at' },
  { label: 'Seller Username', key: 'seller_username' },
  { label: 'Seller Email', key: 'seller_email' },
  { label: 'Seller Phone', key: 'seller_phone' },
  { label: 'Duration (Days)', key: 'duration_days' },
  { label: 'Amount Paid (GHS)', key: 'amount_ghs' },
  { label: 'Payment Method', key: 'payment_method' },
  { label: 'Reference Code', key: 'reference_code' },
  { label: 'Active From', key: 'advertised_from' },
  { label: 'Active Until', key: 'advertised_until' },
];

type AdminTab = 'OVERVIEW' | 'TRANSACTIONS' | 'DISPUTES' | 'NOTIFICATIONS' | 'APPEALS' | 'VERIFICATIONS' | 'FUNDS' | 'SELLERS' | 'BUYERS' | 'BROADCAST' | 'AD_INVOICES' | 'SETTINGS' | 'STAFF' | 'ARBITER_PAYOUTS' | 'PROMOTIONS';

interface ShopAdInvoiceAdminRecord {
  id: string;
  invoice_number: string;
  seller_id: string;
  seller_username: string;
  seller_email: string;
  seller_phone: string;
  duration_days: number;
  amount_ghs: number;
  payment_method: string;
  reference_code: string;
  advertised_from: string;
  advertised_until: string;
  created_at: string;
}

interface SellerVerificationRecord {
  id: string;
  username: string;
  email: string;
  phone_number: string;
  shop_name: string;
  shop_description: string;
  shop_categories: string[];
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'UNSUBMITTED';
  national_id_number: string;
  national_id_photo_url: string;
  business_license_photo_url: string;
  verification_rejection_reason: string;
  verified_at?: string;
  joined_at: string;
}

interface AccountsSummary {
  system_bank_asset_ghs: number;
  buyer_escrow_deposit_ghs: number;
  seller_wallets_liabilities_ghs: number;
  platform_revenue_ghs: number;
  paystack_expense_ghs: number;
  net_platform_profit_ghs: number;
  total_assets_ghs: number;
  total_liabilities_ghs: number;
  is_ledger_balanced: boolean;
}

interface AccountRecord {
  id: string;
  name: string;
  account_type: 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE';
  balance: number;
  user_username?: string;
  user_id?: string;
}

interface LedgerEntryRecord {
  id: string;
  reference_id: string;
  entry_type: string;
  debit_account_name: string;
  debit_account_type: string;
  credit_account_name: string;
  credit_account_type: string;
  amount_ghs: number;
  timestamp: string;
}

interface PlatformSettings {
  active_payment_gateway: string;
  primary_payment_gateway?: string;
  secondary_payment_gateway?: string | null;
  tertiary_payment_gateway?: string | null;
  gateway_failover_enabled?: boolean;
  enabled_delivery_methods: string[];
  enabled_carriers: string[];
  shipping_timeout_days?: number;
  auto_delivery_hours?: number;
  return_dispatch_days?: number;
  return_auto_refund_hours?: number;
  otp_reveal_delay_hours?: number;
  inspection_tier1_threshold?: number;
  inspection_tier1_hours?: number;
  inspection_tier2_threshold?: number;
  inspection_tier2_hours?: number;
  inspection_tier3_hours?: number;
  seller_rating_warning_threshold?: number;
  seller_rating_suspension_threshold?: number;
  dispute_min_sample_size?: number;
  dispute_alert_threshold?: number;
  dispute_warning_threshold?: number;
  dispute_suspension_threshold?: number;
  dispute_retraction_release_hours?: number;
  dispatch_expiry_warning_threshold?: number;
  dispatch_expiry_suspension_threshold?: number;
  unpaid_auto_archive_days?: number;
  arbiter_fee_per_dispute?: number;
  arbiter_escalation_hours?: number;
  buyer_instant_cancel_window_hours?: number;
  seller_cancel_response_window_hours?: number;
  cancellation_dispatch_grace_minutes?: number;
  cancellation_payout_hold_minutes?: number;
  cancellation_payout_hold_hours?: number;
  buyer_monthly_cancel_limit?: number;
  payout_transfer_fee_percent?: number;
  payout_transfer_fee_ghs?: number;
  gateway_processing_fee_percent?: number;
  provider_fee_rates?: Record<string, {
    collection_fee_percent: number;
    payout_fee_percent: number;
    flat_payout_fee_ghs: number;
  }>;
  django_admin_url?: string;
  django_admin_full_url?: string;
  promotions_active?: boolean;
  promotions_expires_at?: string | null;
  buyer_reward_rate_percent?: number;
  buyer_credit_validity_days?: number;
  seller_reward_per_completed_order_ghs?: number;
  seller_credit_validity_days?: number;
  max_promo_discount_cap_ghs?: number;
  site_banner_enabled?: boolean;
  site_banner_badge?: string;
  site_banner_message?: string;
  site_banner_color?: string;
}


export const AdminDashboardView: React.FC = () => {
  const queryClient = useQueryClient();
  const modal = useModal();
  const { user } = useAuthStore();
  const roleDetails = getRoleDetails(user);
  const isSuperUser = Boolean(user?.is_superuser);
  const userRole = (user?.role || (isSuperUser ? 'ADMIN' : roleDetails.key)).toUpperCase();
  const isAdminManager = isSuperUser || userRole === 'ADMIN' || userRole === 'MANAGER';
  const isArbiter = isSuperUser || userRole === 'ARBITER' || isAdminManager;
  const isCompliance = isSuperUser || userRole === 'COMPLIANCE_OFFICER' || isAdminManager;
  const isFinance = isSuperUser || userRole === 'FINANCE_ADMIN' || isAdminManager;
  const isSupport = isSuperUser || userRole === 'SUPPORT_AGENT' || isAdminManager;

  useEffect(() => {
    if (user && user.is_superuser === undefined) {
      apiClient.get('/profile/').then((res: any) => {
        const data = res.data;
        useAuthStore.getState().login(useAuthStore.getState().token || '', {
          id: data.id,
          role: data.role || user?.role || (data.is_staff || data.is_superuser ? 'ADMIN' : 'SELLER'),
          email: data.email || '',
          name: data.username || data.first_name,
          username: data.username,
          is_superuser: Boolean(data.is_superuser),
          is_staff: Boolean(data.is_staff)
        });
      }).catch(() => {});
    }
  }, [user]);

  const [activeTab, setActiveTab] = useState<AdminTab>('OVERVIEW');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  useEffect(() => {
    if (!isAdminManager && !isSuperUser && activeTab === 'SETTINGS') {
      setActiveTab('TRANSACTIONS');
    }
    if (!isAdminManager && activeTab === 'STAFF') {
      setActiveTab('OVERVIEW');
    }
    if (!isAdminManager && !isFinance && activeTab === 'PROMOTIONS') {
      setActiveTab('OVERVIEW');
    }
  }, [isSuperUser, isAdminManager, isFinance, activeTab]);

  // Platform Settings State
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>({
    active_payment_gateway: 'PAYSTACK',
    primary_payment_gateway: 'PAYSTACK',
    secondary_payment_gateway: 'APPSNMOBILE',
    tertiary_payment_gateway: 'HUBTEL',
    gateway_failover_enabled: true,
    enabled_delivery_methods: ['COURIER_API', 'INFORMAL_BUS'],
    enabled_carriers: ['DHL', 'FEDEX', 'UPS', 'EMS', 'SPEEDAF', 'OTHERS'],
    shipping_timeout_days: 4,
    auto_delivery_hours: 48,
    return_dispatch_days: 3,
    return_auto_refund_hours: 48,
    inspection_tier1_threshold: 2000,
    inspection_tier1_hours: 24,
    inspection_tier2_threshold: 10000,
    inspection_tier2_hours: 48,
    inspection_tier3_hours: 72,
    seller_rating_warning_threshold: 3.0,
    seller_rating_suspension_threshold: 2.0,
    dispute_min_sample_size: 5,
    dispute_alert_threshold: 20.0,
    dispute_warning_threshold: 30.0,
    dispute_suspension_threshold: 40.0,
    dispute_retraction_release_hours: 24,
    dispatch_expiry_warning_threshold: 20.0,
    dispatch_expiry_suspension_threshold: 35.0,
    django_admin_url: import.meta.env.DEV ? 'hendaxis-secure-portal-9472/' : 'secure-portal-2011/',
  });


  const getBackendBaseUrl = (): string => {
    // 1. Explicitly configured backend URL from environment
    if (import.meta.env.VITE_BACKEND_URL) {
      return import.meta.env.VITE_BACKEND_URL;
    }
    // 2. If VITE_API_URL is an absolute URL (e.g. https://api.hendaxis.com/api/v1), extract its origin
    const apiUrl = import.meta.env.VITE_API_URL;
    if (apiUrl && /^https?:\/\//i.test(apiUrl)) {
      try {
        return new URL(apiUrl).origin;
      } catch {
        // fallback
      }
    }
    // 3. Localhost development check:
    // Standardize to http://127.0.0.1:8000 when running locally on dev server port (e.g. 5173)
    const isLocalhost = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    if ((import.meta.env.DEV || isLocalhost) && typeof window !== 'undefined' && window.location.port !== '8000') {
      return 'http://127.0.0.1:8000';
    }
    // 4. In production (e.g. trust.hendaxis.com), use the current browser site origin
    return typeof window !== 'undefined' ? window.location.origin : '';
  };

  const adminPath = platformSettings?.django_admin_url ? platformSettings.django_admin_url.replace(/^\/+/, '') : (import.meta.env.DEV ? 'hendaxis-secure-portal-9472/' : 'secure-portal-2011/');
  const backendBaseUrl = getBackendBaseUrl();
  const rawAdminFullUrl = platformSettings?.django_admin_full_url || `${backendBaseUrl.replace(/\/+$/, '')}/${adminPath}`;
  // Ensure in local development that 127.0.0.1:8000 is consistently used over localhost:8000
  const isLocalDev = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || import.meta.env.DEV);
  const djangoAdminFullUrl = isLocalDev && rawAdminFullUrl.startsWith('http://localhost:8000')
    ? rawAdminFullUrl.replace('http://localhost:8000', 'http://127.0.0.1:8000')
    : rawAdminFullUrl;

  const [loadingSettings, setLoadingSettings] = useState(false);
  const [settingsSaveMsg, setSettingsSaveMsg] = useState('');

  const fetchSettings = async () => {
    try {
      setLoadingSettings(true);
      const res = await apiClient.get('/escrow/admin/settings');
      setPlatformSettings(res.data);
    } catch {
      try {
        const publicRes = await apiClient.get('/escrow/public-settings');
        setPlatformSettings(prev => ({ ...prev, ...publicRes.data }));
      } catch {
        console.error("Failed to load platform settings");
      }
    } finally {
      setLoadingSettings(false);
    }
  };

  useEffect(() => {
    fetchSettings();
  }, []);

  const handleUpdateSettings = async (updates: Partial<PlatformSettings>) => {
    setSettingsSaveMsg('');
    const newSettings = { ...platformSettings, ...updates };
    setPlatformSettings(newSettings);
    try {
      const res = await apiClient.post('/escrow/admin/settings', updates);
      setPlatformSettings(res.data);
      queryClient.invalidateQueries({ queryKey: ['public-platform-settings'] });
      setSettingsSaveMsg('System settings updated successfully!');
      setTimeout(() => setSettingsSaveMsg(''), 3000);
    } catch (err: any) {
      setSettingsSaveMsg(err.response?.data?.detail || 'Failed to update settings.');
    }
  };

  // Gateway switch confirmation with editable provider fee rates
  const DEFAULT_PROVIDER_RATES: Record<string, { collection_fee_percent: number; payout_fee_percent: number; flat_payout_fee_ghs: number }> = {
    PAYSTACK: { collection_fee_percent: 1.95, payout_fee_percent: 1.95, flat_payout_fee_ghs: 0.0 },
    APPSNMOBILE: { collection_fee_percent: 1.50, payout_fee_percent: 1.00, flat_payout_fee_ghs: 0.0 },
    HUBTEL: { collection_fee_percent: 1.95, payout_fee_percent: 1.50, flat_payout_fee_ghs: 0.0 },
  };

  const getGatewayRates = (gwId: string) => {
    const saved = platformSettings.provider_fee_rates?.[gwId];
    const defaults = DEFAULT_PROVIDER_RATES[gwId] || { collection_fee_percent: 1.95, payout_fee_percent: 1.95, flat_payout_fee_ghs: 0.0 };
    if (gwId === platformSettings.active_payment_gateway) {
      return {
        collection_fee_percent: platformSettings.gateway_processing_fee_percent ?? saved?.collection_fee_percent ?? defaults.collection_fee_percent,
        payout_fee_percent: platformSettings.payout_transfer_fee_percent ?? saved?.payout_fee_percent ?? defaults.payout_fee_percent,
        flat_payout_fee_ghs: platformSettings.payout_transfer_fee_ghs ?? saved?.flat_payout_fee_ghs ?? defaults.flat_payout_fee_ghs,
      };
    }
    return {
      collection_fee_percent: saved?.collection_fee_percent ?? defaults.collection_fee_percent,
      payout_fee_percent: saved?.payout_fee_percent ?? defaults.payout_fee_percent,
      flat_payout_fee_ghs: saved?.flat_payout_fee_ghs ?? defaults.flat_payout_fee_ghs,
    };
  };

  const [gatewayConfirm, setGatewayConfirm] = useState<{
    pending: string;
    collection_fee_percent: number;
    payout_fee_percent: number;
    flat_payout_fee_ghs: number;
  } | null>(null);

  const handleGatewaySwitch = (gwId: string) => {
    if (gwId === platformSettings.active_payment_gateway) return;
    const targetRates = getGatewayRates(gwId);
    setGatewayConfirm({
      pending: gwId,
      collection_fee_percent: targetRates.collection_fee_percent,
      payout_fee_percent: targetRates.payout_fee_percent,
      flat_payout_fee_ghs: targetRates.flat_payout_fee_ghs,
    });
  };

  const confirmGatewaySwitch = async () => {
    if (!gatewayConfirm) return;
    const updatedProviderRates = {
      ...(platformSettings.provider_fee_rates || DEFAULT_PROVIDER_RATES),
      [gatewayConfirm.pending]: {
        collection_fee_percent: gatewayConfirm.collection_fee_percent,
        payout_fee_percent: gatewayConfirm.payout_fee_percent,
        flat_payout_fee_ghs: gatewayConfirm.flat_payout_fee_ghs,
      },
    };
    await handleUpdateSettings({
      active_payment_gateway: gatewayConfirm.pending,
      primary_payment_gateway: gatewayConfirm.pending,
      gateway_processing_fee_percent: gatewayConfirm.collection_fee_percent,
      payout_transfer_fee_percent: gatewayConfirm.payout_fee_percent,
      payout_transfer_fee_ghs: gatewayConfirm.flat_payout_fee_ghs,
      provider_fee_rates: updatedProviderRates,
    });
    setGatewayConfirm(null);
  };


  // Verifications State
  const [verifications, setVerifications] = useState<SellerVerificationRecord[]>([]);
  const [loadingVerifs, setLoadingVerifs] = useState(false);
  const [rejectUserId, setRejectUserId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [isActioningVerif, setIsActioningVerif] = useState(false);

  const fetchVerifications = async () => {
    try {
      setLoadingVerifs(true);
      const res = await apiClient.get('/admin/verifications');
      setVerifications(res.data);
    } catch {
      console.error("Failed to fetch verifications");
    } finally {
      setLoadingVerifs(false);
    }
  };

  // Ad Invoices State
  const [adInvoices, setAdInvoices] = useState<ShopAdInvoiceAdminRecord[]>([]);
  const [adInvoicesCount, setAdInvoicesCount] = useState(0);
  const [adInvoicesSearch, setAdInvoicesSearch] = useState('');
  const [loadingAdInvoices, setLoadingAdInvoices] = useState(false);
  const [resendingEmailId, setResendingEmailId] = useState<string | null>(null);
  const [resendEmailMsg, setResendEmailMsg] = useState<{ id: string; text: string; error?: boolean } | null>(null);

  const fetchAdInvoices = async () => {
    try {
      setLoadingAdInvoices(true);
      const params = new URLSearchParams();
      if (adInvoicesSearch.trim()) params.append('search', adInvoicesSearch.trim());
      const res = await apiClient.get(`/admin/ad-invoices?${params.toString()}`);
      setAdInvoices(res.data.items || []);
      setAdInvoicesCount(res.data.total_count || 0);
    } catch {
      console.error('Failed to load ad invoices');
    } finally {
      setLoadingAdInvoices(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'AD_INVOICES') {
      fetchAdInvoices();
    }
  }, [activeTab, adInvoicesSearch]);

  const handleResendAdInvoiceEmail = async (invoiceId: string) => {
    setResendingEmailId(invoiceId);
    setResendEmailMsg(null);
    try {
      const res = await apiClient.post(`/admin/ad-invoices/${invoiceId}/resend-email`);
      setResendEmailMsg({ id: invoiceId, text: res.data.message || 'Invoice email resent successfully.' });
    } catch (err: any) {
      setResendEmailMsg({
        id: invoiceId,
        text: err.response?.data?.message || err.response?.data?.detail || 'Failed to resend invoice email.',
        error: true
      });
    } finally {
      setResendingEmailId(null);
    }
  };

  const handleAdvanceStatus = async (targetStatus: string) => {
    if (!selectedTxnId) return;
    try {
      await apiClient.post(`/escrow/admin/transactions/${selectedTxnId}/advance-status`, { target_status: targetStatus });
      refetchMetrics();
      refetchTxns();
      refetchDetail();
    } catch (err: any) {
      await modal.alert({
        title: 'Status Update Failed',
        message: err.response?.data?.detail || 'Failed to advance status.',
        type: 'danger',
        icon: 'alert'
      });
    }
  };

  const handleApproveVerification = async (userId: string) => {
    setIsActioningVerif(true);
    try {
      await apiClient.post(`/admin/verifications/${userId}/approve`);
      await modal.alert({
        title: 'Seller Approved',
        message: 'Seller verification approved! Verified badge granted.',
        type: 'success',
        icon: 'check'
      });
      fetchVerifications();
    } catch (err: any) {
      await modal.alert({
        title: 'Approval Failed',
        message: err.response?.data?.message || 'Failed to approve verification.',
        type: 'danger',
        icon: 'alert'
      });
    } finally {
      setIsActioningVerif(false);
    }
  };

  const handleAutoVerifyVerification = async (userId: string) => {
    setIsActioningVerif(true);
    try {
      const res = await apiClient.post(`/admin/verifications/${userId}/auto-verify`);
      await modal.alert({
        title: 'Auto-Verification Result',
        message: res.data.message || 'Auto-verification check completed.',
        type: 'blue',
        icon: 'shield'
      });
      fetchVerifications();
    } catch (err: any) {
      await modal.alert({
        title: 'Auto-Verification Error',
        message: err.response?.data?.message || err.response?.data?.detail || 'Auto-verification check failed.',
        type: 'danger',
        icon: 'alert'
      });
    } finally {
      setIsActioningVerif(false);
    }
  };

  const handleRejectVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectUserId) return;
    setIsActioningVerif(true);
    try {
      await apiClient.post(`/admin/verifications/${rejectUserId}/reject`, { reason: rejectReason });
      await modal.alert({
        title: 'Verification Rejected',
        message: 'Seller verification application has been marked as rejected.',
        type: 'warning',
        icon: 'alert'
      });
      setRejectUserId(null);
      setRejectReason('');
      fetchVerifications();
    } catch (err: any) {
      await modal.alert({
        title: 'Rejection Failed',
        message: err.response?.data?.message || 'Failed to reject verification.',
        type: 'danger',
        icon: 'alert'
      });
    } finally {
      setIsActioningVerif(false);
    }
  };

  useEffect(() => {
    fetchVerifications();
  }, []);

  // Platform Funds & Ledger Audit State
  const [fundsSummary, setFundsSummary] = useState<AccountsSummary | null>(null);
  const [accountsList, setAccountsList] = useState<AccountRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryRecord[]>([]);
  const [ledgerTotalCount, setLedgerTotalCount] = useState(0);
  const [ledgerTotalVolume, setLedgerTotalVolume] = useState(0);
  const [loadingFunds, setLoadingFunds] = useState(false);

  // Filters for Ledger Audit
  const [entryTypeFilter, setEntryTypeFilter] = useState('ALL');
  const [accountTypeFilter, setAccountTypeFilter] = useState('ALL');
  const [accountIdFilter, setAccountIdFilter] = useState('');
  const [startDateFilter, setStartDateFilter] = useState('');
  const [endDateFilter, setEndDateFilter] = useState('');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerSortBy, setLedgerSortBy] = useState('timestamp');
  const [ledgerOrder, setLedgerOrder] = useState('desc');

  const fetchFundsAccounts = async () => {
    try {
      const res = await apiClient.get('/admin/funds/accounts');
      setFundsSummary(res.data.summary);
      setAccountsList(res.data.accounts);
    } catch {
      console.error("Failed to fetch funds accounts");
    }
  };

  const fetchLedgerEntries = async () => {
    try {
      setLoadingFunds(true);
      const params: any = {
        entry_type: entryTypeFilter,
        account_type: accountTypeFilter,
        account_id: accountIdFilter,
        start_date: startDateFilter,
        end_date: endDateFilter,
        search: ledgerSearch,
        sort_by: ledgerSortBy,
        order: ledgerOrder,
        limit: 100,
      };
      const res = await apiClient.get('/admin/funds/ledger', { params });
      setLedgerEntries(res.data.items);
      setLedgerTotalCount(res.data.total_count);
      setLedgerTotalVolume(res.data.total_volume_ghs);
    } catch {
      console.error("Failed to fetch ledger entries");
    } finally {
      setLoadingFunds(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'FUNDS') {
      fetchFundsAccounts();
      fetchLedgerEntries();
    }
  }, [
    activeTab, entryTypeFilter, accountTypeFilter, accountIdFilter,
    startDateFilter, endDateFilter, ledgerSearch, ledgerSortBy, ledgerOrder
  ]);

  // Overview Queries
  const { data: metrics, refetch: refetchMetrics } = useAdminMetricsQuery();

  // Transactions State & Query
  const [txnStatus, setTxnStatus] = useState<string>('ALL');
  const [txnSearch, setTxnSearch] = useState<string>('');
  const [selectedTxnId, setSelectedTxnId] = useState<string | null>(null);
  const { data: txnsData, isLoading: txnsLoading, refetch: refetchTxns } = useAdminTransactionsQuery(txnStatus, txnSearch);
  const { data: txnDetail, isLoading: detailLoading, refetch: refetchDetail } = useAdminTransactionDetailQuery(selectedTxnId);

  // Disputes Query & Mutation
  const { data: disputes, isLoading: disputesLoading, refetch: refetchDisputes } = useAdminDisputesQuery();
  const resolveMutation = useResolveDisputeMutation();
  const [resolvingTxnId, setResolvingTxnId] = useState<string | null>(null);
  const [resolveAction, setResolveAction] = useState<string>('RELEASE_TO_SELLER');
  const [adminNotes, setAdminNotes] = useState<string>('');
  const [resolveMsg, setResolveMsg] = useState<string>('');

  // Dispute Arbiter Assignment & Audit Trail State
  const [selectedDisputeAuditTxnId, setSelectedDisputeAuditTxnId] = useState<string | null>(null);
  const [assigningDispute, setAssigningDispute] = useState<any | null>(null);
  const [selectedArbiterId, setSelectedArbiterId] = useState<string>('');
  const [assignMsg, setAssignMsg] = useState<string>('');
  const assignArbiterMutation = useAssignDisputeArbiterMutation();
  const { data: staffList } = useAdminStaffQuery();
  const arbitersList = staffList?.filter(s => s.role === 'ARBITER' || s.role === 'ADMIN' || s.is_superuser) || [];

  // Partial Refund Breakdown States
  const [refundAmountGhs, setRefundAmountGhs] = useState<number>(0);
  const [sellerAmountGhs, setSellerAmountGhs] = useState<number>(0);
  const [platformFeeGhs, setPlatformFeeGhs] = useState<number>(0);
  const [managerPhotos, setManagerPhotos] = useState<string[]>([]);
  const [_isCompressingManagerPhotos, setIsCompressingManagerPhotos] = useState<boolean>(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [isExternalArbitration, setIsExternalArbitration] = useState<boolean>(false);
  const [externalOrderDocumentUrl, setExternalOrderDocumentUrl] = useState<string>('');

  // Arbiter Instruction Note State
  const [instructionTxn, setInstructionTxn] = useState<any | null>(null);
  const [instructionNotes, setInstructionNotes] = useState<string>('');
  const [instructionPhotos, setInstructionPhotos] = useState<string[]>([]);
  const [isCompressingInstructionPhotos, setIsCompressingInstructionPhotos] = useState<boolean>(false);
  const [instructionMsg, setInstructionMsg] = useState<string>('');
  const postInstructionMutation = usePostArbiterInstructionMutation();

  const handleInstructionPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (instructionPhotos.length + files.length > 5) {
      await modal.alert({
        title: 'Limit Exceeded',
        message: 'You can upload a maximum of 5 instruction photos.',
        type: 'warning',
        icon: 'alert'
      });
      return;
    }
    setIsCompressingInstructionPhotos(true);
    try {
      const compressedList: string[] = [];
      for (const file of files) {
        const webp = await compressImageToWebP(file);
        compressedList.push(webp);
      }
      setInstructionPhotos((prev: string[]) => [...prev, ...compressedList].slice(0, 5));
    } catch (err) {
      console.error("Failed to compress instruction photo:", err);
    } finally {
      setIsCompressingInstructionPhotos(false);
    }
  };

  const handlePostInstruction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instructionTxn) return;
    if (instructionNotes.trim().length < 5) {
      await modal.alert({
        title: 'Instruction Too Short',
        message: 'Please enter a note of at least 5 characters to provide clear instructions.',
        type: 'warning',
        icon: 'alert'
      });
      return;
    }
    try {
      await postInstructionMutation.mutateAsync({
        transaction_id: instructionTxn.id,
        instruction_notes: instructionNotes.trim(),
        photos: instructionPhotos,
      });
      setInstructionMsg("Instruction notice successfully posted to the dispute trail and dispatched to both parties.");
      setTimeout(() => {
        setInstructionTxn(null);
        setInstructionNotes('');
        setInstructionPhotos([]);
        setInstructionMsg('');
      }, 1200);
      refetchDisputes();
    } catch (err) {
      setInstructionMsg(`Error: ${getErrorMessage(err)}`);
    }
  };

  const handleManagerPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (managerPhotos.length + files.length > 5) {
      await modal.alert({
        title: 'Limit Exceeded',
        message: 'You can upload a maximum of 5 manager evidence photos.',
        type: 'warning',
        icon: 'alert'
      });
      return;
    }
    setIsCompressingManagerPhotos(true);
    try {
      const compressedList: string[] = [];
      for (const file of files) {
        const webp = await compressImageToWebP(file);
        compressedList.push(webp);
      }
      setManagerPhotos(prev => [...prev, ...compressedList].slice(0, 5));
    } catch (err) {
      console.error("Failed to compress manager photo:", err);
    } finally {
      setIsCompressingManagerPhotos(false);
    }
  };

  // Sellers State & Query
  const [sellerSearch, setSellerSearch] = useState<string>('');
  const [selectedSellerIdModal, setSelectedSellerIdModal] = useState<string | null>(null);
  const { data: sellers, isLoading: sellersLoading, refetch: refetchSellers } = useAdminSellersQuery(sellerSearch);

  const handleSuspendSeller = async (sellerId: string, username: string) => {
    const reason = prompt(`Enter reason for suspending seller @${username}:`, "Manual administrative suspension");
    if (reason === null) return;
    try {
      await apiClient.post(`/admin/sellers/${sellerId}/suspend`, { reason });
      await modal.alert({
        title: 'Seller Suspended',
        message: `Seller @${username} has been suspended successfully.`,
        type: 'warning',
        icon: 'shield'
      });
      refetchSellers();
    } catch (err: any) {
      await modal.alert({
        title: 'Suspension Failed',
        message: err.response?.data?.detail || 'Failed to suspend seller.',
        type: 'danger',
        icon: 'alert'
      });
    }
  };

  const handleReinstateSeller = async (sellerId: string, username: string) => {
    const confirmed = await modal.confirm({
      title: 'Reinstate Seller?',
      message: `Are you sure you want to reinstate seller @${username}?`,
      description: 'This will restore their ability to create payment links and receive escrow payouts.',
      confirmText: 'Reinstate Seller',
      cancelText: 'Cancel',
      type: 'success',
      icon: 'check'
    });
    if (!confirmed) return;
    try {
      await apiClient.post(`/admin/sellers/${sellerId}/reinstate`);
      await modal.alert({
        title: 'Seller Reinstated',
        message: `Seller @${username} has been reinstated successfully.`,
        type: 'success',
        icon: 'check'
      });
      refetchSellers();
    } catch (err: any) {
      await modal.alert({
        title: 'Reinstatement Failed',
        message: err.response?.data?.detail || 'Failed to reinstate seller.',
        type: 'danger',
        icon: 'alert'
      });
    }
  };

  // Buyers State & Query
  const [buyerSearch, setBuyerSearch] = useState<string>('');
  const [selectedBuyerModal, setSelectedBuyerModal] = useState<AdminBuyerTarget | null>(null);
  const { data: buyers, isLoading: buyersLoading } = useAdminBuyersQuery(buyerSearch);

  // Wire ESC key to dismiss any active modal dialog
  useEscapeKey(() => setGatewayConfirm(null), Boolean(gatewayConfirm));
  useEscapeKey(() => setSelectedTxnId(null), Boolean(selectedTxnId));
  useEscapeKey(() => setSelectedDisputeAuditTxnId(null), Boolean(selectedDisputeAuditTxnId));
  useEscapeKey(() => setAssigningDispute(null), Boolean(assigningDispute));
  useEscapeKey(() => { setRejectUserId(null); setRejectReason(''); }, Boolean(rejectUserId));
  useEscapeKey(() => setPreviewImage(null), Boolean(previewImage));
  useEscapeKey(() => setSelectedSellerIdModal(null), Boolean(selectedSellerIdModal));
  useEscapeKey(() => setSelectedBuyerModal(null), Boolean(selectedBuyerModal));

  // Broadcast Messaging State
  const [targetGroup, setTargetGroup] = useState<string>('ALL_USERS');
  const [channels, setChannels] = useState<string>('SMS');
  const [subject, setSubject] = useState<string>('Notice from HendAxis Trust');
  const [message, setMessage] = useState<string>('');
  const [customRecipients, setCustomRecipients] = useState<string>('');
  const broadcastMutation = useBroadcastMessageMutation();
  const [broadcastResult, setBroadcastResult] = useState<string>('');

  // Global Site Banner Studio State
  const [bannerEnabled, setBannerEnabled] = useState<boolean>(true);
  const [bannerBadge, setBannerBadge] = useState<string>('Testing Mode');
  const [bannerMessage, setBannerMessage] = useState<string>(
    'This site is currently under testing. Some features and listings may be for evaluation purposes.'
  );
  const [bannerColor, setBannerColor] = useState<string>('amber');
  const [savingBanner, setSavingBanner] = useState<boolean>(false);
  const [bannerSaveStatus, setBannerSaveStatus] = useState<string>('');

  useEffect(() => {
    if (platformSettings.site_banner_enabled !== undefined) {
      setBannerEnabled(Boolean(platformSettings.site_banner_enabled));
    }
    if (platformSettings.site_banner_badge !== undefined) {
      setBannerBadge(platformSettings.site_banner_badge);
    }
    if (platformSettings.site_banner_message !== undefined) {
      setBannerMessage(platformSettings.site_banner_message);
    }
    if (platformSettings.site_banner_color !== undefined) {
      setBannerColor(platformSettings.site_banner_color);
    }
  }, [
    platformSettings.site_banner_enabled,
    platformSettings.site_banner_badge,
    platformSettings.site_banner_message,
    platformSettings.site_banner_color,
  ]);

  const handleSaveSiteBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBanner(true);
    setBannerSaveStatus('');
    try {
      await handleUpdateSettings({
        site_banner_enabled: bannerEnabled,
        site_banner_badge: bannerBadge,
        site_banner_message: bannerMessage,
        site_banner_color: bannerColor,
      });
      setBannerSaveStatus('Site banner settings saved and published.');
      setTimeout(() => setBannerSaveStatus(''), 4000);
    } catch {
      setBannerSaveStatus('Failed to update site banner settings.');
    } finally {
      setSavingBanner(false);
    }
  };

  const { data: campaignsList, isLoading: campaignsLoading, refetch: refetchBroadcastCampaigns } = useAdminBroadcastCampaignsQuery();
  const cancelCampaignMutation = useCancelBroadcastCampaignMutation();

  const handleCancelCampaign = async (campaignId: string) => {
    const confirmed = await modal.confirm({
      title: 'Cancel Broadcast Campaign?',
      message: 'Are you sure you want to stop and cancel this broadcast campaign?',
      description: 'Any unsent queued messages will be permanently aborted.',
      confirmText: 'Stop Campaign',
      cancelText: 'Keep Running',
      type: 'danger',
      icon: 'trash'
    });
    if (!confirmed) {
      return;
    }
    try {
      const res = await cancelCampaignMutation.mutateAsync(campaignId);
      await modal.alert({
        title: 'Campaign Cancelled',
        message: res.message || 'Campaign was cancelled successfully.',
        type: 'blue',
        icon: 'info'
      });
      refetchBroadcastCampaigns();
    } catch (err: any) {
      await modal.alert({
        title: 'Cancellation Failed',
        message: err.response?.data?.message || err.response?.data?.detail || 'Failed to cancel campaign.',
        type: 'danger',
        icon: 'alert'
      });
    }
  };

  const activeDisputeTxn = disputes?.find((d: any) => d.id === resolvingTxnId);
  const totalPaidByBuyer = activeDisputeTxn?.total_amount_ghs || 0;
  const platformFeeGhsConst = activeDisputeTxn?.platform_fee_ghs || 0;
  const incurredShippingGhs = (activeDisputeTxn?.dispatched_at || activeDisputeTxn?.delivery_method) ? (activeDisputeTxn?.shipping_fee_ghs || 0) : 0;
  const maxNetPool = Math.max(0, totalPaidByBuyer - platformFeeGhsConst - incurredShippingGhs);
  
  const totalSplitSum = (Number(refundAmountGhs) || 0) + (Number(sellerAmountGhs) || 0) + (Number(platformFeeGhs) || 0);
  const isPartialOverLimit = totalSplitSum > totalPaidByBuyer;

  const handleResolveDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingTxnId) return;
    if (resolveAction === 'PARTIAL_REFUND_TO_BUYER' && isPartialOverLimit) {
      setResolveMsg(`The total allocated (GHS ${totalSplitSum.toFixed(2)}) cannot exceed the total amount paid by the buyer (GHS ${totalPaidByBuyer.toFixed(2)}).`);
      return;
    }
    if (isExternalArbitration && !externalOrderDocumentUrl.trim()) {
      setResolveMsg('For 3rd-party arbitration / court rulings, you must submit and upload the authentic written decision order.');
      return;
    }
    setResolveMsg('');
    try {
      const res = await resolveMutation.mutateAsync({
        transaction_id: resolvingTxnId,
        action: resolveAction,
        refund_amount_ghs: Number(refundAmountGhs) || 0,
        seller_amount_ghs: Number(sellerAmountGhs) || 0,
        platform_retained_fee_ghs: Number(platformFeeGhs) || 0,
        admin_notes: adminNotes,
        manager_photos: managerPhotos,
        is_external_arbitration: isExternalArbitration,
        external_order_document_url: externalOrderDocumentUrl.trim(),
      });
      setResolveMsg(res.message || 'Dispute resolved successfully.');
      setTimeout(() => {
        setResolvingTxnId(null);
        setResolveMsg('');
        setManagerPhotos([]);
        setIsExternalArbitration(false);
        setExternalOrderDocumentUrl('');
        refetchDisputes();
        refetchMetrics();
      }, 1500);
    } catch (err: any) {
      setResolveMsg(err.response?.data?.detail || 'Failed to resolve dispute.');
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setBroadcastResult('');
    try {
      const res = await broadcastMutation.mutateAsync({
        target_group: targetGroup,
        channels,
        subject,
        message,
        custom_recipients: customRecipients,
      });
      setBroadcastResult(res.message);
      setMessage('');
    } catch (err: any) {
      setBroadcastResult(getErrorMessage(err));
    }
  };

  // Suspension Appeals State & Queries
  const [appealFilterStatus, setAppealFilterStatus] = useState<string>('ALL');
  const { data: appealsData, refetch: refetchAppeals, isLoading: loadingAppeals } = useAdminAppealsQuery(appealFilterStatus);
  const reviewAppealMutation = useReviewAppealMutation();
  const [reviewingAppeal, setReviewingAppeal] = useState<SuspensionAppealItem | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [reviewAdminNotes, setReviewAdminNotes] = useState('');
  const [reviewMsg, setReviewMsg] = useState('');

  const handleReviewAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingAppeal) return;
    setReviewMsg('');
    try {
      const res = await reviewAppealMutation.mutateAsync({
        appealId: reviewingAppeal.id,
        decision: reviewDecision,
        admin_notes: reviewAdminNotes.trim(),
      });
      setReviewMsg(res.message || 'Appeal decision recorded successfully.');
      setTimeout(() => {
        setReviewingAppeal(null);
        setReviewAdminNotes('');
        setReviewMsg('');
        refetchAppeals();
        refetchMetrics();
      }, 1500);
    } catch (err: any) {
      setReviewMsg(err.response?.data?.detail || 'Failed to review appeal.');
    }
  };

  // Staff Notifications & Work Assignment State
  const [staffNotifications, setStaffNotifications] = useState<any[]>([]);
  const [staffNotificationsLoading, setStaffNotificationsLoading] = useState(false);
  const [staffTotalCount, setStaffTotalCount] = useState(0);
  const staffUnreadCount = useNotificationStore(s => s.unreadCount);
  const setStaffUnreadCount = useNotificationStore(s => s.setUnreadCount);
  const [staffTaskFilter, setStaffTaskFilter] = useState<'ALL' | 'DISPUTES' | 'VERIFICATIONS' | 'APPEALS' | 'ROLES'>('ALL');
  const [staffStatusFilter, setStaffStatusFilter] = useState<'ALL' | 'UNREAD' | 'READ'>('ALL');
  const [staffSearch, setStaffSearch] = useState('');
  const [staffActionLoadingId, setStaffActionLoadingId] = useState<string | null>(null);

  const fetchStaffNotifications = async () => {
    setStaffNotificationsLoading(true);
    try {
      const params = new URLSearchParams();
      params.append('limit', '50');
      if (staffStatusFilter === 'UNREAD') {
        params.append('unread_only', 'true');
      }
      if (staffSearch.trim()) {
        params.append('search', staffSearch.trim());
      }
      const res = await apiClient.get(`/notifications/?${params.toString()}`);
      setStaffNotifications(res.data?.items || []);
      setStaffTotalCount(res.data?.total_count || 0);
      if (typeof res.data?.unread_count === 'number') {
        setStaffUnreadCount(res.data.unread_count);
      }
    } catch (err) {
      console.error('Failed to load staff notifications', err);
    } finally {
      setStaffNotificationsLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'NOTIFICATIONS') {
      fetchStaffNotifications();
    }
  }, [activeTab, staffStatusFilter, staffSearch]);

  const handleStaffMarkAllRead = async () => {
    try {
      await apiClient.post('/notifications/mark-all-read');
      setStaffNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
      setStaffUnreadCount(0);
      modal.alert({
        title: 'Alerts Marked as Read',
        message: 'All your staff task notifications have been marked as read.',
        type: 'success',
        icon: 'check',
      });
    } catch {
      // ignore
    }
  };

  const handleStaffClearRead = async () => {
    const confirmed = await modal.confirm({
      title: 'Clear Read Notifications',
      message: 'Are you sure you want to remove all read notification alerts?',
      confirmText: 'Clear Read',
      type: 'orange',
      icon: 'trash',
    });
    if (!confirmed) return;
    try {
      await apiClient.delete('/notifications/clear-read');
      fetchStaffNotifications();
      modal.alert({
        title: 'Notifications Cleared',
        message: 'All read notification alerts have been cleared.',
        type: 'success',
        icon: 'check',
      });
    } catch {
      // ignore
    }
  };

  const handleStaffToggleRead = async (item: any, e: React.MouseEvent) => {
    e.stopPropagation();
    setStaffActionLoadingId(item.id);
    try {
      const res = await apiClient.patch(`/notifications/${item.id}/toggle-read`);
      const newReadState = !item.is_read;
      setStaffNotifications(prev =>
        prev.map(n => (n.id === item.id ? { ...n, is_read: newReadState } : n))
      );
      if (typeof res.data?.unread_count === 'number') {
        setStaffUnreadCount(res.data.unread_count);
      } else {
        setStaffUnreadCount(prev => (newReadState ? Math.max(0, prev - 1) : prev + 1));
      }
    } catch {
      // ignore
    } finally {
      setStaffActionLoadingId(null);
    }
  };

  const handleStaffNotificationClick = (item: any) => {
    const taskType = item.metadata?.task_type || '';
    const metadata = item.metadata || {};

    if (!item.is_read) {
      apiClient.patch(`/notifications/${item.id}/read`).catch(() => {});
      setStaffNotifications(prev => prev.map(n => n.id === item.id ? { ...n, is_read: true } : n));
      setStaffUnreadCount(prev => Math.max(0, prev - 1));
    }

    if (taskType === 'DISPUTE_ASSIGNMENT' || taskType === 'ARBITER_ESCALATION') {
      setActiveTab('DISPUTES');
      if (metadata.paystack_reference) {
        setTxnSearch(metadata.paystack_reference);
      }
      return;
    }

    if (taskType === 'KYC_VERIFICATION') {
      setActiveTab('VERIFICATIONS');
      return;
    }

    if (taskType === 'SUSPENSION_APPEAL') {
      setActiveTab('APPEALS');
      return;
    }

    if (taskType === 'STAFF_ROLE_ASSIGNMENT') {
      setActiveTab('STAFF');
      return;
    }

    if (item.action_url) {
      if (item.action_url.includes('tab=disputes')) {
        setActiveTab('DISPUTES');
      } else if (item.action_url.includes('tab=verifications')) {
        setActiveTab('VERIFICATIONS');
      } else if (item.action_url.includes('tab=appeals')) {
        setActiveTab('APPEALS');
      }
    }
  };

  interface NavItem {
    id: AdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    alert?: boolean;
    visible: boolean;
  }

  interface NavGroup {
    category: string;
    items: NavItem[];
  }

  const navGroups: NavGroup[] = [
    {
      category: 'Operations',
      items: [
        { id: 'OVERVIEW', label: 'Overview & Metrics', icon: BarChart3, visible: true },
        { id: 'NOTIFICATIONS', label: 'Staff Task Alerts', icon: Bell, badge: staffUnreadCount || undefined, alert: (staffUnreadCount || 0) > 0, visible: true },
        { id: 'TRANSACTIONS', label: 'Transactions', icon: Package, badge: txnsData?.total_count, visible: true },
        { id: 'DISPUTES', label: 'Disputes Center', icon: ShieldAlert, badge: metrics?.active_disputes, alert: (metrics?.active_disputes || 0) > 0, visible: isArbiter || isCompliance || isAdminManager || isSupport },
        { id: 'APPEALS', label: 'Suspension Appeals', icon: ShieldAlert, badge: appealsData?.filter(a => a.status === 'PENDING').length, alert: (appealsData?.filter(a => a.status === 'PENDING').length || 0) > 0, visible: isCompliance || isAdminManager },
        { id: 'VERIFICATIONS', label: 'Seller Verifications', icon: FileCheck, badge: verifications.filter(v => v.verification_status === 'PENDING').length, alert: verifications.filter(v => v.verification_status === 'PENDING').length > 0, visible: isCompliance || isAdminManager },
      ]
    },
    {
      category: 'Finance & Ledger',
      items: [
        { id: 'FUNDS', label: 'Platform Funds & Ledger', icon: DollarSign, badge: fundsSummary ? `GHS ${fundsSummary.system_bank_asset_ghs.toLocaleString()}` : undefined, visible: isFinance || isAdminManager },
        { id: 'ARBITER_PAYOUTS', label: 'Arbiter Compensation', icon: Coins, visible: isArbiter || isFinance || isAdminManager },
        { id: 'AD_INVOICES', label: 'Ad Invoices', icon: Zap, badge: adInvoicesCount || undefined, visible: isFinance || isAdminManager },
      ]
    },
    {
      category: 'Users & Community',
      items: [
        { id: 'SELLERS', label: 'Sellers Directory', icon: Users, visible: isCompliance || isAdminManager || isSupport },
        { id: 'BUYERS', label: 'Buyer Registry', icon: PhoneCall, visible: isCompliance || isAdminManager || isSupport },
        { id: 'BROADCAST', label: 'Broadcast Studio', icon: Send, visible: isAdminManager || isSupport },
      ]
    },
    {
      category: 'System & Config',
      items: [
        { id: 'PROMOTIONS', label: 'Promotions & Rewards', icon: Gift, badge: platformSettings.promotions_active ? 'Active' : undefined, visible: isAdminManager || isFinance },
        { id: 'STAFF', label: 'Staff & Roles', icon: UserCog, badge: staffList?.length || undefined, visible: isAdminManager },
        { id: 'SETTINGS', label: 'Platform Settings', icon: Layers, visible: isAdminManager || isSuperUser },
      ]
    }
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans transition-colors flex flex-col">
      {/* ─── STICKY TOP HEADER ────────────────────────────────────────────── */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 shadow-sm transition-colors">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {/* Mobile menu toggle */}
            <button
              onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
              className="lg:hidden p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
              aria-label="Toggle navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Desktop collapse toggle */}
            <button
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              className="hidden lg:flex p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
              title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {isSidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>

            <div>
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1 text-[10px] sm:text-xs font-extrabold px-2.5 py-0.5 rounded-full border uppercase tracking-wider ${roleDetails.badgeClass}`}>
                  <Shield className="h-3 w-3" />
                  {roleDetails.label}
                </span>
                <span className="text-slate-400 text-xs hidden sm:inline">{roleDetails.portalTitle}</span>
              </div>
              <h1 className="text-base sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                HendAxis Trust <span className="text-blue-600 dark:text-blue-400">{roleDetails.shortLabel}</span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Logged in Staff Identity Card */}
            <div className="hidden sm:flex items-center gap-2.5 pl-2 pr-2 border-r border-slate-200 dark:border-slate-800">
              <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-sm">
                {(user?.name || user?.username || 'S')[0].toUpperCase()}
              </div>
              <div className="text-left leading-tight hidden md:block">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[130px]">
                  {user?.name || user?.username || 'Staff'}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate font-semibold">
                  {roleDetails.label}
                </p>
              </div>
            </div>

            <NotificationDropdown />

            <button 
              onClick={() => { refetchMetrics(); refetchTxns(); refetchDisputes(); fetchStaffNotifications(); }}
              className="flex items-center justify-center gap-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold transition shadow-sm cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden sm:inline">Refresh Data</span>
            </button>
            {isSuperUser && (
              <a
                href={djangoAdminFullUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 bg-amber-50 dark:bg-amber-600/20 hover:bg-amber-100 dark:hover:bg-amber-600/30 text-amber-800 dark:text-amber-300 px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-500/30 text-xs sm:text-sm font-semibold transition shadow-sm cursor-pointer"
                title="Open native Django backend database administration panel"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span className="hidden md:inline">Django Database Admin ↗</span>
                <span className="md:hidden">Django DB ↗</span>
              </a>
            )}
          </div>
        </div>
      </header>

      {/* ─── MAIN LAYOUT WITH SIDEBAR + CONTENT ───────────────────────────── */}
      <div className="flex-1 flex min-w-0">
        {/* Mobile Navigation Drawer Backdrop */}
        {mobileSidebarOpen && (
          <div 
            onClick={() => setMobileSidebarOpen(false)}
            className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden transition-opacity"
          />
        )}

        {/* Sidebar Navigation */}
        <aside className={`
          fixed lg:sticky top-[57px] sm:top-[61px] h-[calc(100vh-57px)] sm:h-[calc(100vh-61px)] z-40 lg:z-20
          bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between
          transition-all duration-300 shadow-xl lg:shadow-none
          ${mobileSidebarOpen ? 'translate-x-0 w-72' : '-translate-x-full lg:translate-x-0'}
          ${isSidebarCollapsed ? 'lg:w-20' : 'lg:w-68'}
        `}>
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-6 scrollbar-thin">
            {navGroups.map((group, groupIdx) => {
              const visibleItems = group.items.filter(item => item.visible);
              if (visibleItems.length === 0) return null;

              return (
                <div key={groupIdx} className="space-y-1.5">
                  {!isSidebarCollapsed && (
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-3 py-1">
                      {group.category}
                    </div>
                  )}
                  {isSidebarCollapsed && (
                    <div className="w-full border-t border-slate-200 dark:border-slate-800 my-2" />
                  )}
                  <div className="space-y-1">
                    {visibleItems.map(item => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileSidebarOpen(false);
                          }}
                          title={isSidebarCollapsed ? item.label : undefined}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition group cursor-pointer ${
                            isActive
                              ? 'bg-blue-600 text-white shadow-md shadow-blue-500/25'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                          } ${isSidebarCollapsed ? 'justify-center px-2' : ''}`}
                        >
                          <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400 group-hover:text-blue-500'}`} />
                          {!isSidebarCollapsed && (
                            <span className="truncate flex-1 text-left">{item.label}</span>
                          )}
                          {!isSidebarCollapsed && item.badge !== undefined && (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : item.alert
                                  ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-500/40'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                            }`}>
                              {item.badge}
                            </span>
                          )}
                          {isSidebarCollapsed && item.alert && (
                            <span className="absolute top-2 right-2 w-2 h-2 bg-rose-500 rounded-full" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* User profile / session footer in sidebar */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
            <div className={`flex items-center gap-2.5 ${isSidebarCollapsed ? 'justify-center' : ''}`}>
              <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-sm">
                {(user?.name || user?.username || 'S')[0].toUpperCase()}
              </div>
              {!isSidebarCollapsed && (
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {user?.name || user?.username || 'Staff Member'}
                  </p>
                  <span className={`inline-flex items-center gap-1 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md border mt-0.5 ${roleDetails.badgeClass}`}>
                    <Shield className="h-2.5 w-2.5" />
                    {roleDetails.label}
                  </span>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* ─── MAIN CONTENT VIEWPORT ───────────────────────────────────────── */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">

        {/* ─── TAB 1: OVERVIEW & ANALYTICS ────────────────────────────────────── */}
        {activeTab === 'OVERVIEW' && (
          <div className="space-y-8">
            {/* Stat Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">Gross Volume (GMV)</span>
                  <div className="p-2.5 bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-xl"><TrendingUp className="h-5 w-5" /></div>
                </div>
                <p className="text-2xl font-black text-slate-900 dark:text-white mt-3">GHS {metrics?.gmv_ghs?.toLocaleString('en-US', { minimumFractionDigits: 2 }) || '0.00'}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Total settled merchandise volume</p>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">Platform Revenue</span>
                  <div className="p-2.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl"><DollarSign className="h-5 w-5" /></div>
                </div>
                <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-3">GHS {metrics?.platform_revenue_ghs?.toLocaleString('en-US', { minimumFractionDigits: 2 }) || '0.00'}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Accumulated platform fee ledger balance</p>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">Active Escrow Holds</span>
                  <div className="p-2.5 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-xl"><Lock className="h-5 w-5" /></div>
                </div>
                <p className="text-2xl font-black text-indigo-700 dark:text-indigo-300 mt-3">GHS {metrics?.active_escrow_liabilities_ghs?.toLocaleString('en-US', { minimumFractionDigits: 2 }) || '0.00'}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Current buyer funds in clearing account</p>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">Active Disputes</span>
                  <div className="p-2.5 bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl"><ShieldAlert className="h-5 w-5" /></div>
                </div>
                <p className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-3">{metrics?.active_disputes || 0}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Transactions frozen requiring manager action</p>
              </div>
            </div>

            {/* Platform Metrics Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Transaction State Breakdown */}
              <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                  <Layers className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                  Transaction Pipeline Breakdown
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {[
                    { key: 'AWAITING_PAYMENT', label: 'Awaiting Payment', color: 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700' },
                    { key: 'PAYMENT_RECEIVED', label: 'Awaiting Shipping', color: 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/20' },
                    { key: 'DELIVERY_IN_PROGRESS', label: 'Delivery in Progress', color: 'bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-500/20' },
                    { key: 'INSPECTION_PERIOD', label: 'Inspection Window', color: 'bg-purple-50 dark:bg-purple-500/10 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-500/20' },
                    { key: 'COMPLETED', label: 'Completed & Paid Out', color: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20' },
                    { key: 'DISPUTED', label: 'Disputed', color: 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-500/20' },
                    { key: 'REFUNDED', label: 'Refunded', color: 'bg-teal-50 dark:bg-teal-500/10 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-500/20' },
                  ].map(item => (
                    <div key={item.key} className={`p-4 rounded-xl ${item.color} flex flex-col justify-between`}>
                      <span className="text-xs font-semibold uppercase tracking-wider opacity-90">{item.label}</span>
                      <span className="text-2xl font-black mt-2">
                        {metrics?.transaction_counts?.[item.key] || 0}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Platform Health Quick Totals */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col justify-between">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                    <UserCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                    User Directory Totals
                  </h3>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                      <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">Registered Sellers</span>
                      <span className="text-lg font-black text-slate-900 dark:text-white">{metrics?.total_sellers || 0}</span>
                    </div>
                    <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                      <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">Unique Buyers</span>
                      <span className="text-lg font-black text-slate-900 dark:text-white">{metrics?.total_buyers || 0}</span>
                    </div>
                    <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                      <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">Total Lifecycle Orders</span>
                      <span className="text-lg font-black text-slate-900 dark:text-white">{metrics?.total_transactions || 0}</span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setActiveTab('BROADCAST')}
                  className="mt-6 w-full py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-sm"
                >
                  <Send className="h-4 w-4" />
                  Launch Broadcast Studio
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB 2: ALL TRANSACTIONS ────────────────────────────────────────── */}
        {activeTab === 'TRANSACTIONS' && (
          <div className="space-y-6">
            {/* Filters Bar */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-4 items-center justify-between shadow-sm">
              <div className="relative flex-1 w-full">
                <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400 dark:text-slate-500" />
                <input
                  type="text"
                  placeholder="Search Reference, Buyer Name, Buyer Phone, Seller, or Product..."
                  value={txnSearch}
                  onChange={e => setTxnSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center gap-3 w-full sm:w-auto">
                <Filter className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                <select
                  value={txnStatus}
                  onChange={e => setTxnStatus(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-200 text-sm font-semibold rounded-xl px-4 py-2.5 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">All States</option>
                  <option value="AWAITING_PAYMENT">Awaiting Payment</option>
                  <option value="PAYMENT_RECEIVED">Payment Received</option>
                  <option value="DELIVERY_IN_PROGRESS">Delivery In Progress</option>
                  <option value="INSPECTION_PERIOD">Inspection Period</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="DISPUTED">Disputed</option>
                  <option value="REFUNDED">Refunded</option>
                </select>
                <ExportButton
                  filename={`admin_transactions_${new Date().toISOString().split('T')[0]}`}
                  title="Admin Platform Transactions Audit Report"
                  headers={adminTxnExportHeaders}
                  data={txnsData?.items || []}
                  sheetName="Transactions"
                  label="Export Transactions"
                />
              </div>
            </div>

            {/* Transactions Datatable */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
                  <thead className="bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 font-mono uppercase text-xs border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-5 py-4">Reference</th>
                      <th className="px-5 py-4">Item & Seller</th>
                      <th className="px-5 py-4">Buyer Details</th>
                      <th className="px-5 py-4">Amount</th>
                      <th className="px-5 py-4">Status</th>
                      <th className="px-5 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                    {txnsLoading ? (
                      <tr>
                        <td colSpan={6} className="text-center py-12 text-slate-500">Loading transactions database…</td>
                      </tr>
                    ) : txnsData?.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center py-12 text-slate-500">No transactions match the filter criteria.</td>
                      </tr>
                    ) : (
                      txnsData?.items.map(t => (
                        <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                          <td className="px-5 py-4">
                            <button
                              type="button"
                              onClick={() => setSelectedTxnId(t.id)}
                              className="group/tx inline-flex items-center gap-1 font-mono font-bold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline cursor-pointer"
                              title="Click to open Transaction Deep Inspection"
                            >
                              <span>{t.paystack_reference}</span>
                              <ExternalLink className="h-3 w-3 opacity-60 group-hover/tx:opacity-100 transition" />
                            </button>
                          </td>
                          <td className="px-5 py-4">
                            <p className="font-semibold text-slate-900 dark:text-white">{t.title}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Seller: <strong className="text-slate-900 dark:text-white">{(t as any).shop_name || `@${t.seller_username}`}</strong> {(t as any).shop_name && <span className="text-slate-500 font-normal">(@{t.seller_username})</span>}</p>
                          </td>
                          <td className="px-5 py-4">
                            {(t.buyer_phone || t.buyer_name) ? (
                              <button
                                type="button"
                                onClick={() => setSelectedBuyerModal({ phone: t.buyer_phone, email: (t as any).buyer_email, name: t.buyer_name })}
                                className="text-left group cursor-pointer"
                                title="Inspect buyer intelligence, orders & dispute rate"
                              >
                                <p className="font-semibold text-slate-800 dark:text-slate-200 group-hover:text-teal-600 dark:group-hover:text-teal-400 group-hover:underline transition">
                                  {t.buyer_name}
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono group-hover:text-teal-600 dark:group-hover:text-teal-400 transition">
                                  {t.buyer_phone}
                                </p>
                              </button>
                            ) : (
                              <>
                                <p className="font-semibold text-slate-800 dark:text-slate-200">{t.buyer_name}</p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">{t.buyer_phone}</p>
                              </>
                            )}
                          </td>
                          <td className="px-5 py-4 font-extrabold text-slate-900 dark:text-white">
                            GHS {t.total_amount_ghs.toFixed(2)}
                          </td>
                          <td className="px-5 py-4">
                            <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-bold ${
                              t.status === 'COMPLETED' ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30' :
                              t.status === 'DISPUTED' ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30' :
                              t.status === 'INSPECTION_PERIOD' ? 'bg-purple-500/20 text-purple-700 dark:text-purple-300 border border-purple-500/30' :
                              t.status === 'DELIVERY_IN_PROGRESS' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30' :
                              t.status === 'PAYMENT_RECEIVED' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30' :
                              'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-400'
                            }`}>
                              {t.status}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-right">
                            <button
                              onClick={() => setSelectedTxnId(t.id)}
                              className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 px-3 py-1.5 rounded-lg text-xs font-semibold transition border border-slate-200 dark:border-slate-700"
                            >
                              <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB: NOTIFICATIONS & STAFF WORK QUEUE ──────────────────────────── */}
        {activeTab === 'NOTIFICATIONS' && (
          <div className="space-y-6">
            {/* Header Strip */}
            <div className="bg-[#0363ff]/10 border border-[#0363ff]/20 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-2xl bg-[#0363ff] text-white flex items-center justify-center shrink-0 shadow-md">
                  <Bell className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">Staff Tasks & Notification Feed</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Real-time operational alerts for dispute assignments, KYC identity submissions, suspension appeals, and administrative broadcasts.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-stretch sm:self-auto">
                <button
                  type="button"
                  onClick={handleStaffMarkAllRead}
                  disabled={staffUnreadCount === 0 || staffNotificationsLoading}
                  className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs transition border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCheck className="w-4 h-4 text-[#0363ff]" />
                  <span>Mark All Read</span>
                </button>
                <button
                  type="button"
                  onClick={handleStaffClearRead}
                  disabled={staffNotificationsLoading}
                  className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 dark:bg-slate-800 dark:hover:bg-rose-950/40 text-slate-800 hover:text-rose-700 dark:text-slate-200 dark:hover:text-rose-400 font-bold text-xs transition border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-800 shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Clear Read</span>
                </button>
                <button
                  type="button"
                  onClick={fetchStaffNotifications}
                  disabled={staffNotificationsLoading}
                  className="p-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition border border-slate-200 dark:border-slate-700 shadow-xs cursor-pointer disabled:opacity-50"
                  title="Refresh staff alerts"
                >
                  <RefreshCw className={`w-4 h-4 ${staffNotificationsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
              <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                {/* Search */}
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={staffSearch}
                    onChange={e => setStaffSearch(e.target.value)}
                    placeholder="Search task alerts by order reference, username, or details..."
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0363ff]"
                  />
                </div>

                {/* Status Pills */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mr-1">Status:</span>
                  {(['ALL', 'UNREAD', 'READ'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStaffStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer border ${
                        staffStatusFilter === st
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white shadow-xs'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {st === 'ALL' ? `All (${staffTotalCount})` : st === 'UNREAD' ? `Unread (${staffUnreadCount})` : 'Read'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Task Category Tabs */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mr-1 shrink-0">Work Category:</span>
                {[
                  { id: 'ALL', label: 'All Alerts' },
                  { id: 'DISPUTES', label: '⚡ Disputes & Arbitration' },
                  { id: 'VERIFICATIONS', label: '🛡️ KYC Verifications' },
                  { id: 'APPEALS', label: '⚖️ Suspension Appeals' },
                  { id: 'ROLES', label: '👤 Staff & Roles' },
                ].map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setStaffTaskFilter(cat.id as any)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer shrink-0 border ${
                      staffTaskFilter === cat.id
                        ? 'bg-[#0363ff] text-white border-[#0363ff] shadow-xs'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Notifications List */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
              {staffNotificationsLoading && staffNotifications.length === 0 ? (
                <div className="py-20 flex flex-col items-center justify-center text-slate-500 gap-3">
                  <RefreshCw className="w-8 h-8 animate-spin text-[#0363ff]" />
                  <p className="text-sm font-semibold">Loading staff task alerts...</p>
                </div>
              ) : staffNotifications.filter(item => {
                if (staffTaskFilter === 'DISPUTES') {
                  return item.metadata?.task_type === 'DISPUTE_ASSIGNMENT' || item.metadata?.task_type === 'ARBITER_ESCALATION' || item.title?.toLowerCase().includes('dispute') || item.message?.toLowerCase().includes('dispute');
                }
                if (staffTaskFilter === 'VERIFICATIONS') {
                  return item.metadata?.task_type === 'KYC_VERIFICATION' || item.title?.toLowerCase().includes('verification') || item.message?.toLowerCase().includes('verification');
                }
                if (staffTaskFilter === 'APPEALS') {
                  return item.metadata?.task_type === 'SUSPENSION_APPEAL' || item.title?.toLowerCase().includes('appeal') || item.message?.toLowerCase().includes('appeal');
                }
                if (staffTaskFilter === 'ROLES') {
                  return item.metadata?.task_type === 'STAFF_ROLE_ASSIGNMENT' || item.title?.toLowerCase().includes('role') || item.message?.toLowerCase().includes('staff');
                }
                return true;
              }).length === 0 ? (
                <div className="py-20 px-4 text-center space-y-3">
                  <div className="w-14 h-14 rounded-3xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto border border-slate-200/80 dark:border-slate-700">
                    <CheckCircle2 className="w-7 h-7 text-emerald-500" />
                  </div>
                  <h3 className="text-base font-black text-slate-900 dark:text-slate-100">All Clear! No Staff Alerts Pending</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                    You have no unread work assignments or operational task notifications matching this filter.
                  </p>
                </div>
              ) : (
                staffNotifications.filter(item => {
                  if (staffTaskFilter === 'DISPUTES') {
                    return item.metadata?.task_type === 'DISPUTE_ASSIGNMENT' || item.metadata?.task_type === 'ARBITER_ESCALATION' || item.title?.toLowerCase().includes('dispute') || item.message?.toLowerCase().includes('dispute');
                  }
                  if (staffTaskFilter === 'VERIFICATIONS') {
                    return item.metadata?.task_type === 'KYC_VERIFICATION' || item.title?.toLowerCase().includes('verification') || item.message?.toLowerCase().includes('verification');
                  }
                  if (staffTaskFilter === 'APPEALS') {
                    return item.metadata?.task_type === 'SUSPENSION_APPEAL' || item.title?.toLowerCase().includes('appeal') || item.message?.toLowerCase().includes('appeal');
                  }
                  if (staffTaskFilter === 'ROLES') {
                    return item.metadata?.task_type === 'STAFF_ROLE_ASSIGNMENT' || item.title?.toLowerCase().includes('role') || item.message?.toLowerCase().includes('staff');
                  }
                  return true;
                }).map((item) => {
                  const taskType = item.metadata?.task_type || '';
                  return (
                    <div
                      key={item.id}
                      onClick={() => handleStaffNotificationClick(item)}
                      className={`p-4 sm:p-5 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative ${
                        !item.is_read
                          ? 'bg-blue-50/70 dark:bg-blue-950/20 border-l-4 border-l-[#0363ff] hover:bg-blue-50 dark:hover:bg-blue-950/30'
                          : 'bg-white dark:bg-slate-900 border-l-4 border-l-transparent hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {/* Left: Icon & Details */}
                      <div className="flex items-start gap-3.5 flex-1 min-w-0">
                        <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5 border border-slate-200/80 dark:border-slate-700 shadow-xs">
                          {taskType === 'DISPUTE_ASSIGNMENT' || taskType === 'ARBITER_ESCALATION' ? (
                            <Scale className="w-5 h-5 text-rose-500" />
                          ) : taskType === 'KYC_VERIFICATION' ? (
                            <FileCheck className="w-5 h-5 text-blue-500" />
                          ) : taskType === 'SUSPENSION_APPEAL' ? (
                            <ShieldAlert className="w-5 h-5 text-amber-500" />
                          ) : taskType === 'STAFF_ROLE_ASSIGNMENT' ? (
                            <UserCog className="w-5 h-5 text-purple-500" />
                          ) : (
                            <Bell className="w-5 h-5 text-[#0363ff]" />
                          )}
                        </div>

                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className={`text-sm leading-snug ${!item.is_read ? 'font-black text-slate-900 dark:text-white' : 'font-bold text-slate-800 dark:text-slate-200'}`}>
                              {item.title}
                            </h4>
                            {!item.is_read && (
                              <span className="w-2 h-2 rounded-full bg-[#0363ff] shrink-0" />
                            )}
                            {taskType && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                {taskType.replace(/_/g, ' ')}
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line break-words">
                            {item.message}
                          </p>

                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 font-medium block">
                            {new Date(item.created_at).toLocaleString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                              hour12: true,
                            })}
                          </span>
                        </div>
                      </div>

                      {/* Right: Quick Action & Controls */}
                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleStaffNotificationClick(item)}
                          className="px-3.5 py-1.5 rounded-xl bg-[#0363ff]/10 hover:bg-[#0363ff] text-[#0363ff] hover:text-white font-extrabold text-xs transition flex items-center gap-1.5 cursor-pointer border border-[#0363ff]/20 shadow-xs"
                        >
                          <span>Action</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={(e) => handleStaffToggleRead(item, e)}
                          disabled={staffActionLoadingId === item.id}
                          className="p-2 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                          title={item.is_read ? 'Mark as Unread' : 'Mark as Read'}
                        >
                          <Eye className={`w-4 h-4 ${item.is_read ? 'text-slate-400' : 'text-[#0363ff]'}`} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ─── TAB 3: DISPUTES CENTER ──────────────────────────────────────────── */}
        {activeTab === 'DISPUTES' && (
          <div className="space-y-6">
            <div className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <ShieldAlert className="h-6 w-6 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-bold text-rose-300">Manager Dispute Arbitration Queue</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Transactions listed here have had auto-payouts frozen by a buyer dispute claim. Platform managers can review evidence, logs, and issue final binding settlements.
                  </p>
                </div>
              </div>
              <ExportButton
                filename={`admin_disputes_${new Date().toISOString().split('T')[0]}`}
                title="Admin Dispute Centre Arbitration Report"
                headers={disputeExportHeaders}
                data={disputes || []}
                sheetName="Disputes"
                label="Export Disputes"
              />
            </div>

            <div className="grid grid-cols-1 gap-6">
              {disputesLoading ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-slate-500">Loading disputes queue…</div>
              ) : disputes?.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-slate-500">
                  <CheckCircle2 className="h-8 w-8 text-emerald-400 mx-auto mb-2" />
                  No active disputes pending resolution!
                </div>
              ) : (
                disputes?.map((d: any) => (
                  <div key={d.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col md:flex-row justify-between gap-6">
                    <div className="space-y-3 flex-1">
                      <div className="flex items-center gap-3 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setSelectedTxnId(d.id || d.transaction_id)}
                          className="group/tx inline-flex items-center gap-1.5 font-mono text-sm font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 rounded-md border border-rose-500/20 transition cursor-pointer"
                          title="Click to open Transaction Deep Inspection"
                        >
                          <span>{d.paystack_reference}</span>
                          <ExternalLink className="h-3.5 w-3.5 opacity-70 group-hover/tx:opacity-100 transition" />
                        </button>
                        <h4 className="text-lg font-bold text-slate-900 dark:text-white">{d.link_title}</h4>
                        {d.arbiter_escalated_at && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black bg-rose-600 text-white shadow-sm animate-pulse">
                            ⚡ ARBITER DECISION REQUESTED ({d.arbiter_escalated_role || 'PARTY'})
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                        <div>
                          <div className="flex items-center justify-between">
                            <p className="text-slate-500 font-mono">SELLER DETAILS</p>
                            {d.seller_id && (
                              <button
                                type="button"
                                onClick={() => setSelectedSellerIdModal(d.seller_id)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300 hover:underline cursor-pointer"
                                title="View seller summary, storefront, transaction history, ratings & compliance"
                              >
                                <Store className="h-3.5 w-3.5" />
                                <span>Store & History</span>
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => d.seller_id && setSelectedSellerIdModal(d.seller_id)}
                            className="font-bold text-slate-900 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-colors mt-1 text-left block cursor-pointer group"
                            title="Open seller summary & intelligence modal"
                          >
                            <span className="group-hover:underline">
                              {(d as any).shop_name ? `${(d as any).shop_name} (@${d.seller_username})` : `@${d.seller_username}`}
                            </span>
                          </button>
                          <p className="text-slate-600 dark:text-slate-400">{d.seller_phone || 'No phone'}</p>
                          <p className="text-slate-600 dark:text-slate-400">{d.seller_email || 'No email'}</p>
                        </div>
                        <div>
                          <div className="flex items-center justify-between">
                            <p className="text-slate-500 font-mono">BUYER DETAILS</p>
                            {(d.buyer_phone || d.buyer_email) && (
                              <button
                                type="button"
                                onClick={() => setSelectedBuyerModal({ phone: d.buyer_phone, email: d.buyer_email, name: d.buyer_name })}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-600 hover:text-teal-500 dark:text-teal-400 dark:hover:text-teal-300 hover:underline cursor-pointer"
                                title="Inspect buyer orders, total spend, dispute history, registered account & compliance"
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                <span>Buyer History & Risk</span>
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => (d.buyer_phone || d.buyer_email) && setSelectedBuyerModal({ phone: d.buyer_phone, email: d.buyer_email, name: d.buyer_name })}
                            className="font-bold text-slate-900 dark:text-slate-200 hover:text-teal-600 dark:hover:text-teal-400 transition-colors mt-1 text-left block cursor-pointer group"
                            title="Open buyer intelligence modal"
                          >
                            <span className="group-hover:underline">{d.buyer_name}</span>
                          </button>
                          <p className="text-slate-600 dark:text-slate-400 font-mono">{d.buyer_phone}</p>
                          <p className="text-slate-600 dark:text-slate-400">{d.buyer_email || 'No email'}</p>
                        </div>
                      </div>

                      {/* WhatsApp-Style Unified Dispute Dialogue Trail */}
                      <div className="pt-1">
                        <DisputeChatTimeline
                          buyerReason={d.buyer_dispute_reason}
                          buyerPhotos={d.buyer_dispute_photos}
                          buyerName={d.buyer_name || 'Buyer'}
                          buyerCategory={d.buyer_dispute_category}
                          sellerResponse={d.seller_dispute_response}
                          sellerPhotos={d.seller_dispute_photos}
                          sellerName={d.shop_name ? `${d.shop_name} (@${d.seller_username})` : `@${d.seller_username}`}
                          managerNotes={d.manager_dispute_notes}
                          managerPhotos={d.manager_dispute_photos}
                          disputedAt={d.disputed_at || d.created_at}
                          dispatchedAt={d.dispatched_at}
                          createdAt={d.created_at}
                          arbiterName={d.assigned_arbiter ? (d.assigned_arbiter.first_name ? `${d.assigned_arbiter.first_name} ${d.assigned_arbiter.last_name || ''}`.trim() : `@${d.assigned_arbiter.username}`) : undefined}
                          arbiterEscalatedAt={d.arbiter_escalated_at}
                          arbiterEscalatedRole={d.arbiter_escalated_role}
                          arbiterEscalationHours={d.arbiter_escalation_hours || 48}
                          disputeRetractedAt={d.dispute_retracted_at}
                          waybillPhotoUrl={d.waybill_photo_url}
                        />
                      </div>

                      {d.delivery_method && (
                        <div className="text-xs text-slate-400 flex items-center gap-2">
                          <Package className="h-4 w-4 text-blue-400" />
                          <span>Delivery Method: <strong>{d.delivery_method}</strong></span>
                          {d.courier_name && <span>({d.courier_name} - #{d.tracking_number})</span>}
                          {d.driver_phone && <span>(Driver: {d.driver_phone} @ {d.destination_station})</span>}
                        </div>
                      )}

                      {/* Arbiter Assignment & Resolution Audit Banner */}
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          {d.assigned_arbiter ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 rounded-lg text-xs font-semibold">
                              <Scale className="h-3.5 w-3.5 text-purple-500" />
                              Arbiter: <strong>@{d.assigned_arbiter.username}</strong>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-500 rounded-lg text-xs font-semibold">
                              <Scale className="h-3.5 w-3.5 text-slate-400" />
                              Unassigned Arbiter
                            </span>
                          )}

                          {isAdminManager && (
                            <button
                              type="button"
                              onClick={() => {
                                setAssigningDispute(d);
                                setSelectedArbiterId(d.assigned_arbiter?.id || '');
                                setAssignMsg('');
                              }}
                              className="text-xs font-bold text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300 hover:underline flex items-center gap-1 cursor-pointer"
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                              {d.assigned_arbiter ? 'Reassign' : 'Assign Arbiter'}
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedDisputeAuditTxnId(d.id)}
                          className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer border border-slate-200 dark:border-slate-700 shadow-sm"
                          title="View complete multi-arbiter decision history and rulings"
                        >
                          <History className="h-3.5 w-3.5 text-blue-500" />
                          Audit Trail
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col justify-between items-end gap-4 min-w-[220px]">
                      <div className="text-right">
                        <span className="text-xs text-slate-400 uppercase font-mono">Disputed Amount</span>
                        <p className="text-2xl font-black text-rose-400">GHS {d.total_amount_ghs.toFixed(2)}</p>
                      </div>

                      {isArbiter && (
                        <div className="w-full space-y-2">
                          <button
                            type="button"
                            onClick={() => {
                              setInstructionTxn(d);
                              setInstructionNotes('');
                              setInstructionPhotos([]);
                              setInstructionMsg('');
                            }}
                            className="w-full py-2 px-3 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 shadow-md shadow-purple-500/10 cursor-pointer"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            Post Instruction / Note
                          </button>
                          <button
                            type="button"
                            onClick={() => { setResolvingTxnId(d.id); setResolveMsg(''); }}
                            className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 shadow-md shadow-rose-500/10 cursor-pointer"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Resolve Dispute
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ─── TAB: SUSPENSION APPEALS DESK ───────────────────────────────────── */}
        {activeTab === 'APPEALS' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldAlert className="h-5 w-5 text-red-600 dark:text-red-400" /> Account Suspension Appeals Desk ({appealsData?.length || 0})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Review formal reinstatement appeals submitted by suspended sellers. Approving an appeal automatically lifts the suspension lock.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <select
                  value={appealFilterStatus}
                  onChange={(e) => setAppealFilterStatus(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-white text-xs rounded-xl px-3 py-2 font-semibold outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ALL">All Appeals</option>
                  <option value="PENDING">Pending Review</option>
                  <option value="APPROVED">Approved & Reinstated</option>
                  <option value="REJECTED">Rejected</option>
                </select>
                <button
                  onClick={() => refetchAppeals()}
                  className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingAppeals ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {loadingAppeals ? (
                <div className="py-12 text-center text-slate-500 flex items-center justify-center gap-2">
                  <RefreshCw className="h-5 w-5 animate-spin text-blue-500" />
                  <span>Loading appeals queue...</span>
                </div>
              ) : !appealsData || appealsData.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-slate-500">
                  <ShieldCheck className="h-10 w-10 text-emerald-500/60 mx-auto mb-2" />
                  <p className="font-bold text-slate-700 dark:text-slate-300">No suspension appeals found</p>
                  <p className="text-xs text-slate-400 mt-1">There are currently no seller appeals matching the selected filter.</p>
                </div>
              ) : (
                appealsData.map((appeal) => (
                  <div key={appeal.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap mb-1">
                          <span className="font-bold text-slate-900 dark:text-white text-base">@{appeal.username}</span>
                          {appeal.shop_name && <span className="text-xs text-slate-500 dark:text-slate-400">({appeal.shop_name})</span>}
                          <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                            appeal.status === 'APPROVED' ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30' :
                            appeal.status === 'PENDING' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 animate-pulse' :
                            'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                          }`}>
                            {appeal.status === 'PENDING' ? '⏳ Pending Review' : appeal.status === 'APPROVED' ? '✅ Reinstated' : '❌ Rejected'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-3 flex-wrap">
                          <span>Phone: <strong className="text-slate-700 dark:text-slate-300 font-mono">{appeal.phone_number}</strong></span>
                          <span>• Email: {appeal.email || 'N/A'}</span>
                          <span>• Submitted: <strong className="text-slate-700 dark:text-slate-300">{new Date(appeal.created_at).toLocaleString()}</strong></span>
                        </div>
                      </div>

                      {appeal.status === 'PENDING' && (
                        <div className="flex gap-2 flex-wrap sm:flex-nowrap">
                          <button
                            onClick={() => { setReviewingAppeal(appeal); setReviewDecision('APPROVE'); setReviewAdminNotes(''); setReviewMsg(''); }}
                            className="py-2 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition shadow flex items-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4" /> Approve & Reinstate
                          </button>
                          <button
                            onClick={() => { setReviewingAppeal(appeal); setReviewDecision('REJECT'); setReviewAdminNotes(''); setReviewMsg(''); }}
                            className="py-2 px-4 bg-rose-50 dark:bg-rose-950/80 hover:bg-rose-100 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-700/50 font-bold text-xs rounded-xl transition cursor-pointer"
                          >
                            Reject Appeal
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      {/* Left: Suspension Reason */}
                      <div className="bg-red-50/50 dark:bg-red-950/20 p-4 rounded-xl border border-red-200 dark:border-red-900/40 space-y-2">
                        <span className="font-bold text-red-900 dark:text-red-300 block border-b border-red-200 dark:border-red-900/40 pb-1">
                          🚨 Account Suspension Details
                        </span>
                        <p className="text-slate-700 dark:text-slate-300 font-mono text-[11px] leading-relaxed">
                          {appeal.suspension_reason || 'Manual Administrative Risk Lockout'}
                        </p>
                        {appeal.suspended_at && (
                          <p className="text-[10px] text-slate-400">
                            Suspended on: {new Date(appeal.suspended_at).toLocaleString()}
                          </p>
                        )}
                      </div>

                      {/* Right: Seller Justification & Remediation */}
                      <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200 block border-b border-slate-200 dark:border-slate-800 pb-1">
                          📝 Seller Appeal Justification
                        </span>
                        <p className="text-slate-800 dark:text-slate-200 leading-relaxed italic">
                          "{appeal.reason}"
                        </p>
                      </div>
                    </div>

                    {/* Reviewer notes if already decided */}
                    {appeal.reviewed_at && (
                      <div className="bg-slate-50 dark:bg-slate-950/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 flex items-start gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200 shrink-0">Review Decision:</span>
                        <div>
                          <span>Reviewed by <strong className="text-slate-800 dark:text-slate-200">@{appeal.reviewed_by_name || 'Admin'}</strong> on {new Date(appeal.reviewed_at).toLocaleString()}.</span>
                          {appeal.admin_notes && (
                            <p className="mt-1 font-mono text-[11px] text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
                              Feedback: {appeal.admin_notes}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ─── TAB: SELLER VERIFICATIONS ───────────────────────────────────────── */}
        {activeTab === 'VERIFICATIONS' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex items-center justify-between shadow-sm">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" /> Seller Verification Document Approvals ({verifications.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Inspect submitted National IDs & Business Licenses. Verified Seller badges are ONLY granted upon manager approval.</p>
              </div>
              <button
                onClick={fetchVerifications}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 transition"
              >
                Refresh Submissions
              </button>
            </div>

            <div className="space-y-4">
              {loadingVerifs ? (
                <div className="py-12 text-center text-slate-500">Loading verifications...</div>
              ) : verifications.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-slate-500">
                  No seller verification submissions found.
                </div>
              ) : (
                verifications.map(v => (
                  <div key={v.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="font-bold text-slate-900 dark:text-white text-base">@{v.username}</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">({v.shop_name})</span>
                          <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                            v.verification_status === 'APPROVED' ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30' :
                            v.verification_status === 'PENDING' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 animate-pulse' :
                            'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                          }`}>
                            {v.verification_status}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                          <span>Phone:</span>
                          {v.phone_number ? (
                            <a 
                              href={`tel:${v.phone_number}`}
                              className="text-blue-600 dark:text-blue-400 hover:underline font-mono font-bold flex items-center gap-1"
                              title={`Click to dial ${v.phone_number}`}
                            >
                              <PhoneCall className="h-3 w-3 text-blue-500" />
                              {v.phone_number}
                            </a>
                          ) : (
                            <span>N/A</span>
                          )}
                          <span>• Email: {v.email || 'N/A'}</span>
                        </div>
                      </div>

                      <div className="flex gap-2 flex-wrap sm:flex-nowrap">
                        <button
                          onClick={() => handleAutoVerifyVerification(v.id)}
                          disabled={isActioningVerif}
                          className="py-2 px-3 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl transition shadow flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          title="Run instant auto-verification check against NIA / Identity API"
                        >
                          <Zap className="h-4 w-4" /> Run NIA Auto-Verify
                        </button>
                        {v.verification_status !== 'APPROVED' && (
                          <button
                            onClick={() => handleApproveVerification(v.id)}
                            disabled={isActioningVerif}
                            className="py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition shadow flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          >
                            <ShieldCheck className="h-4 w-4" /> Approve & Grant Badge
                          </button>
                        )}
                        {v.verification_status !== 'REJECTED' && (
                          <button
                            onClick={() => { setRejectUserId(v.id); setRejectReason(''); }}
                            className="py-2 px-3 bg-rose-50 dark:bg-rose-950/80 hover:bg-rose-100 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-700/50 font-bold text-xs rounded-xl transition cursor-pointer"
                          >
                            Reject Document
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Document Details & Photos */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <span className="font-bold text-slate-800 dark:text-slate-300 block border-b border-slate-200 dark:border-slate-800 pb-1">🪪 Identity / Verification Reference</span>
                        <p className="text-slate-600 dark:text-slate-400">Reference Number: <strong className="text-slate-900 dark:text-white font-mono">{v.national_id_number || 'N/A'}</strong></p>
                        <span className="text-slate-500 italic block">Verified via official registry reference (no ID card photocopy required)</span>
                      </div>

                      <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <span className="font-bold text-slate-800 dark:text-slate-300 block border-b border-slate-200 dark:border-slate-800 pb-1">📄 Business Registration License</span>
                        {v.business_license_photo_url ? (
                          <div>
                            <span className="text-[10px] text-slate-500 block mb-1">Click to inspect:</span>
                            <img
                              src={v.business_license_photo_url}
                              alt="Business License"
                              onClick={() => setPreviewImage(v.business_license_photo_url)}
                              className="h-28 w-44 object-cover rounded-lg border border-slate-300 dark:border-slate-700 hover:border-blue-500 transition cursor-pointer"
                            />
                          </div>
                        ) : (
                          <span className="text-slate-500 italic block mt-2">No business license uploaded</span>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ─── MODAL: REJECT VERIFICATION ────────────────────────────────────────── */}
        {rejectUserId && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 max-h-[90vh] my-auto overflow-y-auto">
              <h4 className="text-base font-bold text-white">Reject Seller Verification</h4>
              <form onSubmit={handleRejectVerification} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Reason for Rejection *</label>
                  <textarea
                    required
                    rows={3}
                    value={rejectReason}
                    onChange={e => setRejectReason(e.target.value)}
                    placeholder="e.g. Verification reference number does not match profile name or business certificate..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:ring-2 focus:ring-rose-500 outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setRejectUserId(null)}
                    className="flex-1 py-2 bg-slate-800 text-slate-300 font-bold rounded-xl text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isActioningVerif}
                    className="flex-1 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs transition"
                  >
                    Confirm Rejection
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ─── TAB: PLATFORM FUNDS & LEDGER AUDIT ─────────────────────────────── */}
        {activeTab === 'FUNDS' && (
          <div className="space-y-6">
            
            {/* Header Banner */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex items-center justify-between shadow-lg">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <DollarSign className="h-5 w-5 text-emerald-600 dark:text-emerald-400" /> Platform Funds & Immutable Double-Entry Ledger
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">Real-time accounting breakdown of system bank assets, escrow liabilities, seller balances, platform fee revenues, and transaction entries.</p>
              </div>
              <button
                onClick={() => { fetchFundsAccounts(); fetchLedgerEntries(); }}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 transition flex items-center gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" /> Refresh Ledger
              </button>
            </div>

            {/* Summary Stat Cards */}
            {fundsSummary && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                
                {/* 1. System Bank Asset */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-lg relative overflow-hidden">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">🏦 System Bank Asset</span>
                    <div className="p-2 bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-xl"><TrendingUp className="h-4 w-4" /></div>
                  </div>
                  <p className="text-2xl font-black text-slate-900 dark:text-white mt-2">GHS {fundsSummary.system_bank_asset_ghs.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
                  <p className="text-[11px] text-slate-500 mt-1">Gross bank & gateway clearing funds</p>
                </div>

                {/* 2. Buyer Escrow Deposit */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-lg relative overflow-hidden">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">🔒 Active Escrow Liabilities</span>
                    <div className="p-2 bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-xl"><Lock className="h-4 w-4" /></div>
                  </div>
                  <p className="text-2xl font-black text-amber-600 dark:text-amber-300 mt-2">GHS {fundsSummary.buyer_escrow_deposit_ghs.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
                  <p className="text-[11px] text-slate-500 mt-1">Locked in escrow for active orders</p>
                </div>

                {/* 3. Platform Fee Revenue */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-lg relative overflow-hidden">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">📈 Platform Fee Revenue</span>
                    <div className="p-2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl"><DollarSign className="h-4 w-4" /></div>
                  </div>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-2">GHS {fundsSummary.platform_revenue_ghs.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
                  <p className="text-[11px] text-slate-500 mt-1">Escrow fees + Paid ad promotions</p>
                </div>

                {/* 4. Seller Wallets Liabilities */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-lg relative overflow-hidden">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">💼 Seller Wallet Balances</span>
                    <div className="p-2 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-xl"><Users className="h-4 w-4" /></div>
                  </div>
                  <p className="text-2xl font-black text-indigo-600 dark:text-indigo-300 mt-2">GHS {fundsSummary.seller_wallets_liabilities_ghs.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
                  <p className="text-[11px] text-slate-500 mt-1">Withdrawable seller funds</p>
                </div>

              </div>
            )}

            {/* Filter & Search Bar for Ledger Entries */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-lg">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Filter className="h-4 w-4 text-blue-600 dark:text-blue-400" /> Ledger Audit Filters & Sorting
                </h4>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Total Filtered: <strong>{ledgerTotalCount} entries</strong></span>
                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 rounded-full mr-2">
                    GHS {ledgerTotalVolume.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                  <ExportButton
                    filename={`admin_ledger_audit_${new Date().toISOString().split('T')[0]}`}
                    title="Platform Double-Entry Ledger Audit Log"
                    headers={ledgerExportHeaders}
                    data={ledgerEntries}
                    sheetName="Ledger Audit"
                    label="Export Audit Log"
                  />
                  <ExportButton
                    filename={`admin_accounts_chart_${new Date().toISOString().split('T')[0]}`}
                    title="Platform Chart of Accounts Summary"
                    headers={accountsExportHeaders}
                    data={accountsList}
                    sheetName="Accounts"
                    label="Export Accounts"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
                
                {/* Entry Type Filter */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">Entry Type</label>
                  <select
                    value={entryTypeFilter}
                    onChange={e => setEntryTypeFilter(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2.5 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="ALL">All Entry Types</option>
                    <option value="BUYER_DEPOSIT">BUYER_DEPOSIT</option>
                    <option value="ESCROW_RELEASE">ESCROW_RELEASE</option>
                    <option value="AD_PROMOTION_FEE">AD_PROMOTION_FEE</option>
                    <option value="FULL_REFUND">FULL_REFUND</option>
                    <option value="PARTIAL_REFUND">PARTIAL_REFUND</option>
                    <option value="WITHDRAWAL">WITHDRAWAL</option>
                  </select>
                </div>

                {/* Account Type Filter */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">Account Type</label>
                  <select
                    value={accountTypeFilter}
                    onChange={e => setAccountTypeFilter(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2.5 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="ALL">All Account Types</option>
                    <option value="ASSET">ASSET</option>
                    <option value="LIABILITY">LIABILITY</option>
                    <option value="REVENUE">REVENUE</option>
                    <option value="EXPENSE">EXPENSE</option>
                  </select>
                </div>

                {/* Specific Account Filter */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">Specific Account</label>
                  <select
                    value={accountIdFilter}
                    onChange={e => setAccountIdFilter(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2.5 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">All Accounts ({accountsList.length})</option>
                    {accountsList.map(acc => (
                      <option key={acc.id} value={acc.name}>
                        {acc.name} ({acc.account_type})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Start Date */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">From Date</label>
                  <input
                    type="date"
                    value={startDateFilter}
                    onChange={e => setStartDateFilter(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* End Date */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">To Date</label>
                  <input
                    type="date"
                    value={endDateFilter}
                    onChange={e => setEndDateFilter(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Sort By */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">Sort By</label>
                  <select
                    value={ledgerSortBy}
                    onChange={e => setLedgerSortBy(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2.5 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="timestamp">Timestamp / Date</option>
                    <option value="amount_ghs">Amount (GHS)</option>
                    <option value="entry_type">Entry Type</option>
                    <option value="debit_account">Debit Account</option>
                    <option value="credit_account">Credit Account</option>
                  </select>
                </div>

                {/* Sort Order */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-400 font-semibold mb-1">Order</label>
                  <select
                    value={ledgerOrder}
                    onChange={e => setLedgerOrder(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl p-2.5 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="desc">Descending (Newest / Highest)</option>
                    <option value="asc">Ascending (Oldest / Lowest)</option>
                  </select>
                </div>

              </div>

              {/* Search Field */}
              <div className="relative">
                <Search className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  placeholder="Search ledger entries by reference UUID, account name, or type..."
                  value={ledgerSearch}
                  onChange={e => setLedgerSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Ledger Audit Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xl">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-300">Detailed Transaction Entries</span>
                <span className="text-[11px] text-slate-500">Showing up to 100 entries per query</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 font-mono text-[11px] uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Entry Type</th>
                      <th className="py-3 px-4">Debit Account</th>
                      <th className="py-3 px-4">Credit Account</th>
                      <th className="py-3 px-4 text-right">Amount (GHS)</th>
                      <th className="py-3 px-4">Reference ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-sans">
                    {loadingFunds ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">Loading ledger entries...</td>
                      </tr>
                    ) : ledgerEntries.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">No ledger entries match the selected filters.</td>
                      </tr>
                    ) : (
                      ledgerEntries.map(entry => (
                        <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-mono whitespace-nowrap text-[11px]">
                            {new Date(entry.timestamp).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                              entry.entry_type === 'BUYER_DEPOSIT' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/30' :
                              entry.entry_type === 'ESCROW_RELEASE' ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' :
                              entry.entry_type === 'AD_PROMOTION_FEE' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30' :
                              entry.entry_type.includes('REFUND') ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30' :
                              'bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-500/30'
                            }`}>
                              {entry.entry_type}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-200">
                            {entry.debit_account_name}
                            <span className="text-[10px] text-slate-500 block">({entry.debit_account_type})</span>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-200">
                            {entry.credit_account_name}
                            <span className="text-[10px] text-slate-500 block">({entry.credit_account_type})</span>
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-slate-900 dark:text-white font-mono">
                            GHS {entry.amount_ghs.toFixed(2)}
                          </td>
                          <td className="py-3 px-4 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                            {entry.reference_id}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB 4: SELLERS DIRECTORY ───────────────────────────────────────── */}
        {activeTab === 'SELLERS' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
              <div className="relative flex-1 max-w-md w-full">
                <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search sellers by username, email, or phone..."
                  value={sellerSearch}
                  onChange={e => setSellerSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                />
              </div>
              <ExportButton
                filename={`seller_directory_${new Date().toISOString().split('T')[0]}`}
                title="HendAxis Trust Seller Directory Report"
                headers={sellerExportHeaders}
                data={sellers || []}
                sheetName="Sellers"
                label="Export Sellers"
              />
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 font-mono uppercase text-xs border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-5 py-4">Seller & Shop</th>
                      <th className="px-5 py-4">Contact Info</th>
                      <th className="px-5 py-4">Dispute Risk & Status</th>
                      <th className="px-5 py-4">Payment Links</th>
                      <th className="px-5 py-4">Completed GMV</th>
                      <th className="px-5 py-4">Wallet Balance</th>
                      <th className="px-5 py-4">Account Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {sellersLoading ? (
                      <tr><td colSpan={7} className="text-center py-12 text-slate-500">Loading sellers directory…</td></tr>
                    ) : sellers?.length === 0 ? (
                      <tr><td colSpan={7} className="text-center py-12 text-slate-500">No sellers found.</td></tr>
                    ) : (
                      sellers?.map(s => (
                        <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                          <td className="px-5 py-4">
                            <div 
                              onClick={() => setSelectedSellerIdModal(s.id)}
                              className="group cursor-pointer inline-block text-left"
                              title="Click to view seller intelligence details"
                            >
                              {s.shop_name ? (
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-extrabold text-sm text-slate-900 dark:text-white group-hover:text-blue-500 dark:group-hover:text-blue-400 transition underline-offset-2 group-hover:underline">
                                      {s.shop_name}
                                    </span>
                                    {s.verification_status === 'VERIFIED' && (
                                      <span title="Verified Seller" className="inline-flex items-center">
                                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 flex-shrink-0" />
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono group-hover:text-blue-400 transition block mt-0.5">
                                    @{s.username}
                                  </span>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-slate-900 dark:text-white group-hover:text-blue-500 dark:group-hover:text-blue-400 transition underline-offset-2 group-hover:underline">
                                    @{s.username}
                                  </span>
                                  {s.verification_status === 'VERIFIED' && (
                                    <span title="Verified Seller" className="inline-flex items-center">
                                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 flex-shrink-0" />
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            {s.is_suspended && (
                              <span className="block text-[10px] font-mono font-bold text-red-600 dark:text-red-400 mt-1">🚨 SUSPENDED</span>
                            )}
                          </td>
                          <td className="px-5 py-4">
                            <p className="text-xs text-slate-700 dark:text-slate-200">{s.email || 'No Email'}</p>
                            {s.phone_number ? (
                              <a 
                                href={`tel:${s.phone_number}`}
                                className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-mono font-bold flex items-center gap-1 mt-0.5"
                                title={`Click to dial ${s.phone_number}`}
                              >
                                <PhoneCall className="h-3 w-3 text-blue-500" />
                                {s.phone_number}
                              </a>
                            ) : (
                              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">No Phone</p>
                            )}
                          </td>
                          <td className="px-5 py-4">
                            {s.is_suspended ? (
                              <div className="space-y-1">
                                <span className="px-2.5 py-1 bg-red-500/20 text-red-700 dark:text-red-300 font-mono text-xs rounded-full border border-red-500/40 font-bold inline-block">
                                  SUSPENDED
                                </span>
                                {s.suspension_reason && (
                                  <p className="text-[10px] text-red-600 dark:text-red-400 font-medium max-w-[200px] truncate" title={s.suspension_reason}>
                                    {s.suspension_reason}
                                  </p>
                                )}
                              </div>
                            ) : s.dispute_health ? (
                              <div className="space-y-1.5">
                                {s.dispute_health.dispute_level === 'COMPLIANCE_REVIEW' && (
                                  <div>
                                    <span 
                                      className="px-2 py-0.5 bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] rounded-md border border-indigo-500/40 font-black uppercase inline-flex items-center gap-1 shadow-sm cursor-help"
                                      title={s.dispute_health.compliance_review_reasons?.join(' \n• ') || 'Multiple risk indicators in warning zone'}
                                    >
                                      <ShieldAlert className="h-3 w-3" /> Compliance Review
                                    </span>
                                  </div>
                                )}
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {/* Dispute Rate */}
                                  <span className={`px-2 py-0.5 font-mono text-[11px] rounded-md border font-bold ${
                                    s.dispute_health.dispute_level === 'WARNING'
                                      ? 'bg-orange-500/20 text-orange-700 dark:text-orange-300 border-orange-500/40'
                                      : s.dispute_health.dispute_level === 'ALERT'
                                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                      : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                                  }`} title={`Dispute Rate: ${s.dispute_health.dispute_rate_pct}% (${s.dispute_health.dispute_count}/${s.dispute_health.total_orders})`}>
                                    Disputes: {s.dispute_health.dispute_rate_pct}%
                                  </span>
                                  {/* Dispatch Expiry Rate */}
                                  <span className={`px-2 py-0.5 font-mono text-[11px] rounded-md border font-bold ${
                                    s.dispute_health.dispatch_expiry_level === 'SUSPENSION_RISK'
                                      ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40'
                                      : s.dispute_health.dispatch_expiry_level === 'WARNING'
                                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                      : 'bg-slate-500/20 text-slate-700 dark:text-slate-300 border-slate-500/30'
                                  }`} title={`Dispatch Expiry Rate: ${s.dispute_health.dispatch_expiry_rate_pct ?? 0}% (${s.dispute_health.dispatch_expiry_count ?? 0}/${s.dispute_health.total_orders})`}>
                                    Expiry: {s.dispute_health.dispatch_expiry_rate_pct ?? 0}%
                                  </span>
                                  {/* Average Rating if present */}
                                  {s.dispute_health.avg_rating !== undefined && s.dispute_health.avg_rating !== null && (
                                    <span className={`px-2 py-0.5 font-mono text-[11px] rounded-md border font-bold ${
                                      s.dispute_health.avg_rating < 3.0
                                        ? 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-300 border-yellow-500/40'
                                        : 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/40'
                                    }`} title={`Seller Rating: ${s.dispute_health.avg_rating} ★ across ${s.dispute_health.total_reviews_count || 0} reviews`}>
                                      ★ {s.dispute_health.avg_rating}
                                    </span>
                                  )}
                                </div>
                                {s.dispute_health.total_orders !== undefined && (
                                  <p className="text-[10px] text-slate-400 font-mono">
                                    {s.dispute_health.total_orders} evaluated orders
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-500 font-mono">Normal</span>
                            )}
                          </td>
                          <td className="px-5 py-4 font-bold text-slate-900 dark:text-slate-200">{s.payment_links_count} links</td>
                          <td className="px-5 py-4 font-extrabold text-emerald-600 dark:text-emerald-400">GHS {s.completed_gmv_ghs.toFixed(2)}</td>
                          <td className="px-5 py-4 font-extrabold text-blue-600 dark:text-blue-400">GHS {s.wallet_balance_ghs.toFixed(2)}</td>
                          <td className="px-5 py-4">
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => setSelectedSellerIdModal(s.id)}
                                className="px-2.5 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-700 dark:text-blue-300 border border-blue-500/40 rounded-xl text-xs font-bold transition cursor-pointer"
                                title="Open Seller Intelligence Details"
                              >
                                Details
                              </button>
                              {s.is_suspended ? (
                                <button
                                  onClick={() => handleReinstateSeller(s.id, s.username)}
                                  className="px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 rounded-xl text-xs font-extrabold transition cursor-pointer"
                                >
                                  Reinstate
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleSuspendSeller(s.id, s.username)}
                                  className="px-3 py-1.5 bg-rose-600/20 hover:bg-rose-600/30 text-rose-700 dark:text-rose-300 border border-rose-500/40 rounded-xl text-xs font-extrabold transition cursor-pointer"
                                >
                                  Suspend
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB 5: BUYER PHONE REGISTRY ────────────────────────────────────── */}
        {activeTab === 'BUYERS' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-lg">
              <div className="relative flex-1 max-w-md w-full">
                <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  placeholder="Search buyer by phone number, name, or email..."
                  value={buyerSearch}
                  onChange={e => setBuyerSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-500 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                />
              </div>
              <ExportButton
                filename={`buyer_registry_${new Date().toISOString().split('T')[0]}`}
                title="HendAxis Trust Buyer Phone Registry Report"
                headers={buyerExportHeaders}
                data={buyers || []}
                sheetName="Buyers"
                label="Export Buyers"
              />
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xl">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 font-mono uppercase text-xs border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-5 py-4">Buyer Phone Number</th>
                      <th className="px-5 py-4">Buyer Name & Email</th>
                      <th className="px-5 py-4">Total Orders</th>
                      <th className="px-5 py-4">Active Escrow Holds</th>
                      <th className="px-5 py-4">Disputed Orders</th>
                      <th className="px-5 py-4">Total Lifetime Spend</th>
                      <th className="px-5 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                    {buyersLoading ? (
                      <tr><td colSpan={7} className="text-center py-12 text-slate-500">Loading buyers registry…</td></tr>
                    ) : buyers?.length === 0 ? (
                      <tr><td colSpan={7} className="text-center py-12 text-slate-500">No buyers found matching search.</td></tr>
                    ) : (
                      buyers?.map(b => (
                        <tr key={b.buyer_phone} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                          <td className="px-5 py-4 font-mono font-bold">
                            {b.buyer_phone ? (
                              <button 
                                type="button"
                                onClick={() => setSelectedBuyerModal({ phone: b.buyer_phone, email: b.buyer_email, name: b.buyer_name })}
                                className="text-blue-600 dark:text-blue-400 hover:underline font-mono font-bold flex items-center gap-1.5 cursor-pointer text-left"
                                title={`Inspect profile for ${b.buyer_phone}`}
                              >
                                <PhoneCall className="h-3.5 w-3.5 text-blue-500 flex-shrink-0" />
                                <span>{b.buyer_phone}</span>
                              </button>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400 font-mono text-xs">No Phone</span>
                            )}
                          </td>
                          <td className="px-5 py-4">
                            <button
                              type="button"
                              onClick={() => setSelectedBuyerModal({ phone: b.buyer_phone, email: b.buyer_email, name: b.buyer_name })}
                              className="text-left group cursor-pointer"
                              title="Inspect buyer profile"
                            >
                              <p className="font-semibold text-slate-900 dark:text-white group-hover:text-teal-600 dark:group-hover:text-teal-400 group-hover:underline transition">
                                {b.buyer_name}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">{b.buyer_email || 'No email'}</p>
                            </button>
                          </td>
                          <td className="px-5 py-4 font-bold text-slate-900 dark:text-slate-200">{b.total_orders} orders</td>
                          <td className="px-5 py-4">
                            {b.active_escrow_orders > 0 ? (
                              <span className="px-2.5 py-1 bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-bold text-xs rounded-full border border-indigo-500/30">
                                {b.active_escrow_orders} Active
                              </span>
                            ) : (
                              <span className="text-slate-500 text-xs">0 Active</span>
                            )}
                          </td>
                          <td className="px-5 py-4">
                            {b.disputed_orders > 0 ? (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold text-xs rounded-full border border-rose-500/30 font-bold">
                                {b.disputed_orders} Disputed
                              </span>
                            ) : (
                              <span className="text-slate-500 text-xs">None</span>
                            )}
                          </td>
                          <td className="px-5 py-4 font-extrabold text-emerald-600 dark:text-emerald-400">GHS {b.total_spent_ghs.toFixed(2)}</td>
                          <td className="px-5 py-4 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedBuyerModal({ phone: b.buyer_phone, email: b.buyer_email, name: b.buyer_name })}
                              className="px-3 py-1.5 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                              title="Inspect full buyer order history, dispute rate & intelligence"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Inspect</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB 6: BROADCAST MESSAGING STUDIO ─────────────────────────────── */}
        {activeTab === 'BROADCAST' && (
          <div className="max-w-3xl mx-auto space-y-6">
            {/* Global Site Announcement Banner Controls */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
                    <Megaphone className="h-5 w-5 text-amber-500" />
                    Global Site Announcement Banner
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Show or hide a site-wide banner at the top of every page for testing notices, promotions, or maintenance alerts.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={bannerEnabled}
                  onClick={() => setBannerEnabled(prev => !prev)}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    bannerEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      bannerEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <form onSubmit={handleSaveSiteBanner} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-1.5">
                      Banner Label (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={bannerBadge}
                      onChange={e => setBannerBadge(e.target.value)}
                      placeholder="e.g. Testing Mode"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-1.5">
                      Banner Message *
                    </label>
                    <input
                      type="text"
                      maxLength={500}
                      required={bannerEnabled}
                      value={bannerMessage}
                      onChange={e => setBannerMessage(e.target.value)}
                      placeholder="Enter announcement message to display across the site..."
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-2">
                    Background Colour
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {Object.entries(BANNER_COLOR_PRESETS).map(([key, preset]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setBannerColor(key)}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          bannerColor.toLowerCase() === key
                            ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-50 dark:bg-blue-950/40 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-400'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-black/15"
                          style={{ backgroundColor: preset.swatch }}
                        />
                        {preset.label}
                      </button>
                    ))}
                    <div className="flex items-center gap-2 ml-auto">
                      <label className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Custom:</label>
                      <input
                        type="color"
                        value={/^#[0-9a-f]{6}$/i.test(bannerColor) ? bannerColor : '#0363ff'}
                        onChange={e => setBannerColor(e.target.value)}
                        className="h-8 w-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                        title="Pick any custom background color"
                      />
                      <input
                        type="text"
                        value={bannerColor}
                        onChange={e => setBannerColor(e.target.value)}
                        placeholder="#0363ff"
                        className="w-24 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Preview */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-mono uppercase text-slate-500 dark:text-slate-400">
                    Live Banner Preview ({bannerEnabled ? 'Visible' : 'Hidden'})
                  </span>
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 min-h-[40px] flex items-center">
                    {bannerEnabled ? (
                      <div className="w-full">
                        <SiteBannerPreview
                          config={{
                            enabled: true,
                            badge: bannerBadge,
                            message: bannerMessage || 'Preview message...',
                            color: bannerColor,
                          }}
                        />
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 italic px-4 py-2">
                        Banner is currently hidden from visitors.
                      </p>
                    )}
                  </div>
                </div>

                {bannerSaveStatus && (
                  <div className="p-3 rounded-xl text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    {bannerSaveStatus}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingBanner}
                    className="px-5 py-2.5 bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white font-bold text-xs sm:text-sm rounded-xl transition flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {savingBanner && <RefreshCw className="h-4 w-4 animate-spin" />}
                    <span>Save Site Banner</span>
                  </button>
                </div>
              </form>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl">
              <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-2">
                <Send className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                Broadcast SMS & Email Notification Studio
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mb-6">
                Send targeted announcements, system maintenance warnings, or reminder notifications to specific user cohorts across SMS (via MNotify) and Email channels.
              </p>

              <form onSubmit={handleSendBroadcast} className="space-y-5">
                {/* Target Audience */}
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-2">Target Audience Cohort *</label>
                  <select
                    value={targetGroup}
                    onChange={e => setTargetGroup(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 font-semibold rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-blue-500"
                  >
                    <option value="ALL_USERS">All Platform Users & Buyers</option>
                    <option value="ALL_SELLERS">All Registered Sellers Only</option>
                    <option value="ALL_BUYERS">All Registered / Order Buyers Only</option>
                    <option value="USERS_WITH_ACTIVE_ESCROW">Users with Active Escrow Orders</option>
                    <option value="USERS_WITH_DISPUTES">Users with Open Disputes</option>
                    <option value="CUSTOM">Custom Recipients List (Phone / Email)</option>
                  </select>
                </div>

                {targetGroup === 'CUSTOM' && (
                  <div>
                    <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-2">Custom Recipients (Comma / Newline Separated)</label>
                    <textarea
                      rows={3}
                      value={customRecipients}
                      onChange={e => setCustomRecipients(e.target.value)}
                      placeholder="0244123456, buyer@example.com, 0501234567"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-xl p-3 text-sm focus:outline-none focus:border-blue-500 font-mono"
                    />
                  </div>
                )}

                {/* Communication Channel */}
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-2">Delivery Channels *</label>
                  <div className="grid grid-cols-3 gap-3">
                    {['SMS', 'EMAIL', 'BOTH'].map(ch => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => setChannels(ch)}
                        className={`py-2.5 rounded-xl text-xs font-bold transition border ${
                          channels === ch 
                            ? 'bg-blue-600 text-white border-blue-500 shadow-md' 
                            : 'bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-400 border-slate-300 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700'
                        }`}
                      >
                        {ch}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Subject (for Email) */}
                {(channels === 'EMAIL' || channels === 'BOTH') && (
                  <div>
                    <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-2">Email Subject Line</label>
                    <input
                      type="text"
                      value={subject}
                      onChange={e => setSubject(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}

                {/* Message Body */}
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 dark:text-slate-400 mb-2">Broadcast Message Content *</label>
                  <textarea
                    rows={4}
                    required
                    value={message}
                    onChange={e => setMessage(e.target.value)}
                    placeholder="Enter message text to broadcast..."
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-xl p-4 text-sm focus:outline-none focus:border-blue-500"
                  />
                  <div className="flex justify-between items-center text-xs text-slate-500 mt-1.5 font-mono">
                    <span>Characters: {message.length}</span>
                    <span>SMS Segments: {Math.ceil(message.length / 160) || 1}</span>
                  </div>
                </div>

                {broadcastResult && (
                  <div className={`p-4 rounded-xl text-sm font-semibold border ${
                    broadcastResult.includes('dispatched') 
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' 
                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                  }`}>
                    {broadcastResult}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={broadcastMutation.isPending}
                  className="w-full py-3.5 bg-blue-600 hover:bg-blue-500 text-white font-extrabold rounded-xl transition flex items-center justify-center gap-2 shadow-xl shadow-blue-500/20 disabled:opacity-50"
                >
                  {broadcastMutation.isPending ? <RefreshCw className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
                  {broadcastMutation.isPending ? 'Dispatching Broadcast…' : 'Send Broadcast Notification'}
                </button>
              </form>
            </div>

            {/* Live Broadcast Campaigns & Cancellation History Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Layers className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                    Campaign Delivery Status & Cancel Control
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Real-time status tracking of broadcasts. Click <strong>Stop & Cancel</strong> to immediately halt queued dispatches.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => refetchBroadcastCampaigns()}
                  className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-300 rounded-lg text-xs font-bold transition flex items-center gap-1.5 border border-slate-300 dark:border-slate-700 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Refresh History
                </button>
              </div>

              {campaignsLoading ? (
                <div className="text-center py-8 text-slate-500 text-xs font-mono">Loading campaign activity logs…</div>
              ) : campaignsList?.length === 0 ? (
                <div className="text-center py-8 text-slate-500 text-xs font-mono">No broadcast campaigns found in history.</div>
              ) : (
                <div className="space-y-3">
                  {campaignsList?.map(c => {
                    const isProcessing = c.status === 'PROCESSING' || c.status === 'PENDING';
                    const sentTotal = (c.sent_sms_count || 0) + (c.sent_email_count || 0);
                    const totalRecip = c.total_recipients || 1;
                    const progressPct = Math.min(100, Math.round((sentTotal / totalRecip) * 100));

                    return (
                      <div key={c.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border uppercase tracking-wider ${
                                c.status === 'COMPLETED'
                                  ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                  : c.status === 'PROCESSING'
                                  ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/30 animate-pulse'
                                  : c.status === 'CANCELLED'
                                  ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30'
                                  : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                              }`}>
                                {c.status}
                              </span>
                              <span className="text-xs text-slate-600 dark:text-slate-400 font-mono">{c.channels} • {c.target_group}</span>
                            </div>
                            <h5 className="text-sm font-bold text-slate-900 dark:text-white mt-1">{c.subject}</h5>
                            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 mt-0.5">{c.message}</p>
                          </div>

                          {isProcessing && (
                            <button
                              type="button"
                              onClick={() => handleCancelCampaign(c.id)}
                              disabled={cancelCampaignMutation.isPending}
                              className="bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/40 px-3 py-1.5 rounded-lg text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap"
                            >
                              <X className="h-4 w-4 text-rose-400" />
                              Stop & Cancel Broadcast
                            </button>
                          )}
                        </div>

                        {/* Progress Bar & Counters */}
                        <div className="space-y-1 font-mono text-xs">
                          <div className="flex justify-between text-slate-400 text-[11px]">
                            <span>Delivered: {sentTotal} / {c.total_recipients} recipients</span>
                            <span>{progressPct}%</span>
                          </div>
                          <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-800">
                            <div
                              className={`h-full transition-all duration-500 ${
                                c.status === 'CANCELLED' ? 'bg-rose-500' : c.status === 'COMPLETED' ? 'bg-emerald-500' : 'bg-blue-500'
                              }`}
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[10px] text-slate-500 pt-0.5">
                            <span>SMS Sent: {c.sent_sms_count} | Email Sent: {c.sent_email_count}</span>
                            <span>Created: {new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─── TAB 7: AD INVOICES & RECEIPT MANAGEMENT ──────────────────────── */}
        {activeTab === 'AD_INVOICES' && (
          <div className="space-y-6">
            {/* Header Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Zap className="h-5 w-5 text-amber-500 fill-amber-500" />
                  Marketplace Directory Ad Invoices & Receipts
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  View official store promotion tax invoices, track ad revenue receipts, and manually resend receipt emails to sellers.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <ExportButton
                  data={adInvoices}
                  headers={adInvoicesExportHeaders}
                  title="Marketplace Directory Ad Invoices"
                  filename={`hendaxis_ad_invoices_${new Date().toISOString().slice(0, 10)}`}
                />
              </div>
            </div>

            {/* Filter Search Bar */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-md flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search invoice number, seller name, email, phone, or payment reference..."
                  value={adInvoicesSearch}
                  onChange={e => setAdInvoicesSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-200 text-xs rounded-xl pl-10 pr-4 py-2.5 focus:outline-none focus:border-blue-500"
                />
              </div>
              <button
                onClick={fetchAdInvoices}
                className="px-4 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingAdInvoices ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {/* Invoices Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase text-slate-500 dark:text-slate-400">
                      <th className="py-3.5 px-4 font-bold">Invoice # & Date</th>
                      <th className="py-3.5 px-4 font-bold">Billed Seller</th>
                      <th className="py-3.5 px-4 font-bold">Ad Plan & Active Window</th>
                      <th className="py-3.5 px-4 font-bold">Payment Method & Ref</th>
                      <th className="py-3.5 px-4 font-bold text-right">Amount Paid</th>
                      <th className="py-3.5 px-4 font-bold text-center">Actions / Manual Email</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {loadingAdInvoices ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">
                          <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-blue-600" />
                          Loading advertisement invoices...
                        </td>
                      </tr>
                    ) : adInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">
                          No advertisement invoices found.
                        </td>
                      </tr>
                    ) : (
                      adInvoices.map((inv) => (
                        <tr key={inv.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition">
                          <td className="py-4 px-4">
                            <span className="block font-mono font-bold text-slate-900 dark:text-white">
                              {inv.invoice_number}
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {new Date(inv.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                            </span>
                          </td>

                          <td className="py-4 px-4">
                            <span className="block font-semibold text-slate-900 dark:text-slate-100">
                              @{inv.seller_username}
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                              {inv.seller_email || 'No email provided'}
                            </span>
                          </td>

                          <td className="py-4 px-4">
                            <span className="inline-block bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold px-2 py-0.5 rounded text-[11px] mb-1">
                              {inv.duration_days} Days Ad
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                              {new Date(inv.advertised_from).toLocaleDateString()} - {new Date(inv.advertised_until).toLocaleDateString()}
                            </span>
                          </td>

                          <td className="py-4 px-4">
                            <span className="block font-semibold text-slate-800 dark:text-slate-200">
                              {inv.payment_method === 'WALLET' ? 'Wallet Balance' : 'Paystack Gateway'}
                            </span>
                            <span className="block font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[140px]">
                              {inv.reference_code}
                            </span>
                          </td>

                          <td className="py-4 px-4 text-right">
                            <span className="font-extrabold text-emerald-600 dark:text-emerald-400 text-sm">
                              GHS {inv.amount_ghs.toFixed(2)}
                            </span>
                          </td>

                          <td className="py-4 px-4 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <a
                                href={`/ad-invoice/${inv.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-lg text-xs transition cursor-pointer"
                              >
                                View Invoice
                              </a>

                              <button
                                onClick={() => handleResendAdInvoiceEmail(inv.id)}
                                disabled={resendingEmailId === inv.id}
                                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg text-xs transition flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                              >
                                {resendingEmailId === inv.id ? (
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Send className="h-3.5 w-3.5" />
                                )}
                                Resend Email
                              </button>
                            </div>

                            {resendEmailMsg?.id === inv.id && (
                              <div className={`mt-1.5 text-[11px] font-semibold ${resendEmailMsg.error ? 'text-rose-600' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                {resendEmailMsg.text}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB 8: GATEWAY & LOGISTICS SYSTEM SETTINGS ───────────────────── */}
        {activeTab === 'SETTINGS' && (
          <div className="max-w-4xl mx-auto space-y-8">
            {/* Header & Status Alert */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl flex items-center justify-between">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="h-6 w-6 text-amber-600 dark:text-amber-400" />
                  Live Platform Configuration & Gateway Controls
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Switch the active payment processing engine in real-time and toggle supported shipping channels & carrier options.
                </p>
              </div>
              <button
                onClick={fetchSettings}
                className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 transition flex items-center gap-1.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingSettings ? 'animate-spin' : ''}`} />
                Reload
              </button>
            </div>

            {settingsSaveMsg && (
              <div className={`p-4 rounded-xl text-sm font-semibold border ${
                settingsSaveMsg.includes('successfully') 
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' 
                  : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
              }`}>
                {settingsSaveMsg}
              </div>
            )}

            {/* Section 1: Active Payment Gateway Switcher & Failover Architecture */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white">Active Payment Provider Engine</h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400">Select which payment processing provider handles incoming buyer checkout payments and configure provider fee rates.</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 text-xs font-mono font-bold px-3 py-1 rounded-full">
                    Payout Fee: {platformSettings.payout_transfer_fee_percent ?? 1.95}% | Collection: {platformSettings.gateway_processing_fee_percent ?? platformSettings.payout_transfer_fee_percent ?? 1.95}%
                  </span>
                  <span className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20 text-xs font-mono font-bold px-3 py-1 rounded-full uppercase">
                    Primary: {platformSettings.primary_payment_gateway || platformSettings.active_payment_gateway}
                  </span>
                </div>
              </div>

              {/* Hierarchical Gateway Failover Architecture Controls */}
              <div className="bg-slate-50 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-500" />
                      Hierarchical Multi-Gateway Failover Architecture
                    </h5>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Rank your payment gateways so that if the primary engine encounters MoMo telco downtime or network errors, checkout automatically and seamlessly fails over to the secondary or tertiary engine.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const newEnabled = !(platformSettings.gateway_failover_enabled ?? true);
                        handleUpdateSettings({ gateway_failover_enabled: newEnabled });
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition border cursor-pointer ${
                        (platformSettings.gateway_failover_enabled ?? true)
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30'
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full ${
                        (platformSettings.gateway_failover_enabled ?? true) ? 'bg-emerald-500' : 'bg-amber-500'
                      }`} />
                      {(platformSettings.gateway_failover_enabled ?? true) ? 'Auto-Failover Active' : 'Failover Disabled'}
                    </button>
                  </div>
                </div>

                {/* 3-Tier Priority Selection Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Primary (Rank 1) */}
                  <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-blue-500/40 dark:border-blue-500/40 shadow-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono font-extrabold uppercase px-2 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                        Rank 1 • Primary
                      </span>
                      <span className="text-[10px] font-bold text-slate-400">Default Engine</span>
                    </div>
                    <label className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                      Primary Gateway
                    </label>
                    <select
                      value={platformSettings.primary_payment_gateway || platformSettings.active_payment_gateway || 'PAYSTACK'}
                      onChange={(e) => {
                        const val = e.target.value;
                        handleGatewaySwitch(val);
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-bold rounded-lg p-2 outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="PAYSTACK">Paystack (Cards + MoMo)</option>
                      <option value="APPSNMOBILE">AppsNMobile (Orchard MoMo)</option>
                      <option value="HUBTEL">Hubtel Ghana PSP</option>
                    </select>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      All standard checkouts attempt this engine first.
                    </p>
                  </div>

                  {/* Secondary (Rank 2) */}
                  <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono font-extrabold uppercase px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
                        Rank 2 • Secondary
                      </span>
                      <span className="text-[10px] font-bold text-slate-400">First Failover</span>
                    </div>
                    <label className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                      Secondary Gateway
                    </label>
                    <select
                      value={platformSettings.secondary_payment_gateway || 'APPSNMOBILE'}
                      onChange={(e) => {
                        const val = e.target.value === 'NONE' ? null : e.target.value;
                        handleUpdateSettings({ secondary_payment_gateway: val });
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-bold rounded-lg p-2 outline-none focus:ring-2 focus:ring-amber-500"
                    >
                      <option value="APPSNMOBILE">AppsNMobile (Orchard MoMo)</option>
                      <option value="PAYSTACK">Paystack (Cards + MoMo)</option>
                      <option value="HUBTEL">Hubtel Ghana PSP</option>
                      <option value="NONE">-- Disabled (No Secondary) --</option>
                    </select>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Attempted automatically if primary engine is unreachable.
                    </p>
                  </div>

                  {/* Tertiary (Rank 3) */}
                  <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono font-extrabold uppercase px-2 py-0.5 rounded bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-500/20">
                        Rank 3 • Tertiary
                      </span>
                      <span className="text-[10px] font-bold text-slate-400">Last Resort</span>
                    </div>
                    <label className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                      Tertiary Gateway
                    </label>
                    <select
                      value={platformSettings.tertiary_payment_gateway || 'HUBTEL'}
                      onChange={(e) => {
                        const val = e.target.value === 'NONE' ? null : e.target.value;
                        handleUpdateSettings({ tertiary_payment_gateway: val });
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-bold rounded-lg p-2 outline-none focus:ring-2 focus:ring-purple-500"
                    >
                      <option value="HUBTEL">Hubtel Ghana PSP</option>
                      <option value="APPSNMOBILE">AppsNMobile (Orchard MoMo)</option>
                      <option value="PAYSTACK">Paystack (Cards + MoMo)</option>
                      <option value="NONE">-- Disabled (No Tertiary) --</option>
                    </select>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Final fallback if both primary and secondary fail.
                    </p>
                  </div>
                </div>

                {/* Visual Failover Flow Breadcrumb */}
                <div className="bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    Live Checkout Route:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-bold">
                    <span className="px-2.5 py-1 rounded-md bg-blue-500 text-white shadow-2xs">
                      1. {platformSettings.primary_payment_gateway || platformSettings.active_payment_gateway || 'PAYSTACK'}
                    </span>
                    {(platformSettings.gateway_failover_enabled ?? true) && (
                      <>
                        <span className="text-slate-400">➔</span>
                        <span className="px-2.5 py-1 rounded-md bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                          2. {platformSettings.secondary_payment_gateway || 'APPSNMOBILE'}
                        </span>
                        <span className="text-slate-400">➔</span>
                        <span className="px-2.5 py-1 rounded-md bg-purple-500/20 text-purple-800 dark:text-purple-300 border border-purple-500/30">
                          3. {platformSettings.tertiary_payment_gateway || 'HUBTEL'}
                        </span>
                      </>
                    )}
                    {!(platformSettings.gateway_failover_enabled ?? true) && (
                      <span className="px-2 py-0.5 text-[10px] rounded bg-slate-200 dark:bg-slate-800 text-slate-500 italic">
                        (Failover Disabled)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                {[
                  { id: 'PAYSTACK', title: 'Paystack Multi-Channel', desc: 'MoMo (MTN, Telecel, AT) & Cards (Visa, Mastercard)', badge: 'Default' },
                  { id: 'APPSNMOBILE', title: 'AppsNMobile (The Orchard)', desc: 'Direct MoMo Collections & Bulk Disbursement Engine', badge: 'Disbursements' },
                  { id: 'HUBTEL', title: 'Hubtel Ghana PSP', desc: 'Hubtel POS, Direct MoMo & Bank Card Gateways', badge: 'Alternative' }
                ].map(gw => {
                  const primaryGw = platformSettings.primary_payment_gateway || platformSettings.active_payment_gateway || 'PAYSTACK';
                  const secondaryGw = platformSettings.secondary_payment_gateway || 'APPSNMOBILE';
                  const tertiaryGw = platformSettings.tertiary_payment_gateway || 'HUBTEL';
                  const isActive = primaryGw === gw.id;
                  const gwRates = getGatewayRates(gw.id);

                  let rankBadge = 'Unranked';
                  let rankBadgeClass = 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-400';
                  if (gw.id === primaryGw) {
                    rankBadge = 'Rank 1 • Primary Engine';
                    rankBadgeClass = 'bg-blue-600 text-white';
                  } else if (gw.id === secondaryGw) {
                    rankBadge = 'Rank 2 • Secondary Failover';
                    rankBadgeClass = 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30';
                  } else if (gw.id === tertiaryGw) {
                    rankBadge = 'Rank 3 • Tertiary Failover';
                    rankBadgeClass = 'bg-purple-500/20 text-purple-800 dark:text-purple-300 border border-purple-500/30';
                  }

                  return (
                    <div
                      key={gw.id}
                      onClick={() => handleGatewaySwitch(gw.id)}
                      className={`p-5 rounded-2xl border cursor-pointer transition flex flex-col justify-between ${
                        isActive
                          ? 'bg-blue-50 dark:bg-blue-600/15 border-blue-500 shadow-lg shadow-blue-500/10'
                          : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${rankBadgeClass}`}>
                            {rankBadge}
                          </span>
                          {isActive && <CheckCircle2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />}
                        </div>
                        <h5 className="font-bold text-slate-900 dark:text-slate-100 text-sm mb-1">{gw.title}</h5>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{gw.desc}</p>

                        {/* Provider Rate Summary Pills */}
                        <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 grid grid-cols-3 gap-1.5 text-[10px]">
                          <div className="bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1">
                            <span className="text-slate-400 block">Payout Fee</span>
                            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{gwRates.payout_fee_percent}%</span>
                          </div>
                          <div className="bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1">
                            <span className="text-slate-400 block">Collection</span>
                            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{gwRates.collection_fee_percent}%</span>
                          </div>
                          <div className="bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1">
                            <span className="text-slate-400 block">Flat Fee</span>
                            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">GHS {gwRates.flat_payout_fee_ghs.toFixed(2)}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        className={`w-full mt-4 py-2 rounded-xl text-xs font-bold transition border ${
                          isActive
                            ? 'bg-blue-600 text-white border-blue-500'
                            : 'bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {isActive ? 'Active Primary Engine' : 'Set as Primary & Configure'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Active Provider Fee Rate Inputs */}
              <div className="bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-2">
                      💳 Active Provider Fee Rates ({platformSettings.active_payment_gateway || 'PAYSTACK'})
                    </h5>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Configure the variable processing and transfer fee rates charged by {platformSettings.active_payment_gateway || 'PAYSTACK'}. These rates automatically apply to withdrawals, refunds, cancellation deductions, and fee calculators across the platform.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* 1. Payment Provider Payout Fee Rate (%) */}
                  <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                      Payment Provider Payout Fee Rate (%)
                    </label>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Transfer fee % when disbursing payouts or refunding to Mobile Money / Bank (In-App Wallet remains 0% FREE).
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="15"
                        value={platformSettings.payout_transfer_fee_percent ?? 1.95}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value) >= 0 ? parseFloat(e.target.value) : 0;
                          const activeGw = platformSettings.active_payment_gateway || 'PAYSTACK';
                          const currentGwRates = getGatewayRates(activeGw);
                          handleUpdateSettings({
                            payout_transfer_fee_percent: val,
                            provider_fee_rates: {
                              ...(platformSettings.provider_fee_rates || DEFAULT_PROVIDER_RATES),
                              [activeGw]: { ...currentGwRates, payout_fee_percent: val },
                            },
                          });
                        }}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-1.5 w-24 font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                      <span className="text-xs font-bold text-slate-600 dark:text-slate-400">%</span>
                    </div>
                  </div>

                  {/* 2. Payment Provider Collection / Processing Fee Rate (%) */}
                  <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                      Collection / Processing Fee Rate (%)
                    </label>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Gateway collection fee % charged on incoming checkout payments and deducted on order cancellations.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="15"
                        value={platformSettings.gateway_processing_fee_percent ?? platformSettings.payout_transfer_fee_percent ?? 1.95}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value) >= 0 ? parseFloat(e.target.value) : 0;
                          const activeGw = platformSettings.active_payment_gateway || 'PAYSTACK';
                          const currentGwRates = getGatewayRates(activeGw);
                          handleUpdateSettings({
                            gateway_processing_fee_percent: val,
                            provider_fee_rates: {
                              ...(platformSettings.provider_fee_rates || DEFAULT_PROVIDER_RATES),
                              [activeGw]: { ...currentGwRates, collection_fee_percent: val },
                            },
                          });
                        }}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-1.5 w-24 font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                      <span className="text-xs font-bold text-slate-600 dark:text-slate-400">%</span>
                    </div>
                  </div>

                  {/* 3. Flat Payout Transfer Fee (GHS) */}
                  <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                      Flat Payout Transfer Fee (GHS)
                    </label>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Optional fixed GHS fee charged per transfer by the payment provider (0.00 if percentage-only).
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.50"
                        min="0"
                        max="100"
                        value={platformSettings.payout_transfer_fee_ghs ?? 0}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value) >= 0 ? parseFloat(e.target.value) : 0;
                          const activeGw = platformSettings.active_payment_gateway || 'PAYSTACK';
                          const currentGwRates = getGatewayRates(activeGw);
                          handleUpdateSettings({
                            payout_transfer_fee_ghs: val,
                            provider_fee_rates: {
                              ...(platformSettings.provider_fee_rates || DEFAULT_PROVIDER_RATES),
                              [activeGw]: { ...currentGwRates, flat_payout_fee_ghs: val },
                            },
                          });
                        }}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-1.5 w-24 font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                      <span className="text-xs font-bold text-slate-600 dark:text-slate-400">GHS</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Section 2: Shipping Channel Toggles */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
                <h4 className="text-base font-bold text-slate-900 dark:text-white">Allowed Delivery Channels</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">Enable or disable entire delivery fulfillment methods across the platform.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { id: 'COURIER_API', label: 'Path A: Formal Courier API', desc: 'Tracking URL generation, webhook delivery confirmations & carrier status polling.' },
                  { id: 'INFORMAL_BUS', label: 'Path B: Informal Bus / Station OTP', desc: 'Driver info SMS, buyer Secret 6-Digit OTP verification & station collection.' }
                ].map(method => {
                  const isEnabled = platformSettings.enabled_delivery_methods.includes(method.id);
                  return (
                    <div key={method.id} className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <div className="pr-4">
                        <span className="font-bold text-sm text-slate-800 dark:text-slate-200 block mb-0.5">{method.label}</span>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{method.desc}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = isEnabled
                            ? platformSettings.enabled_delivery_methods.filter(m => m !== method.id)
                            : [...platformSettings.enabled_delivery_methods, method.id];
                          handleUpdateSettings({ enabled_delivery_methods: updated });
                        }}
                        className={`w-12 h-6 rounded-full transition p-1 flex items-center ${
                          isEnabled ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                        }`}
                      >
                        <div className="w-4 h-4 rounded-full bg-white shadow-md" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Section 3: Courier Carrier Activation Toggles */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
                <h4 className="text-base font-bold text-slate-900 dark:text-white">Formal Courier Options (Path A)</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">Toggle individual courier providers available for seller selection in the dispatch modal.</p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { id: 'DHL', label: 'DHL Express', color: 'text-amber-600 dark:text-amber-400' },
                  { id: 'FEDEX', label: 'FedEx Express', color: 'text-purple-600 dark:text-purple-400' },
                  { id: 'UPS', label: 'UPS', color: 'text-amber-700 dark:text-amber-500' },
                  { id: 'EMS', label: 'EMS / Ghana Post', color: 'text-blue-600 dark:text-blue-400' },
                  { id: 'SPEEDAF', label: 'Speedaf Express', color: 'text-rose-600 dark:text-rose-400' },
                  { id: 'OTHERS', label: 'Others (Custom Courier)', color: 'text-slate-700 dark:text-slate-300' }
                ].map(c => {
                  const isEnabled = platformSettings.enabled_carriers.includes(c.id);
                  return (
                    <div
                      key={c.id}
                      onClick={() => {
                        const updated = isEnabled
                          ? platformSettings.enabled_carriers.filter(x => x !== c.id)
                          : [...platformSettings.enabled_carriers, c.id];
                        handleUpdateSettings({ enabled_carriers: updated });
                      }}
                      className={`p-3.5 rounded-xl border cursor-pointer transition flex items-center justify-between ${
                        isEnabled
                          ? 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700'
                          : 'bg-slate-50/50 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-50'
                      }`}
                    >
                      <div>
                        <span className={`text-xs font-bold block ${c.color}`}>{c.label}</span>
                        <span className="text-[10px] font-mono text-slate-500">{isEnabled ? '● Active' : '○ Disabled'}</span>
                      </div>
                      <div className={`w-9 h-5 rounded-full transition p-0.5 flex items-center ${
                        isEnabled ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                      }`}>
                        <div className="w-3.5 h-3.5 rounded-full bg-white shadow-sm" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Section 4: Shipping & Inspection Timelines Control */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex items-center justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Zap className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                    Order Shipping & Inspection Timelines
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400">Configure auto-cancellation limits, auto-delivery thresholds, and tier-based inspection windows.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* 1. Shipping Timeout Days */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    Shipping / Dispatch Expiry (Days)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    If seller fails to ship order within this time limit, order auto-cancels with 100% buyer refund.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="1"
                      max="30"
                      value={platformSettings.shipping_timeout_days ?? 4}
                      onChange={(e) => handleUpdateSettings({ shipping_timeout_days: parseInt(e.target.value) || 4 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Days</span>
                  </div>
                </div>

                {/* 1b. Unpaid Transaction Auto-Archive Limit */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    Unpaid Transaction Auto-Archive Limit (Days)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Background polling checks gateway status during this window. After this limit, unpaid transactions auto-archive from active seller view.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="1"
                      max="30"
                      value={platformSettings.unpaid_auto_archive_days ?? 3}
                      onChange={(e) => handleUpdateSettings({ unpaid_auto_archive_days: parseInt(e.target.value) || 3 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Days</span>
                  </div>
                </div>


                {/* 2. Informal Bus Auto-Delivery Hours */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    Auto-Delivery Confirmation Window (Hours)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    If buyer does not confirm receipt after station dispatch, system auto-marks item as Delivered after this window.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="1"
                      max="168"
                      value={platformSettings.auto_delivery_hours ?? 48}
                      onChange={(e) => handleUpdateSettings({ auto_delivery_hours: parseInt(e.target.value) || 48 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Hours</span>
                  </div>
                </div>

                {/* 3 & 4. Return Policy — managed in code, not a runtime dial */}
                <div className="bg-amber-50 dark:bg-amber-950/30 p-4 rounded-xl border border-amber-200 dark:border-amber-800/50 space-y-2">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 text-amber-600 dark:text-amber-400 shrink-0">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>
                    </div>
                    <div>
                      <span className="text-xs font-bold text-amber-700 dark:text-amber-400 block">Return Policy Settings — Managed in Code</span>
                      <p className="text-[11px] text-amber-700/80 dark:text-amber-500/90 mt-0.5">
                        <strong>Item Return Dispatch Limit</strong> (currently <strong>{platformSettings.return_dispatch_days ?? 2} days</strong>) and <strong>Return Auto-Refund Window</strong> (currently <strong>{platformSettings.return_auto_refund_hours ?? 48} hours</strong>) are intentionally locked from runtime editing. These define your legal return obligation to buyers — changing them on the fly could create unpredictable outcomes for in-flight returns and expose the platform to disputes. To adjust them, update <code className="font-mono bg-amber-100 dark:bg-amber-900/50 px-1 rounded">DEFAULT_SYSTEM_SETTINGS</code> in <code className="font-mono bg-amber-100 dark:bg-amber-900/50 px-1 rounded">escrow/api.py</code> and redeploy.
                      </p>
                    </div>
                  </div>
                </div>


                {/* 5. Delivery OTP Verification Lock Window (Hours) */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    Delivery OTP Verification Lock Window (Hours)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Delay after dispatch before seller can submit buyer's delivery OTP (prevents seller pressuring buyer prematurely).
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="0"
                      max="168"
                      value={platformSettings.otp_reveal_delay_hours ?? 24}
                      onChange={(e) => handleUpdateSettings({ otp_reveal_delay_hours: parseInt(e.target.value) >= 0 ? parseInt(e.target.value) : 24 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Hours</span>
                  </div>
                </div>

                {/* 6. Request Arbiter Decision Escalation Window (Hours) */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    ⚡ Request Arbiter Decision Window (Hours)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Delay after dispute is opened before buyer and seller can click 'Request Arbiter Decision' to move dispute to top queue.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="1"
                      max="168"
                      value={platformSettings.arbiter_escalation_hours ?? 48}
                      onChange={(e) => handleUpdateSettings({ arbiter_escalation_hours: parseInt(e.target.value) || 48 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Hours (Default 48)</span>
                  </div>
                </div>

              </div>

              {/* Inspection Period Tiers */}
              <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <h5 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">Tiered Inspection Windows (Based on Order Amount)</h5>
                
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Tier 1 */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase font-mono block">Tier 1: Standard Orders</span>
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                      <span>Order Value &lt;</span>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-500">GHS</span>
                        <input
                          type="number"
                          value={platformSettings.inspection_tier1_threshold ?? 2000}
                          onChange={(e) => handleUpdateSettings({ inspection_tier1_threshold: parseFloat(e.target.value) || 2000 })}
                          className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2 py-1 w-20 font-mono text-right"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 pt-1">
                      <span>Inspection Duration:</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          value={platformSettings.inspection_tier1_hours ?? 24}
                          onChange={(e) => handleUpdateSettings({ inspection_tier1_hours: parseInt(e.target.value) || 24 })}
                          className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2 py-1 w-16 font-mono text-right font-bold text-emerald-600 dark:text-emerald-400"
                        />
                        <span className="text-[10px]">hrs</span>
                      </div>
                    </div>
                  </div>

                  {/* Tier 2 */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 uppercase font-mono block">Tier 2: Mid-Value Orders</span>
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                      <span>Order Value &lt;</span>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-500">GHS</span>
                        <input
                          type="number"
                          value={platformSettings.inspection_tier2_threshold ?? 10000}
                          onChange={(e) => handleUpdateSettings({ inspection_tier2_threshold: parseFloat(e.target.value) || 10000 })}
                          className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2 py-1 w-20 font-mono text-right"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 pt-1">
                      <span>Inspection Duration:</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          value={platformSettings.inspection_tier2_hours ?? 48}
                          onChange={(e) => handleUpdateSettings({ inspection_tier2_hours: parseInt(e.target.value) || 48 })}
                          className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2 py-1 w-16 font-mono text-right font-bold text-emerald-600 dark:text-emerald-400"
                        />
                        <span className="text-[10px]">hrs</span>
                      </div>
                    </div>
                  </div>

                  {/* Tier 3 */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase font-mono block">Tier 3: High-Value Orders</span>
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                      <span>Order Value &ge;</span>
                      <span className="font-mono text-slate-800 dark:text-slate-300 font-bold">GHS {(platformSettings.inspection_tier2_threshold ?? 10000).toLocaleString()}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 pt-1">
                      <span>Inspection Duration:</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          value={platformSettings.inspection_tier3_hours ?? 72}
                          onChange={(e) => handleUpdateSettings({ inspection_tier3_hours: parseInt(e.target.value) || 72 })}
                          className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2 py-1 w-16 font-mono text-right font-bold text-emerald-600 dark:text-emerald-400"
                        />
                        <span className="text-[10px]">hrs</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 5: Seller Rating Governance Thresholds */}
              <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
                  <h5 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-500" />
                    Seller Rating Governance & Automated Account Suspension
                  </h5>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Define thresholds for seller rating health warnings and automated risk lockouts based on aggregated seller reviews.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Rating Warning Threshold */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase font-mono block">
                        Rating Warning Threshold
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 3.0 ★</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Sellers whose rating drops below this threshold receive an inline caution banner and alert email.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.1"
                        min="1.0"
                        max="5.0"
                        value={platformSettings.seller_rating_warning_threshold ?? 3.0}
                        onChange={(e) => handleUpdateSettings({ seller_rating_warning_threshold: parseFloat(e.target.value) || 3.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">Stars (1.0 – 5.0)</span>
                    </div>
                  </div>

                  {/* Rating Suspension Threshold */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-rose-300 dark:border-rose-900/60 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 uppercase font-mono block">
                        Rating Auto-Suspension Threshold
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 2.0 ★</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Sellers whose rating falls below this threshold are automatically locked out and links disabled until an appeal is approved.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.1"
                        min="1.0"
                        max="5.0"
                        value={platformSettings.seller_rating_suspension_threshold ?? 2.0}
                        onChange={(e) => handleUpdateSettings({ seller_rating_suspension_threshold: parseFloat(e.target.value) || 2.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-rose-600 dark:text-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">Stars (&lt; Warning)</span>
                    </div>
                    <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 rounded-lg px-2.5 py-1.5 mt-1">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-rose-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>
                      <span className="text-[10px] text-rose-700 dark:text-rose-400 font-semibold">Live impact — changing this immediately affects all sellers currently under review. Notify sellers before lowering this value.</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 6: Seller Dispute Rate Governance Thresholds */}
              <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
                  <h5 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-rose-500" />
                    Seller Dispute Rate Governance & Automated Risk Controls
                  </h5>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Configure sample size evaluation rules and dispute rate percentage thresholds for seller alert, warning, and automatic account suspension across 30-day, 15-tx, and lifetime windows.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {/* Min Sample Size */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase font-mono block">
                        Min Sample Size
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 5</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Minimum paid transactions required before dispute rate is evaluated.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={platformSettings.dispute_min_sample_size ?? 5}
                        onChange={(e) => handleUpdateSettings({ dispute_min_sample_size: parseInt(e.target.value) || 5 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-blue-600 dark:text-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">Txns</span>
                    </div>
                  </div>

                  {/* Alert Threshold % */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-yellow-600 dark:text-yellow-400 uppercase font-mono block">
                        Alert Threshold
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 20%</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Dispute rate (≥) triggering low-level caution notification on seller dashboard.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.5"
                        min="1.0"
                        max="99.0"
                        value={platformSettings.dispute_alert_threshold ?? 20.0}
                        onChange={(e) => handleUpdateSettings({ dispute_alert_threshold: parseFloat(e.target.value) || 20.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-yellow-600 dark:text-yellow-400 focus:outline-none focus:ring-2 focus:ring-yellow-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">%</span>
                    </div>
                  </div>

                  {/* Warning Threshold % */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase font-mono block">
                        Warning Threshold
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 30%</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Dispute rate (≥) triggering elevated warning banner and email warning.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.5"
                        min="1.0"
                        max="99.0"
                        value={platformSettings.dispute_warning_threshold ?? 30.0}
                        onChange={(e) => handleUpdateSettings({ dispute_warning_threshold: parseFloat(e.target.value) || 30.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">%</span>
                    </div>
                  </div>

                  {/* Auto-Suspension Threshold % */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-rose-300 dark:border-rose-900/60 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 uppercase font-mono block">
                        Auto-Suspension
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 40%</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Dispute rate (≥) triggering instant account suspension and link disabling.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.5"
                        min="1.0"
                        max="99.0"
                        value={platformSettings.dispute_suspension_threshold ?? 40.0}
                        onChange={(e) => handleUpdateSettings({ dispute_suspension_threshold: parseFloat(e.target.value) || 40.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-rose-600 dark:text-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">%</span>
                    </div>
                    <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 rounded-lg px-2.5 py-1.5 mt-1">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-rose-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>
                      <span className="text-[10px] text-rose-700 dark:text-rose-400 font-semibold">Live impact — sellers at this threshold will be auto-suspended immediately upon next health check. Communicate policy changes before adjusting.</span>
                    </div>
                  </div>

                  {/* Retraction Auto-Release Grace Window */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 md:col-span-2 lg:col-span-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase font-mono block">
                        Retraction Grace Release Window
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 24 hrs</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      When a buyer retracts an active dispute to settle privately, funds are automatically released to the seller after this window.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        min="1"
                        max="168"
                        value={platformSettings.dispute_retraction_release_hours ?? 24}
                        onChange={(e) => handleUpdateSettings({ dispute_retraction_release_hours: parseInt(e.target.value) || 24 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-emerald-600 dark:text-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">Hours before payout</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 7: Dispatch Expiry Governance & Auto-Suspension */}
              <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
                  <h5 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
                    <Clock className="h-4 w-4 text-amber-500" />
                    Dispatch Expiry Governance & Auto-Suspension Thresholds
                  </h5>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Configure non-dispatch timeout rate percentage thresholds. Sellers who fail to dispatch items before the deadline will be warned or automatically suspended when minimum sample size requirements are met.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Warning Threshold % */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase font-mono block">
                        Dispatch Expiry Warning Threshold
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 20%</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Non-dispatch rate (≥) triggering warning banner on seller dashboard.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.5"
                        min="1.0"
                        max="99.0"
                        value={platformSettings.dispatch_expiry_warning_threshold ?? 20.0}
                        onChange={(e) => handleUpdateSettings({ dispatch_expiry_warning_threshold: parseFloat(e.target.value) || 20.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">%</span>
                    </div>
                  </div>

                  {/* Auto-Suspension Threshold % */}
                  <div className="bg-white dark:bg-slate-900/80 p-3.5 rounded-xl border border-rose-300 dark:border-rose-900/60 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 uppercase font-mono block">
                        Dispatch Expiry Auto-Suspension
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">Default: 35%</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Non-dispatch rate (≥) triggering instant seller account suspension and link disabling.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.5"
                        min="1.0"
                        max="99.0"
                        value={platformSettings.dispatch_expiry_suspension_threshold ?? 35.0}
                        onChange={(e) => handleUpdateSettings({ dispatch_expiry_suspension_threshold: parseFloat(e.target.value) || 35.0 })}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 w-20 font-mono font-bold text-rose-600 dark:text-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-400 font-bold">%</span>
                    </div>
                    <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 rounded-lg px-2.5 py-1.5 mt-1">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-rose-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>
                      <span className="text-[10px] text-rose-700 dark:text-rose-400 font-semibold">Live impact — sellers with expiry rate ≥ 35% will be auto-suspended on the next monitoring cycle.</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Section 5: Buyer Order Cancellation & Safety Buffers */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex items-center justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                    Buyer Order Cancellation & Safety Buffers
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Configure buyer self-cancellation rules, seller response grace windows, post-cancellation payout hold buffers, monthly anti-abuse caps, and gateway refund transfer fee rates.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* 1. Buyer Instant Cancel Window (Hours) */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    ⚡ Buyer Instant Cancel Window (Hours)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Buyers can self-cancel immediately and receive refund if undispatched within this window without needing seller approval.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="1"
                      max="48"
                      value={platformSettings.buyer_instant_cancel_window_hours ?? 2}
                      onChange={(e) => handleUpdateSettings({ buyer_instant_cancel_window_hours: parseInt(e.target.value) || 2 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Hours (Default 2)</span>
                  </div>
                </div>

                {/* 2. Seller Cancellation Response Window (Hours) */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    ⏳ Seller Cancellation Response Window (Hours)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    After the instant window, buyer cancellation requests give seller this time to respond before Celery auto-cancels and refunds.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="1"
                      max="48"
                      value={platformSettings.seller_cancel_response_window_hours ?? 6}
                      onChange={(e) => handleUpdateSettings({ seller_cancel_response_window_hours: parseInt(e.target.value) || 6 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Hours (Default 6)</span>
                  </div>
                </div>

                {/* 3. Seller Dispatch Confirmation Grace Period (Minutes) */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    ⏱️ Seller Dispatch Grace Window (Minutes)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    When a buyer requests cancellation, the seller has this grace period to report prior dispatch before cancellation auto-confirms.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="5"
                      max="360"
                      value={platformSettings.cancellation_dispatch_grace_minutes ?? 90}
                      onChange={(e) => handleUpdateSettings({ cancellation_dispatch_grace_minutes: parseInt(e.target.value) || 90 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Minutes (Default 90)</span>
                  </div>
                </div>

                {/* 4. Post-Cancellation Safety Payout Hold Window (Minutes) */}
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    🛡️ Safety Payout Hold Buffer (Minutes)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    After cancellation is confirmed, outbound payout is held for this duration during which the seller can report prior dispatch to freeze payout for arbitration.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="5"
                      max="14400"
                      value={platformSettings.cancellation_payout_hold_minutes ?? platformSettings.cancellation_payout_hold_hours ?? 90}
                      onChange={(e) => handleUpdateSettings({ cancellation_payout_hold_minutes: parseInt(e.target.value) || 90 })}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 w-24 font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Minutes (Default 90)</span>
                  </div>
                </div>
              </div>
            </div>

          </div>
        )}

        {/* ─── TAB: PROMOTIONS, REWARD TOKENS & PROMO ENGINE ───────────────── */}
        {activeTab === 'PROMOTIONS' && (
          <div className="max-w-6xl mx-auto space-y-6">
            <AdminPromotionsManager
              platformSettings={platformSettings}
              onUpdateSettings={handleUpdateSettings}
              onInspectTransaction={(txnId) => setSelectedTxnId(txnId)}
            />
          </div>
        )}

        {/* ─── TAB: ARBITER COMPENSATION & PAYOUTS ────────────────────────────── */}
        {activeTab === 'ARBITER_PAYOUTS' && (
          <AdminArbiterPayouts />
        )}

        {/* ─── TAB: STAFF & ROLE MANAGEMENT ────────────────────────────────────── */}
        {activeTab === 'STAFF' && (
          <AdminStaffManagement />
        )}

        </main>
      </div>

      {/* ─── MODAL: GATEWAY SWITCH CONFIRMATION ─────────────────────────────── */}
      {gatewayConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-amber-500/40 rounded-2xl max-w-md w-full shadow-2xl overflow-y-auto max-h-[90vh] my-auto text-slate-900 dark:text-slate-100">
            {/* Header */}
            <div className="px-6 py-4 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-500/20 flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>
              </div>
              <div>
                <h3 className="text-sm font-bold text-amber-800 dark:text-amber-300">Switch Payment Gateway?</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">This change takes effect immediately for all new checkouts</p>
              </div>
            </div>
            {/* Body */}
            <div className="px-6 py-5 space-y-4">
              <div className="flex items-center gap-4 text-sm">
                <div className="flex-1 text-center">
                  <div className="text-[10px] text-slate-500 uppercase font-mono mb-1">Current</div>
                  <div className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 font-mono font-bold text-slate-800 dark:text-slate-300">{platformSettings.active_payment_gateway}</div>
                </div>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-amber-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                <div className="flex-1 text-center">
                  <div className="text-[10px] text-amber-600 dark:text-amber-500/80 uppercase font-mono mb-1">Switching To</div>
                  <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 rounded-lg px-3 py-2 font-mono font-bold text-amber-800 dark:text-amber-300">{gatewayConfirm.pending}</div>
                </div>
              </div>

              {/* Rate Inputs While Switching Gateway */}
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Configure {gatewayConfirm.pending} Fee Rates:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                      Payout Fee Rate (%)
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="15"
                      value={gatewayConfirm.payout_fee_percent}
                      onChange={(e) => setGatewayConfirm({
                        ...gatewayConfirm,
                        payout_fee_percent: parseFloat(e.target.value) >= 0 ? parseFloat(e.target.value) : 0,
                      })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded-lg px-2.5 py-1.5 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                      Collection Fee (%)
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="15"
                      value={gatewayConfirm.collection_fee_percent}
                      onChange={(e) => setGatewayConfirm({
                        ...gatewayConfirm,
                        collection_fee_percent: parseFloat(e.target.value) >= 0 ? parseFloat(e.target.value) : 0,
                      })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded-lg px-2.5 py-1.5 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                      Flat Payout (GHS)
                    </label>
                    <input
                      type="number"
                      step="0.50"
                      min="0"
                      max="100"
                      value={gatewayConfirm.flat_payout_fee_ghs}
                      onChange={(e) => setGatewayConfirm({
                        ...gatewayConfirm,
                        flat_payout_fee_ghs: parseFloat(e.target.value) >= 0 ? parseFloat(e.target.value) : 0,
                      })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs rounded-lg px-2.5 py-1.5 font-mono font-bold focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 rounded-xl p-3 text-[11px] text-rose-800 dark:text-rose-300 leading-relaxed space-y-1">
                <p className="font-bold text-rose-700 dark:text-rose-400">⚠ Important before you confirm:</p>
                <ul className="list-disc list-inside space-y-0.5 text-rose-700/90 dark:text-rose-300/80">
                  <li>All <strong>new buyer checkout sessions</strong> will immediately route through <strong>{gatewayConfirm.pending}</strong>.</li>
                  <li>In-progress transactions are not affected — they remain on their original gateway.</li>
                  <li>Ensure the new gateway credentials are fully configured in the backend environment before switching.</li>
                </ul>
              </div>
            </div>
            {/* Footer */}
            <div className="px-6 pb-5 flex gap-3">
              <button
                onClick={() => setGatewayConfirm(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={confirmGatewaySwitch}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold transition shadow-lg shadow-amber-500/20 cursor-pointer"
              >
                Confirm Switch
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL: INSPECT TRANSACTION DETAIL ───────────────────────────────── */}
      {selectedTxnId && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] sm:max-h-[85vh] overflow-hidden flex flex-col shadow-2xl text-slate-900 dark:text-slate-100 my-auto">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Transaction Deep Inspection</h3>
                <p className="text-xs font-mono text-blue-600 dark:text-blue-400">{txnDetail?.paystack_reference}</p>
              </div>
              <button onClick={() => setSelectedTxnId(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6 text-xs text-slate-700 dark:text-slate-300">
              {detailLoading || !txnDetail ? (
                <div className="py-12 text-center text-slate-400 flex flex-col items-center justify-center gap-2">
                  <RefreshCw className="h-6 w-6 animate-spin text-blue-500" />
                  <span>Fetching transaction audit trail…</span>
                </div>
              ) : (
                <>
                  {/* Summary Header */}
                  <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-4 shadow-sm">
                    <div>
                      <span className="text-slate-500 font-mono text-[10px]">PRODUCT TITLE</span>
                      <p className="font-bold text-slate-900 dark:text-white text-xs mt-0.5">{txnDetail?.title || 'N/A'}</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">Status: <span className="text-amber-600 dark:text-amber-400 font-bold">{txnDetail?.status}</span></p>
                    </div>
                    <div>
                      <span className="text-slate-500 font-mono text-[10px]">TOTAL AMOUNT PAID</span>
                      <p className="font-black text-emerald-600 dark:text-emerald-400 text-sm mt-0.5">GHS {Number(txnDetail?.total_amount_ghs || 0).toFixed(2)}</p>
                      {txnDetail?.shipping_fee_ghs > 0 && (
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">Shipping: GHS {Number(txnDetail.shipping_fee_ghs).toFixed(2)}</p>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-500 font-mono text-[10px]">PLATFORM FEE</span>
                      <p className="font-bold text-blue-600 dark:text-blue-400 text-xs mt-0.5">GHS {Number(txnDetail?.platform_fee_ghs || 0).toFixed(2)}</p>
                    </div>
                  </div>

                  {/* Buyer & Seller */}
                  <div className="grid grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-mono">SELLER ACCOUNT</span>
                        {txnDetail?.seller?.id && (
                          <button
                            type="button"
                            onClick={() => setSelectedSellerIdModal(txnDetail.seller.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300 hover:underline cursor-pointer"
                            title="View seller summary, storefront, transaction history & ratings"
                          >
                            <Store className="h-3.5 w-3.5" />
                            <span>Store & History</span>
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => txnDetail?.seller?.id && setSelectedSellerIdModal(txnDetail.seller.id)}
                        className="font-bold text-slate-900 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-colors mt-1 text-left block cursor-pointer group"
                        title="Open seller summary modal"
                      >
                        <span className="group-hover:underline">
                          {txnDetail?.seller?.shop_name || `@${txnDetail?.seller?.username || 'seller'}`}
                        </span>
                      </button>
                      <p className="text-slate-600 dark:text-slate-400">{txnDetail?.seller?.phone_number || 'No phone'}</p>
                      <p className="text-slate-500 text-[10px]">{txnDetail?.seller?.email || 'No email'}</p>
                    </div>
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 font-mono">BUYER DETAILS</span>
                        {(txnDetail?.buyer?.phone || txnDetail?.buyer_phone || txnDetail?.buyer_email) && (
                          <button
                            type="button"
                            onClick={() => setSelectedBuyerModal({
                              phone: txnDetail.buyer?.phone || txnDetail.buyer_phone,
                              email: txnDetail.buyer_email,
                              name: txnDetail.buyer?.name || txnDetail.buyer_name,
                            })}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-600 hover:text-teal-500 dark:text-teal-400 dark:hover:text-teal-300 hover:underline cursor-pointer"
                            title="View buyer orders, total spend, dispute history, registered account & compliance"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>Buyer History</span>
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => (txnDetail?.buyer?.phone || txnDetail?.buyer_phone || txnDetail?.buyer_email) && setSelectedBuyerModal({
                          phone: txnDetail.buyer?.phone || txnDetail.buyer_phone,
                          email: txnDetail.buyer_email,
                          name: txnDetail.buyer?.name || txnDetail.buyer_name,
                        })}
                        className="font-bold text-slate-900 dark:text-slate-200 hover:text-teal-600 dark:hover:text-teal-400 transition-colors mt-1 text-left block cursor-pointer group"
                        title="Open buyer intelligence modal"
                      >
                        <span className="group-hover:underline">{txnDetail?.buyer?.name || txnDetail?.buyer_name || 'Guest Buyer'}</span>
                      </button>
                      <p className="text-slate-600 dark:text-slate-400 font-mono">{txnDetail?.buyer?.phone || txnDetail?.buyer_phone}</p>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5">{txnDetail?.buyer?.shipping_address || txnDetail?.shipping_address || 'No shipping address'}</p>
                    </div>
                  </div>

                  {/* Waybill / Package Proof if present */}
                  {txnDetail?.waybill_photo_url && (
                    <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
                      <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold uppercase block mb-1">DISPATCH / WAYBILL PHOTO:</span>
                      <img
                        src={txnDetail.waybill_photo_url}
                        alt="Dispatch proof"
                        onClick={() => setPreviewImage(txnDetail.waybill_photo_url)}
                        className="w-24 h-24 object-cover rounded-lg border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition cursor-pointer"
                      />
                    </div>
                  )}

                  {/* Dispute Evidence & Dialogue Trail if present */}
                  {(txnDetail?.buyer_dispute_reason || txnDetail?.seller_dispute_response || txnDetail?.manager_dispute_notes || txnDetail?.dispute_retracted_at) && (
                    <div className="pt-2">
                      <DisputeChatTimeline
                        buyerReason={txnDetail.buyer_dispute_reason}
                        buyerPhotos={txnDetail.buyer_dispute_photos}
                        buyerName={txnDetail.buyer_name || 'Buyer'}
                        sellerResponse={txnDetail.seller_dispute_response}
                        sellerPhotos={txnDetail.seller_dispute_photos}
                        sellerName={txnDetail.shop_name ? `${txnDetail.shop_name} (@${txnDetail.seller_username})` : (txnDetail.seller_username ? `@${txnDetail.seller_username}` : 'Seller')}
                        managerNotes={txnDetail.manager_dispute_notes}
                        managerPhotos={txnDetail.manager_dispute_photos}
                        disputeRetractedAt={txnDetail.dispute_retracted_at}
                        waybillPhotoUrl={txnDetail.waybill_photo_url}
                      />
                    </div>
                  )}

                  {/* Delivery Logs */}
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-slate-200 mb-2 flex items-center gap-1.5">
                      <Package className="h-4 w-4 text-blue-500 dark:text-blue-400" />
                      Delivery Logs & Status
                    </h4>
                    {!txnDetail?.delivery_logs || txnDetail.delivery_logs.length === 0 ? (
                      <p className="text-slate-500 italic bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">No delivery log recorded yet.</p>
                    ) : (
                      txnDetail.delivery_logs.map((l: any) => (
                        <div key={l.id} className="bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1 mb-2">
                          <div className="flex justify-between font-bold text-slate-900 dark:text-slate-200">
                            <span>Method: {l.delivery_method}</span>
                            <span className="text-slate-500 text-[10px]">{new Date(l.created_at).toLocaleString()}</span>
                          </div>
                          {l.courier_name && <p className="text-slate-600 dark:text-slate-400">Courier: {l.courier_name} (#{l.tracking_number})</p>}
                          {l.driver_phone && <p className="text-slate-600 dark:text-slate-400">Driver: {l.driver_phone} | Vehicle: {l.driver_car_number || 'N/A'} | Station: {l.destination_station}</p>}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Ledger Entries Audit */}
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-slate-200 mb-2 flex items-center gap-1.5">
                      <Layers className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
                      Double-Entry Ledger Audit Trail
                    </h4>
                    {!txnDetail?.ledger_entries || txnDetail.ledger_entries.length === 0 ? (
                      <p className="text-slate-500 italic bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">No double-entry ledger records found for this transaction.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {txnDetail.ledger_entries.map((e: any) => (
                          <div key={e.id} className="bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex justify-between items-center font-mono">
                            <div>
                              <span className="text-blue-600 dark:text-blue-400 font-bold">{e.entry_type}</span>
                              <p className="text-[10px] text-slate-500">{e.debit_account} → {e.credit_account}</p>
                            </div>
                            <span className="font-bold text-emerald-600 dark:text-emerald-400">GHS {Number(e.amount_ghs || 0).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Dev Sandbox Status Advance Tools */}
                  <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-amber-700 dark:text-amber-400 text-xs uppercase flex items-center gap-1.5">
                        <Zap className="h-4 w-4" />
                        Dev & Testing Mode: Override / Advance Status
                      </span>
                      <span className="text-[10px] text-amber-700 dark:text-amber-300 font-mono">Current: {txnDetail?.status}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Instantly simulate state transitions without waiting for webhooks or manual buyer actions during dev testing:
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {[
                        { id: 'PAYMENT_RECEIVED', label: '1. Payment Received' },
                        { id: 'DELIVERY_IN_PROGRESS', label: '2. Dispatched' },
                        { id: 'INSPECTION_PERIOD', label: '3. Delivered (Inspection)' },
                        { id: 'COMPLETED', label: '4. Completed & Paid Out' }
                      ].map(st => (
                        <button
                          key={st.id}
                          type="button"
                          disabled={txnDetail?.status === st.id}
                          onClick={() => handleAdvanceStatus(st.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition border cursor-pointer ${
                            txnDetail?.status === st.id
                              ? 'bg-amber-500 text-slate-950 border-amber-400 opacity-60 cursor-default'
                              : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-800 dark:text-amber-200 border-amber-500/40'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="px-6 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                onClick={() => setSelectedTxnId(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-lg border border-slate-200 dark:border-slate-700 transition cursor-pointer"
              >
                Close Inspection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL: RESOLVE DISPUTE ──────────────────────────────────────────── */}
      {resolvingTxnId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full shadow-2xl flex flex-col max-h-[90vh] sm:max-h-[85vh] overflow-hidden text-slate-900 dark:text-slate-100 my-auto">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950 shrink-0">
              <h3 className="text-base font-bold text-rose-600 dark:text-rose-400 flex items-center gap-2">
                <ShieldAlert className="h-5 w-5" />
                Arbitrate Dispute Claim
              </h3>
              <button onClick={() => setResolvingTxnId(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleResolveDispute} className="p-6 space-y-4 text-xs overflow-y-auto flex-1">
              {activeDisputeTxn && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shadow-sm">
                    <div className="min-w-0">
                      <span className="text-[10px] text-slate-500 uppercase font-mono block">Seller Profile</span>
                      <span className="font-bold text-slate-900 dark:text-white truncate block text-xs">
                        {activeDisputeTxn.shop_name || `@${activeDisputeTxn.seller_username}`}
                      </span>
                    </div>
                    {activeDisputeTxn.seller_id && (
                      <button
                        type="button"
                        onClick={() => setSelectedSellerIdModal(activeDisputeTxn.seller_id)}
                        className="px-2.5 py-1.5 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-lg text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-sm"
                        title="Inspect seller storefront, transaction history, ratings & compliance"
                      >
                        <Store className="h-3.5 w-3.5" />
                        <span>Seller History</span>
                      </button>
                    )}
                  </div>

                  <div className="bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shadow-sm">
                    <div className="min-w-0">
                      <span className="text-[10px] text-slate-500 uppercase font-mono block">Buyer Intelligence</span>
                      <span className="font-bold text-slate-900 dark:text-white truncate block text-xs">
                        {activeDisputeTxn.buyer_name || activeDisputeTxn.buyer_phone}
                      </span>
                    </div>
                    {(activeDisputeTxn.buyer_phone || activeDisputeTxn.buyer_email) && (
                      <button
                        type="button"
                        onClick={() => setSelectedBuyerModal({
                          phone: activeDisputeTxn.buyer_phone,
                          email: activeDisputeTxn.buyer_email,
                          name: activeDisputeTxn.buyer_name,
                        })}
                        className="px-2.5 py-1.5 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900 text-teal-600 dark:text-teal-400 border border-teal-200 dark:border-teal-800 rounded-lg text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-sm"
                        title="Inspect buyer orders, dispute rate, registered account & spend"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>Buyer History</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div>
                <label className="block text-slate-600 dark:text-slate-400 font-mono uppercase mb-1">Arbitration Resolution Action *</label>
                <select
                  value={resolveAction}
                  onChange={e => setResolveAction(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 font-bold rounded-xl p-3 text-sm focus:outline-none focus:border-rose-500"
                >
                  <option value="RELEASE_TO_SELLER">RELEASE_TO_SELLER — Mark Completed & Release Escrow to Seller</option>
                  <option value="FULL_REFUND_TO_BUYER">FULL_REFUND_TO_BUYER — 100% Refund Buyer & Charge Seller Penalty</option>
                  <option value="REQUIRE_RETURN_FROM_BUYER">REQUIRE_RETURN_FROM_BUYER — Item Return Required Before Refund</option>
                  <option value="PARTIAL_REFUND_TO_BUYER">PARTIAL_REFUND_TO_BUYER — Custom Split (Buyer, Seller & Platform)</option>
                </select>
              </div>

              {resolveAction === 'PARTIAL_REFUND_TO_BUYER' && (
                <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 shadow-sm">
                  <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400 font-mono border-b border-slate-200 dark:border-slate-800 pb-2">
                    <div className="flex justify-between items-center">
                      <span>TOTAL PAID BY BUYER:</span>
                      <span className="font-bold text-slate-900 dark:text-slate-200">GHS {totalPaidByBuyer.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center text-[11px] text-slate-500 dark:text-slate-400">
                      <span>LESS PLATFORM FEE:</span>
                      <span>- GHS {platformFeeGhsConst.toFixed(2)}</span>
                    </div>
                    {incurredShippingGhs > 0 && (
                      <div className="flex justify-between items-center text-[11px] text-amber-600 dark:text-amber-400">
                        <span>LESS INCURRED SHIPPING:</span>
                        <span>- GHS {incurredShippingGhs.toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center pt-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 border-t border-slate-200 dark:border-slate-800/60">
                      <span>MAX NET ALLOCATABLE POOL:</span>
                      <span>GHS {maxNetPool.toFixed(2)}</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-mono uppercase mb-1">1. Buyer Refund Amount (GHS)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={totalPaidByBuyer}
                      value={refundAmountGhs !== undefined ? (Math.round((Number(refundAmountGhs) + Number.EPSILON) * 100) / 100) : ''}
                      onChange={e => {
                        const r = Math.round(((parseFloat(e.target.value) || 0) + Number.EPSILON) * 100) / 100;
                        setRefundAmountGhs(r);
                        const s = Math.round((Math.max(0, maxNetPool - r) + Number.EPSILON) * 100) / 100;
                        setSellerAmountGhs(s);
                        const p = Math.round((Math.max(0, totalPaidByBuyer - r - s) + Number.EPSILON) * 100) / 100;
                        setPlatformFeeGhs(p);
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg p-2.5 text-sm font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-mono uppercase mb-1">2. Seller Payout Amount (GHS)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={maxNetPool}
                      value={sellerAmountGhs !== undefined ? (Math.round((Number(sellerAmountGhs) + Number.EPSILON) * 100) / 100) : ''}
                      onChange={e => {
                        const s = Math.round(((parseFloat(e.target.value) || 0) + Number.EPSILON) * 100) / 100;
                        setSellerAmountGhs(s);
                        const p = Math.round((Math.max(0, totalPaidByBuyer - (Number(refundAmountGhs) || 0) - s) + Number.EPSILON) * 100) / 100;
                        setPlatformFeeGhs(p);
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg p-2.5 text-sm font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="block text-slate-600 dark:text-slate-400 font-mono uppercase">3. Platform Retained Fee / Extra Fee (GHS)</label>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">Base GHS {platformFeeGhsConst.toFixed(2)} + Shipping GHS {incurredShippingGhs.toFixed(2)}</span>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={totalPaidByBuyer}
                      value={platformFeeGhs !== undefined ? (Math.round((Number(platformFeeGhs) + Number.EPSILON) * 100) / 100) : ''}
                      onChange={e => {
                        const p = Math.round(((parseFloat(e.target.value) || 0) + Number.EPSILON) * 100) / 100;
                        setPlatformFeeGhs(p);
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg p-2.5 text-sm font-mono focus:outline-none focus:border-blue-500"
                    />
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
                      Managers can adjust extra platform fees / penalties here. Unallocated split funds accrue to platform fee.
                    </p>
                  </div>

                  <div className={`p-2.5 rounded-lg text-xs font-mono flex justify-between items-center ${
                    isPartialOverLimit 
                      ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40' 
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                  }`}>
                    <span>TOTAL SPLIT: GHS {totalSplitSum.toFixed(2)} / {totalPaidByBuyer.toFixed(2)}</span>
                    <span>{totalPaidByBuyer > 0 ? ((totalSplitSum / totalPaidByBuyer) * 100).toFixed(1) : 0}%</span>
                  </div>
                  {isPartialOverLimit && (
                    <p className="text-rose-600 dark:text-rose-400 text-[11px] font-bold">
                      ⚠ Total split (GHS {totalSplitSum.toFixed(2)}) exceeds total paid by buyer (GHS {totalPaidByBuyer.toFixed(2)}).
                    </p>
                  )}
                </div>
              )}

              <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 rounded-xl p-3 text-[11px] text-blue-800 dark:text-blue-300 space-y-1 font-sans">
                <span className="font-bold block text-blue-900 dark:text-blue-200">⏱ 24-Hour Settlement Policy:</span>
                <p>
                  • Buyer refund (if &gt; 0) is returned via the <strong>same payment medium</strong> (Paystack MoMo/Card) within 24 hours.
                </p>
                <p>
                  • Seller payout (if &gt; 0) is disbursed using their registered account details within 24 hours.
                </p>
              </div>

              {/* External 3rd-Party Arbiter Order Section */}
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl p-4 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isExternalArbitration}
                    onChange={e => setIsExternalArbitration(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <span className="text-xs font-bold text-amber-900 dark:text-amber-200 block">
                      Enforce External 3rd-Party Arbiter / Court Order Ruling
                    </span>
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5 leading-relaxed">
                      Per Platform Terms &amp; Conditions §6, parties bear 100% of external arbitration/court costs and the platform is indemnified. Funds are only released upon receipt of an authentic written decision order uploaded below.
                    </p>
                  </div>
                </label>

                {isExternalArbitration && (
                  <div className="pt-2 border-t border-amber-200 dark:border-amber-800 space-y-2">
                    <label className="block text-[11px] font-bold text-amber-900 dark:text-amber-200 font-mono uppercase">
                      External Ruling Document Proof (Upload File or Document URL) *
                    </label>
                    <input
                      type="text"
                      value={externalOrderDocumentUrl}
                      onChange={e => setExternalOrderDocumentUrl(e.target.value)}
                      placeholder="Enter verified ruling document URL (e.g. https://... or paste link)..."
                      className="w-full bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-slate-900 dark:text-slate-100 rounded-lg p-2 text-xs focus:outline-none focus:border-amber-500 font-mono"
                    />
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          if (file.type.startsWith('image/')) {
                            const webp = await compressImageToWebP(file);
                            setExternalOrderDocumentUrl(webp);
                          } else {
                            const reader = new FileReader();
                            reader.onload = () => setExternalOrderDocumentUrl(reader.result as string);
                            reader.readAsDataURL(file);
                          }
                        } catch {
                          await modal.alert({
                            title: 'Upload Failed',
                            message: 'Failed to process ruling document. Please try a different file.',
                            type: 'danger',
                            icon: 'alert'
                          });
                        }
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-slate-700 dark:text-slate-300 text-xs rounded-lg p-2 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-amber-500/20 file:text-amber-800 dark:file:text-amber-300 hover:file:bg-amber-500/30 cursor-pointer"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 font-mono uppercase mb-1">Manager Arbitration Notes / Reason</label>
                <textarea
                  rows={3}
                  value={adminNotes}
                  onChange={e => setAdminNotes(e.target.value)}
                  placeholder="Record formal arbitration ruling notes..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-200 rounded-xl p-3 text-xs focus:outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-slate-600 dark:text-slate-400 font-mono uppercase">Upload Manager Evidence Photos</label>
                  <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 font-bold">{managerPhotos.length}/5 photos</span>
                </div>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={managerPhotos.length >= 5}
                  onChange={handleManagerPhotoUpload}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-xs rounded-xl p-2.5 file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-amber-500/20 file:text-amber-700 dark:file:text-amber-300 hover:file:bg-amber-500/30 cursor-pointer disabled:opacity-50"
                />
                {managerPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {managerPhotos.map((img, idx) => (
                      <div key={idx} className="relative group">
                        <img src={img} alt={`Manager ${idx + 1}`} className="w-14 h-14 object-cover rounded-lg border border-slate-200 dark:border-slate-700" />
                        <button
                          type="button"
                          onClick={() => setManagerPhotos(prev => prev.filter((_, i) => i !== idx))}
                          className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white rounded-full p-0.5 opacity-90 hover:opacity-100 shadow"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {resolveMsg && (
                <div className={`p-3 rounded-lg text-xs font-semibold ${
                  resolveMsg.includes('released') || resolveMsg.includes('refund') 
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30' 
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                }`}>
                  {resolveMsg}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setResolvingTxnId(null); setManagerPhotos([]); }}
                  className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resolveMutation.isPending}
                  className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-lg shadow-rose-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {resolveMutation.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
                  Confirm Ruling
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL: POST ARBITER INSTRUCTION / NOTE ──────────────────────────── */}
      {instructionTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full shadow-2xl flex flex-col max-h-[90vh] sm:max-h-[85vh] overflow-hidden text-slate-900 dark:text-slate-100 my-auto">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-purple-50/50 dark:bg-purple-950/30 shrink-0">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-xl bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300">
                  <Scale className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-extrabold text-purple-950 dark:text-purple-200">
                    Post Arbiter Instruction / Information
                  </h3>
                  <p className="text-[11px] text-purple-700 dark:text-purple-400 font-mono">
                    Order Ref: #{instructionTxn.paystack_reference}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => { setInstructionTxn(null); setInstructionPhotos([]); setInstructionMsg(''); }} 
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePostInstruction} className="p-6 space-y-4 text-xs overflow-y-auto flex-1">
              <div className="bg-purple-50/60 dark:bg-purple-950/40 p-3.5 rounded-xl border border-purple-200 dark:border-purple-800/60 text-purple-950 dark:text-purple-200 leading-relaxed text-[11px]">
                <p>
                  <strong>Notice:</strong> This note will be recorded permanently in the dispute conversation trail (centered for both parties) and dispatched via SMS &amp; Email notifications to both the buyer and seller.
                </p>
              </div>

              {/* Order Info Chips */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 uppercase font-mono block">Buyer</span>
                  <span className="font-bold text-slate-900 dark:text-white truncate block">
                    {instructionTxn.buyer_name || instructionTxn.buyer_phone}
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 uppercase font-mono block">Seller</span>
                  <span className="font-bold text-slate-900 dark:text-white truncate block">
                    {instructionTxn.shop_name || `@${instructionTxn.seller_username}`}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1 uppercase tracking-wider text-[11px]">
                  Arbiter Instruction or Information *
                </label>
                <textarea
                  rows={4}
                  required
                  value={instructionNotes}
                  onChange={e => setInstructionNotes(e.target.value)}
                  placeholder="Provide instructions, required proofs, deadlines, or mediation notices to both parties (e.g., 'Seller, please provide proof of courier booking by 5:00 PM tomorrow. Buyer, please inspect outer packaging for damage')..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-xl p-3.5 text-xs focus:outline-none focus:ring-2 focus:ring-purple-500 font-sans leading-relaxed"
                />
                <span className="text-[10px] text-slate-400 font-mono mt-1 block">
                  {instructionNotes.length} characters (min 5 characters)
                </span>
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-slate-700 dark:text-slate-300 font-bold text-[11px] uppercase tracking-wider">
                    Attach Arbiter Evidence Photos (Optional)
                  </label>
                  <span className="text-[11px] font-mono text-purple-600 dark:text-purple-400 font-bold">
                    {instructionPhotos.length}/5 photos
                  </span>
                </div>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={instructionPhotos.length >= 5 || isCompressingInstructionPhotos}
                  onChange={handleInstructionPhotoUpload}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-xs rounded-xl p-2 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-purple-600 file:text-white hover:file:bg-purple-700 cursor-pointer disabled:opacity-50"
                />
                {isCompressingInstructionPhotos && (
                  <p className="text-[10px] text-purple-600 dark:text-purple-400 mt-1 flex items-center gap-1 font-mono">
                    <RefreshCw className="h-3 w-3 animate-spin" /> Compressing image to WebP...
                  </p>
                )}
                {instructionPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {instructionPhotos.map((url: string, idx: number) => (
                      <div key={idx} className="relative group">
                        <img src={url} alt="Attachment" className="w-14 h-14 object-cover rounded-lg border border-purple-200 dark:border-purple-800" />
                        <button
                          type="button"
                          onClick={() => setInstructionPhotos((prev: string[]) => prev.filter((_: string, i: number) => i !== idx))}
                          className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white rounded-full p-0.5 shadow hover:bg-rose-700 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {instructionMsg && (
                <div className={`p-3 rounded-xl text-xs font-semibold ${
                  instructionMsg.startsWith('Error') ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200' : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200'
                }`}>
                  {instructionMsg}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setInstructionTxn(null); setInstructionPhotos([]); setInstructionMsg(''); }}
                  className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={postInstructionMutation.isPending || isCompressingInstructionPhotos}
                  className="flex-1 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-lg shadow-purple-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {postInstructionMutation.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Post Instruction to Parties
                </button>
              </div>
            </form>
          </div>
        </div>
      )}


      {/* ─── MODAL: REVIEW SUSPENSION APPEAL ─────────────────────────────────── */}
      {reviewingAppeal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200 my-auto">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {reviewDecision === 'APPROVE' ? 'Approve Appeal & Reinstate Seller' : 'Reject Suspension Appeal'}
                </h3>
                <p className="text-xs font-mono text-slate-500">Seller @{reviewingAppeal.username}</p>
              </div>
              <button onClick={() => setReviewingAppeal(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-white transition cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleReviewAppeal} className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
              <div className="bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                <span className="font-bold text-slate-800 dark:text-slate-200 block">Appeal Justification:</span>
                <p className="text-slate-600 dark:text-slate-400 italic">"{reviewingAppeal.reason}"</p>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Decision Action</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setReviewDecision('APPROVE')}
                    className={`py-2.5 px-3 rounded-xl border font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      reviewDecision === 'APPROVE'
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" /> Approve & Reinstate
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewDecision('REJECT')}
                    className={`py-2.5 px-3 rounded-xl border font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      reviewDecision === 'REJECT'
                        ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <X className="h-4 w-4" /> Reject Appeal
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                  Manager Review Notes / Reason (Optional)
                </label>
                <textarea
                  rows={3}
                  value={reviewAdminNotes}
                  onChange={(e) => setReviewAdminNotes(e.target.value)}
                  placeholder="Record justification or instructions for the seller..."
                  className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
                />
              </div>

              {reviewMsg && (
                <div className={`p-3 rounded-xl text-xs font-semibold ${
                  reviewMsg.includes('reinstated') || reviewMsg.includes('approved') || reviewMsg.includes('success')
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                }`}>
                  {reviewMsg}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setReviewingAppeal(null)}
                  className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reviewAppealMutation.isPending}
                  className={`flex-1 py-2.5 text-white font-bold rounded-xl text-xs transition shadow flex items-center justify-center gap-2 cursor-pointer ${
                    reviewDecision === 'APPROVE' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
                  }`}
                >
                  {reviewAppealMutation.isPending ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Recording...
                    </>
                  ) : (
                    `Confirm ${reviewDecision === 'APPROVE' ? 'Approval' : 'Rejection'}`
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL: LIGHTBOX PHOTO PREVIEW ──────────────────────────────────────── */}
      {previewImage && (
        <div 
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-md cursor-zoom-out"
        >
          <div className="relative max-w-3xl max-h-[85vh]">
            <img src={previewImage} alt="Evidence inspection" className="max-w-full max-h-[85vh] object-contain rounded-2xl shadow-2xl border border-slate-800" />
            <button 
              onClick={() => setPreviewImage(null)}
              className="absolute -top-4 -right-4 bg-rose-600 text-white p-2 rounded-full shadow-lg hover:bg-rose-500 transition"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* ─── MODAL: SELLER DETAILS INTELLIGENCE ────────────────────────────────── */}
      {selectedSellerIdModal && (
        <AdminSellerDetailsModal
          sellerId={selectedSellerIdModal}
          onClose={() => setSelectedSellerIdModal(null)}
          onSuspend={async (id, uname) => {
            await handleSuspendSeller(id, uname);
            setSelectedSellerIdModal(null);
          }}
          onReinstate={async (id, uname) => {
            await handleReinstateSeller(id, uname);
            setSelectedSellerIdModal(null);
          }}
        />
      )}

      {/* ─── MODAL: BUYER DETAILS INTELLIGENCE ────────────────────────────────── */}
      {selectedBuyerModal && (
        <AdminBuyerDetailsModal
          target={selectedBuyerModal}
          onClose={() => setSelectedBuyerModal(null)}
          onInspectTxn={(txnId) => {
            setSelectedTxnId(txnId);
          }}
          onInspectSeller={(sellerId) => {
            setSelectedSellerIdModal(sellerId);
          }}
        />
      )}

      {/* ─── MODAL: DISPUTE ACTION AUDIT TRAIL ───────────────────────────────── */}
      {selectedDisputeAuditTxnId && (
        <AdminDisputeAuditModal
          transactionId={selectedDisputeAuditTxnId}
          onClose={() => setSelectedDisputeAuditTxnId(null)}
        />
      )}

      {/* ─── MODAL: ARBITER ASSIGNMENT ───────────────────────────────────────── */}
      {assigningDispute && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full shadow-2xl p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Scale className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                Assign Dispute Arbiter
              </h3>
              <button 
                onClick={() => setAssigningDispute(null)} 
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Assign an accredited platform arbiter or manager to arbitrate and resolve <strong>{assigningDispute.link_title}</strong> ({assigningDispute.paystack_reference}).
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Select Platform Arbiter *
              </label>
              <select
                value={selectedArbiterId}
                onChange={e => setSelectedArbiterId(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-xs text-slate-900 dark:text-white font-medium outline-none focus:ring-2 focus:ring-purple-500"
              >
                <option value="">-- Select an Arbiter / Manager --</option>
                {arbitersList.map(s => (
                  <option key={s.id} value={s.id}>
                    @{s.username} ({s.first_name} {s.last_name || ''}) - {s.role}
                  </option>
                ))}
              </select>
            </div>

            {assignMsg && (
              <div className={`p-2.5 rounded-lg text-xs font-semibold ${
                assignMsg.includes('success') 
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' 
                  : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
              }`}>
                {assignMsg}
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setAssigningDispute(null)}
                className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedArbiterId || assignArbiterMutation.isPending}
                onClick={async () => {
                  try {
                    await assignArbiterMutation.mutateAsync({
                      transactionId: assigningDispute.id,
                      arbiterId: selectedArbiterId
                    });
                    setAssignMsg('Arbiter assigned successfully.');
                    refetchDisputes();
                    setTimeout(() => setAssigningDispute(null), 1200);
                  } catch (err: any) {
                    setAssignMsg(err.response?.data?.detail || 'Failed to assign arbiter.');
                  }
                }}
                className="flex-1 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-xl text-xs shadow disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {assignArbiterMutation.isPending ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Assigning...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Confirm Assignment
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
