import React, { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { 
  Search, Store, Star, Shield, ShieldCheck, Loader2, 
  X, Wallet, MessageCircle, ShoppingBag, 
  Phone, ArrowUpDown, 
  RotateCcw, ArrowRight, ChevronRight
} from 'lucide-react';
import { apiClient } from '../api/client';
import { useAuthStore } from '../store/authStore';
import heroBanner from '../assets/hero_banner.webp';
import SEOHead from '../components/SEOHead';
import RecentReviewsCarousel from '../components/RecentReviewsCarousel';
import ProductDetailModal, { type ProductModalData } from '../components/ProductDetailModal';
import { useEscapeKey } from '../utils/useEscapeKey';
import { MARKETPLACE_CATEGORIES } from '../constants/categories';

interface ShopProduct {
  link_id: string;
  title: string;
  price_ghs: number;
  image_url?: string;
  description?: string;
}

interface ProductCard {
  link_id: string;
  title: string;
  description: string;
  price_ghs: number;
  image_url?: string;
  category?: string;
  escrow_url: string;
  seller_id: string;
  seller_username: string;
  seller_shop_name: string;
  seller_phone?: string;
  seller_profile_picture_url?: string;
  badge_verified_seller: boolean;
  badge_title?: string;
  seller_avg_rating: number;
  seller_total_reviews: number;
  whatsapp_contact_url: string;
  created_at: string;
}

interface ShopCard {
  seller_id: string;
  seller_username: string;
  shop_name: string;
  shop_description: string;
  shop_category: string;
  shop_categories?: string[];
  profile_picture_url?: string;
  banner_url?: string;
  joined_at: string;
  total_completed_escrows: number;
  total_reviews_count: number;
  avg_overall: number;
  badge_title?: string;
  is_featured: boolean;
  advertised_until?: string;
  seller_phone?: string;
  featured_products: ShopProduct[];
}

const IconTooltip = ({ text, children }: { text: string; children: React.ReactNode }) => (
  <div className="group/tooltip relative inline-flex items-center justify-center cursor-help">
    {children}
    <div className="pointer-events-none absolute bottom-full mb-1.5 hidden group-hover/tooltip:flex flex-col items-center z-30 whitespace-nowrap animate-in fade-in zoom-in-95 duration-150">
      <span className="bg-slate-900 text-white text-[11px] font-semibold py-1 px-2.5 rounded-lg shadow-xl border border-slate-700/80">
        {text}
      </span>
      <div className="w-2 h-2 -mt-1 bg-slate-900 rotate-45 border-r border-b border-slate-700/80" />
    </div>
  </div>
);

type SortOption = 'RELEVANCE' | 'RATING' | 'ESCROWS' | 'PRICE_ASC' | 'PRICE_DESC';
type PriceFilter = 'ALL' | 'UNDER_200' | '200_1000' | '1000_5000' | 'OVER_5000';

const SHOPS_PAGE_SIZE = 24;

const POPULAR_SUGGESTIONS = [
  'Phones & Tablets',
  'Fashion & Apparel',
  'Electronics & Gadgets',
  'Solar & Power',
  'Beauty & Hair',
  'Sneakers'
];

export default function ShopsDirectoryView() {
  const { user } = useAuthStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('query') || searchParams.get('search') || searchParams.get('q') || '';
  const initialCategory = searchParams.get('category') || 'All';
  const tabParam = (searchParams.get('tab') || '').toUpperCase();
  const initialTab: 'ALL' | 'PRODUCTS' | 'SHOPS' = (tabParam === 'PRODUCTS' || tabParam === 'SHOPS') ? tabParam : 'ALL';

  const [extraStandardShops, setExtraStandardShops] = useState<ShopCard[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [shopsPage, setShopsPage] = useState(1);
  const [extraHasMore, setExtraHasMore] = useState<boolean | null>(null);

  // Search & Filters
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [selectedCategory, setSelectedCategory] = useState(initialCategory);
  const [activeTab, setActiveTab] = useState<'ALL' | 'PRODUCTS' | 'SHOPS'>(initialTab);
  const [showAllStores, setShowAllStores] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('RELEVANCE');
  const [priceRange, setPriceRange] = useState<PriceFilter>('ALL');
  const isFirstMount = useRef(true);

  useEffect(() => {
    const urlQuery = searchParams.get('query') || searchParams.get('search') || searchParams.get('q') || '';
    const urlCategory = searchParams.get('category') || 'All';
    const tab = (searchParams.get('tab') || '').toUpperCase();
    if (urlQuery !== query) {
      setQuery(urlQuery);
      setDebouncedQuery(urlQuery);
    }
    if (urlCategory !== selectedCategory) setSelectedCategory(urlCategory);
    if (tab === 'PRODUCTS' || tab === 'SHOPS') {
      setActiveTab(tab);
    } else if (tab === 'ALL') {
      setActiveTab('ALL');
    }
  }, [searchParams]);

  // Promote Shop Modal State
  const [showPromoteModal, setShowPromoteModal] = useState(false);
  useEscapeKey(() => setShowPromoteModal(false), showPromoteModal);
  const [promoteDuration, setPromoteDuration] = useState<7 | 30>(7);
  const [isPromoting, setIsPromoting] = useState(false);
  const [promoteError, setPromoteError] = useState('');
  const [promoteSuccess, setPromoteSuccess] = useState('');
  const [showApprovalStep, setShowApprovalStep] = useState(false);
  const [approvalData, setApprovalData] = useState<{ fee: number; remaining: number } | null>(null);

  // Product Details Modal State
  const [selectedProductModal, setSelectedProductModal] = useState<ProductModalData | null>(null);
  useEscapeKey(() => setSelectedProductModal(null), Boolean(selectedProductModal));

  const getProductWhatsappUrl = (
    phoneRaw?: string,
    pTitle?: string,
    pPrice?: number,
    sName?: string,
    pCategory?: string,
    pImg?: string
  ) => {
    let clean = (phoneRaw || '').trim().replace(/\s+/g, '').replace(/-/g, '').replace(/\+/g, '');
    if (clean.startsWith('0')) {
      clean = '233' + clean.slice(1);
    }
    const params = new URLSearchParams();
    if (pTitle) params.set('title', pTitle);
    if (pPrice) params.set('price', pPrice.toFixed(2));
    if (pCategory) params.set('category', pCategory);
    if (pImg) params.set('img', pImg);
    const createLinkUrl = `${window.location.origin}/create-link?${params.toString()}`;

    const msg = `Hi ${sName || 'Seller'}, I saw your product "${pTitle}" (GH₵ ${(pPrice || 0).toFixed(2)}) on HendAxis Trust.\n\nMy delivery location is: [Your Town / Region]\nCould you confirm availability and total price with shipping?\n\nGenerate Escrow Link for this order:\n${createLinkUrl}`;
    return clean ? `https://api.whatsapp.com/send?phone=${clean}&text=${encodeURIComponent(msg)}` : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
  };

  const getShopWhatsappUrl = (phoneRaw?: string, sName?: string, username?: string) => {
    let clean = (phoneRaw || '').trim().replace(/\s+/g, '').replace(/-/g, '').replace(/\+/g, '');
    if (clean.startsWith('0')) {
      clean = '233' + clean.slice(1);
    }
    const storeUrl = `${window.location.origin}/store/${username}`;
    const msg = `Hi ${sName || username || 'Seller'}, I found your store on HendAxis Trust (${storeUrl}). I'd like to make an inquiry.`;
    return clean ? `https://api.whatsapp.com/send?phone=${clean}&text=${encodeURIComponent(msg)}` : '';
  };

  // Debounce typed search queries (250ms) without delaying initial mount or category clicks
  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      const params = new URLSearchParams(window.location.search);
      if (query.trim()) {
        params.set('query', query.trim());
        params.delete('search');
      } else {
        params.delete('query');
        params.delete('search');
      }
      if (selectedCategory && selectedCategory !== 'All') {
        params.set('category', selectedCategory);
      } else {
        params.delete('category');
      }
      const currentSearch = window.location.search.replace(/^\?/, '');
      const newSearch = params.toString();
      if (currentSearch !== newSearch) {
        setSearchParams(params, { replace: true });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [query, selectedCategory]);

  // Reset pagination whenever search or category changes
  useEffect(() => {
    setExtraStandardShops([]);
    setShopsPage(1);
    setExtraHasMore(null);
  }, [debouncedQuery, selectedCategory]);

  const directoryQuery = useQuery({
    queryKey: ['shops-directory', debouncedQuery.trim(), selectedCategory],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.append('query', debouncedQuery.trim());
      if (selectedCategory !== 'All') params.append('category', selectedCategory);
      params.append('page', '1');
      params.append('page_size', String(SHOPS_PAGE_SIZE));
      const res = await apiClient.get(`/reviews/shops?${params.toString()}`, { signal });
      return res.data;
    },
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });

  const matchedProducts: ProductCard[] = directoryQuery.data?.matched_products || [];
  const featuredShops: ShopCard[] = directoryQuery.data?.featured_shops || [];
  const baseStandardShops: ShopCard[] = directoryQuery.data?.standard_shops || [];
  const standardShops: ShopCard[] = React.useMemo(() => {
    if (extraStandardShops.length === 0) return baseStandardShops;
    const seen = new Set(baseStandardShops.map(s => s.seller_id));
    return [...baseStandardShops, ...extraStandardShops.filter(s => !seen.has(s.seller_id))];
  }, [baseStandardShops, extraStandardShops]);

  const loading = directoryQuery.isLoading;
  const isSearching = directoryQuery.isFetching && !directoryQuery.isLoading;
  const hasMoreShops = extraHasMore !== null ? extraHasMore : Boolean(directoryQuery.data?.has_more);
  const totalStandardShops = directoryQuery.data?.total_standard_shops ?? baseStandardShops.length;

  const fetchDirectory = async (pageToLoad: number = 1) => {
    if (pageToLoad <= 1) {
      await directoryQuery.refetch();
      return;
    }
    try {
      setLoadingMore(true);
      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.append('query', debouncedQuery.trim());
      if (selectedCategory !== 'All') params.append('category', selectedCategory);
      params.append('page', String(pageToLoad));
      params.append('page_size', String(SHOPS_PAGE_SIZE));
      const res = await apiClient.get(`/reviews/shops?${params.toString()}`);
      const incoming: ShopCard[] = res.data.standard_shops || [];
      setExtraStandardShops(prev => {
        const seen = new Set(prev.map(s => s.seller_id));
        return [...prev, ...incoming.filter(s => !seen.has(s.seller_id))];
      });
      setShopsPage(pageToLoad);
      setExtraHasMore(Boolean(res.data.has_more));
    } catch {
      console.error("Failed to load more marketplace shops.");
    } finally {
      setLoadingMore(false);
    }
  };

  const handleCategorySelect = (catName: string) => {
    setSelectedCategory(catName);
    setQuery('');
    setDebouncedQuery('');
    const params = new URLSearchParams();
    if (catName !== 'All') {
      params.set('category', catName);
    }
    setSearchParams(params, { replace: true });
  };

  const handleClearFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setSelectedCategory('All');
    setPriceRange('ALL');
    setSortBy('RELEVANCE');
    const params = new URLSearchParams();
    setSearchParams(params, { replace: true });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDebouncedQuery(query);
    const params = new URLSearchParams(window.location.search);
    if (query.trim()) {
      params.set('query', query.trim());
      params.delete('search');
    } else {
      params.delete('query');
      params.delete('search');
    }
    if (selectedCategory && selectedCategory !== 'All') {
      params.set('category', selectedCategory);
    } else {
      params.delete('category');
    }
    setSearchParams(params, { replace: true });
  };

  const handlePromoteSubmit = async (
    e?: React.FormEvent,
    payViaGatewayOverride: boolean = false,
    isApprovedWallet: boolean = false
  ) => {
    if (e) e.preventDefault();
    setPromoteError('');
    setPromoteSuccess('');
    setIsPromoting(true);
    try {
      const res = await apiClient.post('/reviews/shop/promote', {
        duration_days: promoteDuration,
        pay_via_gateway: payViaGatewayOverride,
        approved_wallet_deduction: isApprovedWallet
      });

      if (res.data.requires_approval) {
        setApprovalData({
          fee: res.data.fee_amount_ghs,
          remaining: res.data.remaining_balance_ghs
        });
        setShowApprovalStep(true);
        setIsPromoting(false);
        return;
      }

      if (res.data.requires_paystack && res.data.checkout_url) {
        setPromoteSuccess('Redirecting to Paystack for ad payment...');
        window.location.href = res.data.checkout_url;
      } else {
        setPromoteSuccess(res.data.message);
        setShowApprovalStep(false);
        fetchDirectory();
      }
    } catch (err: any) {
      setPromoteError(err.response?.data?.message || err.response?.data?.detail || 'Failed to process shop promotion.');
    } finally {
      setIsPromoting(false);
    }
  };

  // Client-side Price Filtering & Sorting for Products
  const processedProducts = matchedProducts
    .filter(product => {
      if (priceRange === 'UNDER_200') return product.price_ghs < 200;
      if (priceRange === '200_1000') return product.price_ghs >= 200 && product.price_ghs <= 1000;
      if (priceRange === '1000_5000') return product.price_ghs > 1000 && product.price_ghs <= 5000;
      if (priceRange === 'OVER_5000') return product.price_ghs > 5000;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'PRICE_ASC') return a.price_ghs - b.price_ghs;
      if (sortBy === 'PRICE_DESC') return b.price_ghs - a.price_ghs;
      if (sortBy === 'RATING') return (b.seller_avg_rating || 0) - (a.seller_avg_rating || 0);
      return 0;
    });

  // Client-side Sorting for Standard Stores
  const processedStandardShops = [...standardShops].sort((a, b) => {
    if (sortBy === 'RATING') return (b.avg_overall || 0) - (a.avg_overall || 0);
    if (sortBy === 'ESCROWS') return (b.total_completed_escrows || 0) - (a.total_completed_escrows || 0);
    return 0;
  });

  // Render Product Card
  const renderProductCard = (product: ProductCard) => (
    <div
      key={product.link_id}
      className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200/90 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 hover:shadow-lg transition-all flex flex-col overflow-hidden group relative"
    >
      {/* Product Image */}
      <div 
        onClick={() => setSelectedProductModal(product)}
        className="h-36 sm:h-40 w-full bg-slate-100 dark:bg-slate-800 relative overflow-hidden shrink-0 cursor-pointer"
      >
        {product.image_url ? (
          <img
            src={product.image_url}
            alt={product.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-indigo-950 text-slate-400 p-3 text-center">
            <ShoppingBag className="h-8 w-8 text-slate-500 mb-1" />
            <span className="text-xs font-semibold text-slate-300 line-clamp-1">{product.title}</span>
          </div>
        )}

        {/* Payment Protected - Icon Only with Tooltip */}
        <div className="absolute top-2 left-2 z-10" title="Payment Protected">
          <span 
            className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-950/50 hover:bg-slate-950/80 text-emerald-400 backdrop-blur-md border border-emerald-400/30 shadow-md transition-all cursor-help"
            aria-label="Payment Protected"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          </span>
        </div>

        {/* Floating Price Tag with increased transparency */}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
          <span className="px-2 py-0.5 rounded-lg bg-slate-950/45 backdrop-blur-md text-emerald-400 font-extrabold text-[11px] sm:text-xs shadow-lg border border-emerald-500/25 font-mono">
            GH₵ {Number(product.price_ghs).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
          {product.category && (
            <span className="px-1.5 py-0.5 rounded-md bg-slate-950/45 backdrop-blur-md text-slate-200 text-[9.5px] font-medium truncate max-w-[110px] border border-white/10">
              {product.category}
            </span>
          )}
        </div>
      </div>

      {/* Card Content */}
      <div className="p-3 sm:p-3.5 flex flex-col flex-1 justify-between gap-2.5">
        <div>
          <h4 
            onClick={() => setSelectedProductModal(product)}
            className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm line-clamp-1 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors cursor-pointer"
            title={product.title}
          >
            {product.title}
          </h4>
          {product.description ? (
            <p className="text-[11px] text-gray-500 dark:text-slate-400 line-clamp-1 mt-0.5">
              {product.description}
            </p>
          ) : (
            <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              <Link
                to={`/store/${product.seller_username}`}
                className="hover:text-blue-600 dark:hover:text-blue-400 transition font-medium truncate"
                title={`Visit ${product.seller_shop_name || product.seller_username}'s store`}
              >
                {product.seller_shop_name || `@${product.seller_username}`}
              </Link>
              {product.badge_verified_seller && (
                <ShieldCheck className="w-3 h-3 text-blue-500 shrink-0" />
              )}
            </div>
          )}
        </div>

        {/* Shipping Notice Trigger (Exact match to /store/seller1) */}
        <button
          type="button"
          onClick={() => setSelectedProductModal(product)}
          className="w-full flex items-center justify-between text-[10.5px] text-slate-600 dark:text-slate-400 bg-slate-100/90 hover:bg-slate-200/80 dark:bg-slate-800/80 dark:hover:bg-slate-800 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 transition cursor-pointer text-left"
        >
          <div className="flex items-center gap-1 truncate">
            <span className="text-[9.5px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider shrink-0">Shipping:</span>
            <span className="truncate">Based on location</span>
          </div>
          <ChevronRight className="h-3 w-3 text-slate-400 shrink-0 ml-1" />
        </button>

        {/* Action Buttons: Buy with Protection + Contact Icons */}
        <div className="pt-1.5 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedProductModal(product)}
            className="flex-1 py-1.5 px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center justify-center whitespace-nowrap truncate cursor-pointer"
          >
            <span className="truncate">Buy with Protection</span>
          </button>
          <div className="flex items-center gap-1 shrink-0">
            {product.seller_phone && (
              <a
                href={`tel:${product.seller_phone}`}
                className="h-7 w-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/60 dark:hover:text-blue-400 text-slate-700 dark:text-slate-300 flex items-center justify-center border border-slate-200 dark:border-slate-700 transition shadow-2xs cursor-pointer"
                title={`Call seller (${product.seller_phone})`}
                aria-label={`Call seller at ${product.seller_phone}`}
              >
                <Phone className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              </a>
            )}
            {product.whatsapp_contact_url && (
              <a
                href={product.whatsapp_contact_url}
                target="_blank"
                rel="noopener noreferrer"
                className="h-7 w-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center shadow-2xs transition cursor-pointer"
                title="Chat with seller on WhatsApp"
                aria-label="Chat with seller on WhatsApp"
              >
                <MessageCircle className="h-3.5 w-3.5" />
              </a>
            )}
            <Link
              to={`/store/${product.seller_username}`}
              className="h-7 w-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/60 dark:hover:text-blue-400 text-slate-700 dark:text-slate-300 flex items-center justify-center border border-slate-200 dark:border-slate-700 transition shadow-2xs"
              title={`Visit ${product.seller_shop_name || product.seller_username}'s storefront`}
              aria-label="Visit seller storefront"
            >
              <Store className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );

  // Render Shop Card
  const renderShopCard = (shop: ShopCard, isFeaturedAd: boolean = false) => {
    const shopWhatsappUrl = getShopWhatsappUrl(shop.seller_phone, shop.shop_name, shop.seller_username);
    const categoryName = shop.shop_categories && shop.shop_categories.length > 0
      ? shop.shop_categories[0]
      : (shop.shop_category || 'Ghanaian Marketplace');

    return (
      <div
        key={shop.seller_id}
        className={`rounded-3xl p-5 sm:p-6 transition-all border flex flex-col justify-between shadow-sm hover:shadow-xl ${
          isFeaturedAd
            ? 'bg-gradient-to-b from-amber-500/10 via-white to-white dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 border-amber-400 dark:border-amber-600/60 ring-2 ring-amber-400/20 shadow-amber-500/10'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-500/40'
        }`}
      >
        <div className="space-y-3">
          {/* Top Header: Avatar, Name, Handle, Featured Badge */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link to={`/store/${shop.seller_username}`} className="shrink-0">
                {shop.profile_picture_url ? (
                  <img
                    src={shop.profile_picture_url}
                    alt={shop.shop_name}
                    className="w-12 h-12 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shadow-sm"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-black text-base shadow-sm">
                    {(shop.shop_name || shop.seller_username).charAt(0).toUpperCase()}
                  </div>
                )}
              </Link>

              <div className="min-w-0">
                <Link to={`/store/${shop.seller_username}`} className="group block">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="font-extrabold text-slate-900 dark:text-slate-100 text-sm sm:text-base group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                      {shop.shop_name}
                    </h3>
                    <IconTooltip text="Verified Merchant">
                      <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    </IconTooltip>
                  </div>
                  <p className="font-mono text-xs text-blue-600 dark:text-blue-400 font-semibold group-hover:underline">
                    @{shop.seller_username}
                  </p>
                </Link>
              </div>
            </div>

            {isFeaturedAd && (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-500 text-white uppercase tracking-wider flex items-center gap-1 shrink-0">
                Featured Ad
              </span>
            )}
          </div>

          {/* Stats & Category Badges */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-lg text-[11px] border border-slate-200/80 dark:border-slate-700/60">
              <span>{categoryName}</span>
            </span>

            {shop.total_completed_escrows > 0 && (
              <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-lg text-[11px] border border-emerald-200/80 dark:border-emerald-800/60">
                <span>{shop.total_completed_escrows} Orders</span>
              </span>
            )}

            {shop.avg_overall > 0 ? (
              <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 rounded-lg text-[11px] border border-amber-200/80 dark:border-amber-800/60">
                <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                <span>{shop.avg_overall.toFixed(1)}</span>
                <span className="text-slate-400">({shop.total_reviews_count})</span>
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/60">
                New Store
              </span>
            )}
          </div>

          {/* Description */}
          {shop.shop_description && (
            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
              {shop.shop_description}
            </p>
          )}

          {/* Featured Active Products Pill Previews */}
          {shop.featured_products && shop.featured_products.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Featured Items:
              </p>
              <div className="space-y-1.5">
                {shop.featured_products.slice(0, 3).map(product => (
                  <button
                    key={product.link_id}
                    type="button"
                    onClick={() => setSelectedProductModal({
                      link_id: product.link_id,
                      title: product.title,
                      price_ghs: product.price_ghs,
                      image_url: product.image_url,
                      description: product.description || '',
                      category: shop.shop_category,
                      seller_username: shop.seller_username,
                      seller_shop_name: shop.shop_name,
                      seller_phone: shop.seller_phone,
                      badge_verified_seller: Boolean(shop.badge_title?.toLowerCase().includes('verified') || shop.badge_title?.toLowerCase().includes('top-rated')),
                      badge_title: shop.badge_title,
                      seller_avg_rating: shop.avg_overall,
                      seller_review_count: shop.total_reviews_count,
                      whatsapp_contact_url: getProductWhatsappUrl(
                        shop.seller_phone,
                        product.title,
                        product.price_ghs,
                        shop.shop_name,
                        shop.shop_category,
                        product.image_url
                      )
                    })}
                    className="w-full text-left p-2 rounded-xl bg-slate-50 dark:bg-slate-950/80 hover:bg-blue-50 dark:hover:bg-blue-950/40 border border-slate-200/80 dark:border-slate-800 transition flex items-center justify-between gap-2 group/prod cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 group-hover/prod:text-blue-600 dark:group-hover/prod:text-blue-400 truncate">
                      {product.title}
                    </span>
                    <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 font-mono shrink-0">
                      GH₵ {product.price_ghs.toFixed(2)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions: Visit Store & Direct Contact Icons */}
        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <Link
            to={`/store/${shop.seller_username}`}
            className="flex-1 py-2 px-3 rounded-xl bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold text-xs transition flex items-center justify-center gap-1.5 text-center"
          >
            <span>Visit Store</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>

          <div className="flex items-center gap-1.5 shrink-0">
            {shop.seller_phone && (
              <a
                href={`tel:${shop.seller_phone}`}
                className="h-8 w-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/60 dark:hover:text-blue-400 text-slate-700 dark:text-slate-300 flex items-center justify-center border border-slate-200 dark:border-slate-700 transition shadow-2xs cursor-pointer"
                title={`Call merchant (${shop.seller_phone})`}
                aria-label={`Call merchant at ${shop.seller_phone}`}
              >
                <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              </a>
            )}

            {shopWhatsappUrl && (
              <a
                href={shopWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 w-8 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center shadow-xs transition cursor-pointer"
                title="Chat on WhatsApp"
                aria-label="Chat with merchant on WhatsApp"
              >
                <MessageCircle className="w-4 h-4" />
              </a>
            )}
          </div>
        </div>
      </div>
    );
  };

  const totalShops = featuredShops.length + Math.max(totalStandardShops, standardShops.length);

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-16 transition-colors">
      <SEOHead
        title="Verified Sellers & Storefront Directory | HendAxis Trust"
        description="Explore verified social commerce sellers and registered businesses protected by HendAxis Trust in Ghana."
        canonicalUrl="https://trust.hendaxis.com/shops"
      />

      {/* Streamlined Hero Search Section (Optimized for Mobile & Fast Product Discovery) */}
      <div className="bg-slate-950 text-white min-h-[290px] sm:min-h-[360px] px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-5 sm:pb-6 relative overflow-hidden flex flex-col justify-between border-b border-slate-800">
        <div className="absolute inset-0 z-0">
          <img src={heroBanner} alt="Marketplace Banner" className="w-full h-full object-cover opacity-100" fetchPriority="high" decoding="async" loading="eager" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/50 to-slate-950/25" />
        </div>

        <div className="max-w-5xl w-full mx-auto relative z-10 flex flex-col justify-between flex-1 space-y-3">
          <div className="text-center space-y-1">
            <div className="inline-flex items-center px-3 py-1 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-300 text-xs font-bold uppercase tracking-wider backdrop-blur-md">
              Ghana's Protected Marketplace
            </div>
            <h1 className="text-xl sm:text-3xl font-black text-white tracking-tight drop-shadow-md">
              Verified Shops & Protected Marketplace
            </h1>
          </div>

          {/* Search Bar & Category Scroller */}
          <div className="space-y-2.5 w-full">
            {/* Search Input Box */}
            <form onSubmit={handleSearchSubmit} className="relative max-w-2xl mx-auto">
              <Search className="h-4 sm:h-5 w-4 sm:w-5 absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 text-slate-300 z-10" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search products or shops (e.g. 'iPhone 15', 'Sneakers', 'Solar', 'Wigs')..."
                className="w-full pl-10 sm:pl-12 pr-28 sm:pr-36 py-3 sm:py-3.5 bg-black/45 hover:bg-black/55 focus:bg-black/65 backdrop-blur-md rounded-2xl text-xs sm:text-sm border border-white/20 shadow-xl focus:ring-4 focus:ring-blue-500/30 outline-none font-medium transition-all text-white placeholder-slate-300"
              />
              {query.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    const params = new URLSearchParams(window.location.search);
                    params.delete('query');
                    params.delete('search');
                    setSearchParams(params, { replace: true });
                  }}
                  className="absolute right-24 sm:right-28 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1 rounded-full transition cursor-pointer"
                  title="Clear search"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              <button
                type="submit"
                className="absolute right-1.5 top-1.5 bottom-1.5 px-3.5 sm:px-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl transition shadow flex items-center gap-1.5 cursor-pointer"
              >
                {isSearching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Search</span>
              </button>
            </form>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar scrollbar-none pt-1">
              <button
                onClick={() => handleCategorySelect('All')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition backdrop-blur-md cursor-pointer ${
                  selectedCategory === 'All'
                    ? 'bg-blue-600 text-white shadow-md border border-blue-400/40'
                    : 'bg-black/40 hover:bg-black/55 text-white/90 hover:text-white border border-white/20'
                }`}
              >
                All Categories
              </button>

              {MARKETPLACE_CATEGORIES.map(cat => {
                const isSelected = selectedCategory === cat.name;
                return (
                  <button
                    key={cat.id}
                    onClick={() => handleCategorySelect(cat.name)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition backdrop-blur-md cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-md border border-blue-400/40'
                        : 'bg-black/40 hover:bg-black/55 text-white/90 hover:text-white border border-white/20'
                    }`}
                  >
                    <span>{cat.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 mt-6 sm:mt-8 space-y-6">

        {/* View Mode Switcher, Sorting & Merchant CTAs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              onClick={() => setActiveTab('ALL')}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'ALL'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All Results
            </button>

            <button
              onClick={() => setActiveTab('SHOPS')}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'SHOPS'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Verified Shops ({totalShops})
            </button>

            <button
              onClick={() => setActiveTab('PRODUCTS')}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'PRODUCTS'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Products ({processedProducts.length})
            </button>
          </div>

          {/* Right Action Bar: Sorting Controls & Promote / Register CTAs */}
          <div className="flex items-center gap-2.5 flex-wrap justify-between md:justify-end">
            {/* Sort Dropdown */}
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 shadow-2xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
              <label htmlFor="sort-select" className="sr-only">Sort directory results</label>
              <select
                id="sort-select"
                value={sortBy}
                onChange={e => setSortBy(e.target.value as SortOption)}
                aria-label="Sort directory results"
                className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-300 outline-none cursor-pointer pr-1"
              >
                <option value="RELEVANCE" className="dark:bg-slate-900">Sort: Default</option>
                <option value="RATING" className="dark:bg-slate-900">Top Rated</option>
                <option value="ESCROWS" className="dark:bg-slate-900">Most Orders Completed</option>
                <option value="PRICE_ASC" className="dark:bg-slate-900">Price: Low to High</option>
                <option value="PRICE_DESC" className="dark:bg-slate-900">Price: High to Low</option>
              </select>
            </div>

            {/* Merchant Buttons */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowPromoteModal(true)}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-black text-xs transition shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                Advertise My Shop
              </button>

              {!user && (
                <Link
                  to="/register"
                  className="px-3.5 py-2 rounded-xl bg-[#0363ff] hover:bg-blue-600 text-white font-bold text-xs transition shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  List Store Free
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Quick Price Range Filter Chips (Displayed when in ALL or PRODUCTS view) */}
        {(activeTab === 'ALL' || activeTab === 'PRODUCTS') && matchedProducts.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-1">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 whitespace-nowrap">
              Price Range:
            </span>
            {[
              { id: 'ALL', label: 'All Prices' },
              { id: 'UNDER_200', label: '< GH₵ 200' },
              { id: '200_1000', label: 'GH₵ 200 – 1,000' },
              { id: '1000_5000', label: 'GH₵ 1,000 – 5,000' },
              { id: 'OVER_5000', label: 'GH₵ 5,000+' }
            ].map(p => (
              <button
                key={p.id}
                onClick={() => setPriceRange(p.id as PriceFilter)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  priceRange === p.id
                    ? 'bg-blue-50 dark:bg-blue-950/60 border border-blue-500 text-blue-600 dark:text-blue-400 font-bold shadow-2xs'
                    : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}

            {(priceRange !== 'ALL' || sortBy !== 'RELEVANCE' || query || selectedCategory !== 'All') && (
              <button
                onClick={handleClearFilters}
                className="ml-auto text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" /> Reset Filters
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="space-y-8 animate-pulse" aria-label="Loading marketplace shops">
            <div className="flex items-center justify-between">
              <div className="space-y-2">
                <div className="h-6 w-48 bg-slate-200 dark:bg-slate-800 rounded-lg" />
                <div className="h-3.5 w-72 bg-slate-200/80 dark:bg-slate-800/70 rounded-lg" />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-slate-200 dark:bg-slate-800 shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-3/4 bg-slate-200 dark:bg-slate-800 rounded" />
                      <div className="h-3 w-1/2 bg-slate-200/70 dark:bg-slate-800/70 rounded" />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <div className="h-5 w-24 bg-slate-200 dark:bg-slate-800 rounded-lg" />
                    <div className="h-5 w-20 bg-slate-200/70 dark:bg-slate-800/70 rounded-lg" />
                  </div>
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="h-9 bg-slate-100 dark:bg-slate-800/70 rounded-xl" />
                    <div className="h-9 bg-slate-100 dark:bg-slate-800/70 rounded-xl" />
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex gap-2">
                    <div className="h-9 flex-1 bg-slate-200 dark:bg-slate-800 rounded-xl" />
                    <div className="h-9 w-9 bg-slate-200 dark:bg-slate-800 rounded-xl" />
                    <div className="h-9 w-9 bg-slate-200 dark:bg-slate-800 rounded-xl" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-12">

            {/* 1. VERIFIED SHOPS SECTION */}
            {(activeTab === 'ALL' || activeTab === 'SHOPS') && (
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                      Verified Shops ({totalShops})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Identity-verified merchants with buyer protection guarantees.
                    </p>
                  </div>
                </div>

                {/* ROW 1: FEATURED SPONSORED SHOPS (Paid Advertisements) */}
                {featuredShops.length > 0 && (
                  <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100">Featured Sponsored Shops</h3>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">Promoted merchants with verified active catalogs</p>
                      </div>
                      <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-900/50 px-3 py-0.5 rounded-full border border-amber-300/80 dark:border-amber-800">
                        {featuredShops.length} Sponsored
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {featuredShops.map(shop => renderShopCard(shop, true))}
                    </div>
                  </div>
                )}

                {/* ROWS 2 & 3: STANDARD / RANDOM SHOPS */}
                {processedStandardShops.length > 0 && (
                  <div className="space-y-4">
                    {featuredShops.length > 0 && (
                      <h3 className="text-sm font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <span>All Verified Shops</span>
                      </h3>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {((showAllStores || activeTab === 'SHOPS') ? processedStandardShops : processedStandardShops.slice(0, 6)).map(shop => renderShopCard(shop, false))}
                    </div>

                    {/* View All / Collapse Button */}
                    {processedStandardShops.length > 6 && activeTab === 'ALL' && (
                      <div className="text-center pt-2">
                        <button
                          onClick={() => setShowAllStores(!showAllStores)}
                          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold transition shadow-2xs cursor-pointer border border-slate-200 dark:border-slate-700"
                        >
                          <span>{showAllStores ? 'Show Fewer Shops' : `View All Verified Shops (${totalShops})`}</span>
                        </button>
                      </div>
                    )}

                    {/* Load more (server-side pagination) */}
                    {hasMoreShops && (showAllStores || activeTab === 'SHOPS') && (
                      <div className="text-center pt-2">
                        <button
                          onClick={() => fetchDirectory(shopsPage + 1)}
                          disabled={loadingMore}
                          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold transition cursor-pointer disabled:opacity-60"
                        >
                          <span>{loadingMore ? 'Loading...' : `Load more shops (${Math.max(totalStandardShops - standardShops.length, 0)} remaining)`}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {standardShops.length === 0 && featuredShops.length === 0 && (
                  <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 sm:p-12 text-center border border-slate-200 dark:border-slate-800 space-y-4">
                    <Shield className="h-12 w-12 mx-auto text-slate-300 dark:text-slate-700" />
                    <div>
                      <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No matching shops found</h3>
                      <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                        Try exploring popular categories or clearing your search filter.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2 justify-center pt-2">
                      {POPULAR_SUGGESTIONS.map(cat => (
                        <button
                          key={cat}
                          onClick={() => handleCategorySelect(cat)}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-slate-700 dark:text-slate-300 hover:text-blue-600 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                        >
                          {cat}
                        </button>
                      ))}
                    </div>

                    <div className="pt-3">
                      <button
                        onClick={handleClearFilters}
                        className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs transition shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Clear All Filters
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. RECENT CUSTOMER REVIEWS (Shown when browsing without active search query) */}
            {!query.trim() && (activeTab === 'ALL') && (
              <div className="pt-2">
                <RecentReviewsCarousel
                  mode="multi-column"
                  title="Recent Customer Reviews"
                  subtitle="Explore verified feedback and ratings from recent protected purchases across Ghana."
                />
              </div>
            )}

            {/* 3. MATCHED PRODUCTS & PROTECTED OFFERS GRID */}
            {(activeTab === 'ALL' || activeTab === 'PRODUCTS') && (
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                      {query.trim() ? `Search Results for "${query}"` : 'Marketplace Products & Protected Offers'} ({processedProducts.length})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Shipping cost is based on your location and agreed upon with the merchant.
                    </p>
                  </div>
                </div>

                {processedProducts.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 sm:p-12 text-center border border-slate-200 dark:border-slate-800 space-y-4">
                    <ShoppingBag className="h-12 w-12 mx-auto text-slate-300 dark:text-slate-700" />
                    <div>
                      <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No matching products found</h3>
                      <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                        Try searching with broader terms or choose a category below.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2 justify-center pt-2">
                      {POPULAR_SUGGESTIONS.map(cat => (
                        <button
                          key={cat}
                          onClick={() => handleCategorySelect(cat)}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-slate-700 dark:text-slate-300 hover:text-blue-600 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                        >
                          {cat}
                        </button>
                      ))}
                    </div>

                    <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                      <button
                        onClick={handleClearFilters}
                        className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs transition shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Clear All Filters
                      </button>
                      <Link
                        to="/for-buyers"
                        className="px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs transition inline-flex items-center gap-1.5"
                      >
                        <span>How to buy safely from any vendor</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                    {processedProducts.map(renderProductCard)}
                  </div>
                )}
              </div>
            )}

          </div>
        )}

      </div>

      {/* SHOP PROMOTION MODAL */}
      {showPromoteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl max-w-md w-full max-h-[90vh] sm:max-h-[85vh] flex flex-col overflow-hidden relative my-auto">
            
            <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-amber-500 to-orange-600 text-white shrink-0">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold">Advertise Your Store</h3>
              </div>
              <button onClick={() => setShowPromoteModal(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
              {!user ? (
                <div className="text-center space-y-4 py-4">
                  <h4 className="text-lg font-bold text-slate-900 dark:text-slate-100">Advertise Your Verified Store</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                    Log in as a verified seller to feature your shop at the top of the Marketplace Directory.
                  </p>
                  <Link
                    to="/login"
                    className="inline-block px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition"
                  >
                    Log In to Advertise
                  </Link>
                </div>
              ) : showApprovalStep && approvalData ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 space-y-2">
                    <h4 className="text-sm font-bold text-blue-900 dark:text-blue-200 flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-blue-600" />
                      Wallet Payment Confirmation
                    </h4>
                    <p className="text-xs text-blue-800 dark:text-blue-300 leading-relaxed">
                      Deducting <strong>GH₵ {approvalData.fee.toFixed(2)}</strong> from your available wallet balance for {promoteDuration} days of featured advertising.
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Remaining wallet balance after deduction: <strong>GH₵ {approvalData.remaining.toFixed(2)}</strong>
                    </p>
                  </div>

                  {promoteError && <p className="text-xs text-rose-500">{promoteError}</p>}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handlePromoteSubmit(undefined, false, true)}
                      disabled={isPromoting}
                      className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition cursor-pointer"
                    >
                      {isPromoting ? 'Processing...' : 'Confirm & Deduct Wallet'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePromoteSubmit(undefined, true, false)}
                      disabled={isPromoting}
                      className="px-4 py-3 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl transition cursor-pointer"
                    >
                      Pay via MoMo / Card
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handlePromoteSubmit} className="space-y-4">
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Feature your shop at the top of the Marketplace Directory with a "Featured Ad" badge to drive buyer discovery.
                  </p>

                  <div className="grid grid-cols-2 gap-3">
                    <div
                      onClick={() => setPromoteDuration(7)}
                      className={`p-3.5 rounded-2xl border cursor-pointer text-center transition ${
                        promoteDuration === 7
                          ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <span className="text-xs font-bold block">7 Days</span>
                      <span className="text-lg font-black text-amber-600">GH₵ 50</span>
                    </div>

                    <div
                      onClick={() => setPromoteDuration(30)}
                      className={`p-3.5 rounded-2xl border cursor-pointer text-center transition ${
                        promoteDuration === 30
                          ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <span className="text-xs font-bold block">30 Days</span>
                      <span className="text-lg font-black text-amber-600">GH₵ 150</span>
                    </div>
                  </div>

                  {promoteError && <p className="text-xs text-rose-500">{promoteError}</p>}
                  {promoteSuccess && <p className="text-xs text-emerald-500">{promoteSuccess}</p>}

                  <button
                    type="submit"
                    disabled={isPromoting}
                    className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl transition shadow-lg shadow-amber-500/25 cursor-pointer disabled:opacity-50"
                  >
                    {isPromoting ? 'Processing Promotion...' : `Promote Shop for GH₵ ${promoteDuration === 7 ? '50' : '150'}`}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}



      {/* Product Details, Larger Image Preview & Delivery Modal */}
      <ProductDetailModal
        product={selectedProductModal}
        onClose={() => setSelectedProductModal(null)}
      />

    </div>
  );
}
