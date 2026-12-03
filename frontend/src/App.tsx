import { useState, useEffect, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { apiClient } from './api/client';
import Navbar from './components/Navbar';
import TestingBanner from './components/TestingBanner';
import UnverifiedEmailBanner from './components/UnverifiedEmailBanner';
import ErrorBoundary from './components/ErrorBoundary';
import SEOHead from './components/SEOHead';
import { initSentry } from './utils/sentry';
import { useAuthStore } from './store/authStore';
import { isStaffUser } from './utils/roleUtils';
import { ModalProvider } from './context/ModalContext';

// Initialize frontend Sentry observability stub (no-op on SSR)
initSentry();

// Core entry & 404 view (lightweight)
import HomeView from './views/HomeView';
import NotFoundView from './views/NotFoundView';

// Preload-capable lazy loader so SSR & client hydration match synchronously without bloating main bundle
function lazyWithPreload<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  let Loaded: T | null = null;
  const LazyComp = lazy(() =>
    factory().then((m) => {
      Loaded = m.default;
      return m;
    })
  );
  const Wrapper = (props: React.ComponentProps<T>) => {
    if (Loaded) return <Loaded {...props} />;
    return <LazyComp {...props} />;
  };
  (Wrapper as any).preload = async () => {
    if (Loaded) return Loaded;
    const mod = await factory();
    Loaded = mod.default;
    return Loaded;
  };
  return Wrapper as React.FC<React.ComponentProps<T>> & { preload: () => Promise<unknown> };
}

// Public info & directory routes: code-split for fast initial load, preloaded before SSR/hydration
const ShopsDirectoryView = lazyWithPreload(() => import('./views/ShopsDirectoryView'));
const ReviewsView = lazyWithPreload(() => import('./views/ReviewsView'));
const DeveloperView = lazyWithPreload(() => import('./views/DeveloperView'));
const ForBuyersView = lazyWithPreload(() => import('./views/ForBuyersView'));
const ForSellersView = lazyWithPreload(() => import('./views/ForSellersView'));
const HowItWorksView = lazyWithPreload(() => import('./views/HowItWorksView'));
const TrustCenterView = lazyWithPreload(() => import('./views/TrustCenterView'));
const GuidesHubView = lazyWithPreload(() => import('./views/GuidesHubView'));
const ReferralsView = lazyWithPreload(() => import('./views/ReferralsView'));
const HelpView = lazyWithPreload(() => import('./views/HelpView').then(m => ({ default: m.HelpView })));
const ContactView = lazyWithPreload(() => import('./views/ContactView').then(m => ({ default: m.ContactView })));

const PRELOADABLE_ROUTES: Record<string, { preload: () => Promise<unknown> }> = {
  '/shops': ShopsDirectoryView,
  '/reviews': ReviewsView,
  '/developers': DeveloperView,
  '/for-buyers': ForBuyersView,
  '/for-sellers': ForSellersView,
  '/how-it-works': HowItWorksView,
  '/trust-center': TrustCenterView,
  '/guides': GuidesHubView,
  '/referrals': ReferralsView,
  '/help': HelpView,
  '/contact': ContactView,
};

export async function preloadRouteChunk(path: string): Promise<void> {
  const normalized = path === '/' ? '/' : path.replace(/\/+$/, '');
  const loader = PRELOADABLE_ROUTES[normalized];
  if (loader) {
    await loader.preload();
  }
}

// Code-split heavy/private/dynamic routes with React.lazy
const CreatePaymentLinkView = lazy(() => import('./views/CreatePaymentLinkView'));
const PublicCheckoutView = lazy(() => import('./views/PublicCheckoutView'));
const LoginView = lazy(() => import('./views/LoginView'));
const RegisterView = lazy(() => import('./views/RegisterView'));
const ForgotPasswordView = lazy(() => import('./views/ForgotPasswordView'));
const ResetPasswordView = lazy(() => import('./views/ResetPasswordView'));
const ActivateAccountView = lazy(() => import('./views/ActivateAccountView'));
const DashboardView = lazy(() => import('./views/DashboardView'));
const LedgerView = lazy(() => import('./views/LedgerView').then(m => ({ default: m.LedgerView })));
const TrackingView = lazy(() => import('./views/TrackingView').then(m => ({ default: m.TrackingView })));
const LinksView = lazy(() => import('./views/LinksView').then(m => ({ default: m.LinksView })));
const ProfileView = lazy(() => import('./views/ProfileView'));
const SellerStoreView = lazy(() => import('./views/SellerStoreView'));
const AdminDashboardView = lazy(() => import('./views/AdminDashboardView').then(m => ({ default: m.AdminDashboardView })));
const DeveloperKeysView = lazy(() => import('./views/DeveloperKeysView'));
const AdInvoiceView = lazy(() => import('./views/AdInvoiceView').then(m => ({ default: m.AdInvoiceView })));
const NotificationsView = lazy(() => import('./views/NotificationsView'));

function PageLoader() {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white space-y-3">
      <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
      <p className="text-sm font-medium text-slate-400">Loading requested view...</p>
    </div>
  );
}

function HomeRoute() {
  const { isAuthenticated, isHydrated, user } = useAuthStore();
  const navigate = useNavigate();
  const isStaff = isStaffUser(user);

  // Defer authenticated redirect to useEffect so SSR and initial client hydration match cleanly
  useEffect(() => {
    if (isHydrated && isAuthenticated) {
      navigate(isStaff ? '/admin-portal/dashboard' : '/dashboard', { replace: true });
    }
  }, [isHydrated, isAuthenticated, isStaff, navigate]);

  return <HomeView />;
}

function SellerCanonicalRedirect() {
  const { username } = useParams<{ username: string }>();
  return <Navigate to={username ? `/store/${username}` : '/shops'} replace />;
}

function NoIndexWrapper({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <SEOHead title={title} description="HendAxis Trust portal page." noIndex={true} />
      {children}
    </>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user, isHydrated, login, logout } = useAuthStore();
  const [checking, setChecking] = useState(!isAuthenticated || !user);

  useEffect(() => {
    if (!isHydrated) return;

    if (!isAuthenticated || !user) {
      setChecking(true);
      apiClient.get('/profile/')
        .then((res: any) => {
          const data = res.data;
          login('', {
            id: data.id,
            role: data.role || (data.is_staff || data.is_superuser ? 'ADMIN' : 'SELLER'),
            email: data.email || '',
            name: data.username || data.first_name,
            username: data.username,
            phone_number: data.phone_number || '',
            is_email_verified: Boolean(data.is_email_verified),
            is_phone_verified: Boolean(data.is_phone_verified),
            is_superuser: Boolean(data.is_superuser),
            is_staff: Boolean(data.is_staff)
          });
        })
        .catch(() => {
          logout();
        })
        .finally(() => {
          setChecking(false);
        });
    } else {
      setChecking(false);
    }
  }, [isHydrated, isAuthenticated, user]);

  if (!isHydrated || checking) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white space-y-3">
        <SEOHead title="Account Portal | HendAxis Trust" description="Private account portal." noIndex={true} />
        <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
        <p className="text-sm font-medium text-slate-400">Verifying session...</p>
      </div>
    );
  }

  return (isAuthenticated && user) ? (
    <>
      <SEOHead title="Account Portal | HendAxis Trust" description="Private account portal." noIndex={true} />
      {children}
    </>
  ) : <Navigate to="/login" replace />;
}

export function AppShell() {
  return (
    <ErrorBoundary>
      <ModalProvider>
        <TestingBanner />
        <UnverifiedEmailBanner />
        <Navbar />
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {/* Public Indexable Canonical Pages */}
            <Route path="/" element={<HomeRoute />} />
            <Route path="/shops" element={<ShopsDirectoryView />} />
            <Route path="/reviews" element={<ReviewsView />} />
            <Route path="/developers" element={<DeveloperView />} />
            <Route path="/help" element={<HelpView />} />
            <Route path="/contact" element={<ContactView />} />
            <Route path="/for-buyers" element={<ForBuyersView />} />
            <Route path="/for-sellers" element={<ForSellersView />} />
            <Route path="/how-it-works" element={<HowItWorksView />} />
            <Route path="/trust-center" element={<TrustCenterView />} />
            <Route path="/guides" element={<GuidesHubView />} />
            <Route path="/referrals" element={<ReferralsView />} />

            {/* Canonical Alias Redirects */}
            <Route path="/directory" element={<Navigate to="/shops" replace />} />
            <Route path="/docs/api" element={<Navigate to="/developers" replace />} />
            <Route path="/security" element={<Navigate to="/trust-center" replace />} />
            <Route path="/scam-prevention" element={<Navigate to="/guides" replace />} />
            <Route path="/refer" element={<Navigate to="/referrals" replace />} />
            <Route path="/seller/:username" element={<SellerCanonicalRedirect />} />

            {/* Dynamic Storefronts */}
            <Route path="/store/:username" element={<SellerStoreView />} />

            {/* Utility, Auth & Transaction Pages (noindex) */}
            <Route path="/login" element={<NoIndexWrapper title="Sign In | HendAxis Trust"><LoginView /></NoIndexWrapper>} />
            <Route path="/register" element={<NoIndexWrapper title="Create Account | HendAxis Trust"><RegisterView /></NoIndexWrapper>} />
            <Route path="/forgot-password" element={<NoIndexWrapper title="Reset Password | HendAxis Trust"><ForgotPasswordView /></NoIndexWrapper>} />
            <Route path="/reset-password" element={<NoIndexWrapper title="Set New Password | HendAxis Trust"><ResetPasswordView /></NoIndexWrapper>} />
            <Route path="/activate-account" element={<NoIndexWrapper title="Activate Account | HendAxis Trust"><ActivateAccountView /></NoIndexWrapper>} />
            <Route path="/ad-invoice/:invoice_id" element={<AdInvoiceView />} />
            <Route path="/l/:linkId" element={<PublicCheckoutView />} />
            <Route path="/track" element={<NoIndexWrapper title="Track Order | HendAxis Trust"><TrackingView /></NoIndexWrapper>} />

            {/* Protected Seller & Manager Dashboards */}
            <Route path="/admin-portal/dashboard" element={<ProtectedRoute><AdminDashboardView /></ProtectedRoute>} />
            <Route path="/admin/dashboard" element={<ProtectedRoute><AdminDashboardView /></ProtectedRoute>} />
            <Route path="/dashboard" element={<ProtectedRoute><DashboardView /></ProtectedRoute>} />
            <Route path="/dashboard/developer" element={<ProtectedRoute><DeveloperKeysView /></ProtectedRoute>} />
            <Route path="/create-link" element={<ProtectedRoute><CreatePaymentLinkView /></ProtectedRoute>} />
            <Route path="/ledger" element={<ProtectedRoute><LedgerView /></ProtectedRoute>} />
            <Route path="/links" element={<ProtectedRoute><LinksView /></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><ProfileView /></ProtectedRoute>} />
            <Route path="/notifications" element={<ProtectedRoute><NotificationsView /></ProtectedRoute>} />

            {/* Genuine 404 Not Found */}
            <Route path="*" element={<NotFoundView />} />
          </Routes>
        </Suspense>
      </ModalProvider>
    </ErrorBoundary>
  );
}

function App() {
  return (
    <Router>
      <AppShell />
    </Router>
  );
}

export default App;
