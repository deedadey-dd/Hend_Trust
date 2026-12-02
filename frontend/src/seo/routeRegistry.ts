export interface PublicRouteEntry {
  path: string;
  outputPath: string;
  defaultTitle: string;
  defaultDescription: string;
}

export const BASE_URL = 'https://trust.hendaxis.com';

export const PUBLIC_INDEXABLE_ROUTES: PublicRouteEntry[] = [
  {
    path: '/',
    outputPath: 'index.html',
    defaultTitle: "HendAxis Trust — Ghana's Trust & Payment Protection Platform for Transactions & Contracts",
    defaultDescription: 'Injecting trust into every payment, delivery and service contracts across Ghana!',
  },
  {
    path: '/for-buyers',
    outputPath: 'for-buyers.html',
    defaultTitle: 'Secure Online Shopping & Buyer Protection | HendAxis Trust',
    defaultDescription:
      'Buy online with greater confidence using HendAxis Trust. Your payment is held securely in trust until the transaction conditions are fulfilled.',
  },
  {
    path: '/for-sellers',
    outputPath: 'for-sellers.html',
    defaultTitle: 'Sell Online with Buyer-Seller Payment Protection | HendAxis Trust',
    defaultDescription:
      'Accept online payments with conditional trust protection. HendAxis Trust helps sellers build buyer confidence while protecting transaction payments.',
  },
  {
    path: '/how-it-works',
    outputPath: 'how-it-works.html',
    defaultTitle: 'How HendAxis Works | HendAxis Trust',
    defaultDescription:
      'Learn how HendAxis Trust protects buyers and sellers by holding payment securely until the agreed transaction conditions are fulfilled.',
  },
  {
    path: '/trust-center',
    outputPath: 'trust-center.html',
    defaultTitle: 'Trust & Security Center | HendAxis Trust',
    defaultDescription:
      'Discover how HendAxis Trust guarantees payment security with double-entry ledgers, verified sellers, encryption, and dispute arbitration in Ghana.',
  },
  {
    path: '/guides',
    outputPath: 'guides.html',
    defaultTitle: 'Guides & Safe Trading Hub | HendAxis Trust',
    defaultDescription:
      'Step-by-step guides and best practices for safe online trading, buyer protection, and dispute resolution with HendAxis Trust in Ghana.',
  },
  {
    path: '/referrals',
    outputPath: 'referrals.html',
    defaultTitle: 'Referral Program & Rewards | HendAxis Trust',
    defaultDescription:
      'Earn cash rewards and fee discounts by referring buyers and sellers to the HendAxis Trust platform.',
  },
  {
    path: '/shops',
    outputPath: 'shops.html',
    defaultTitle: 'Verified Sellers & Storefront Directory | HendAxis Trust',
    defaultDescription:
      'Explore verified social commerce sellers and registered businesses protected by HendAxis Trust in Ghana.',
  },
  {
    path: '/reviews',
    outputPath: 'reviews.html',
    defaultTitle: 'Verified Customer Reviews — HendAxis Trust',
    defaultDescription:
      'Browse authentic verified customer reviews and ratings for online merchants across Ghana.',
  },
  {
    path: '/developers',
    outputPath: 'developers.html',
    defaultTitle: 'Developer Hub & Escrow API Reference | HendAxis Trust',
    defaultDescription:
      'Integrate HendAxis Trust escrow checkout, logistics tracking, and real-time webhooks into your e-commerce store or marketplace.',
  },
  {
    path: '/help',
    outputPath: 'help.html',
    defaultTitle: 'Help Center & Support FAQs | HendAxis Trust',
    defaultDescription:
      'Find answers to frequently asked questions regarding protected payments, transaction disputes, seller verification, and MoMo payouts.',
  },
  {
    path: '/contact',
    outputPath: 'contact.html',
    defaultTitle: 'Contact HendAxis Trust Support | HendAxis Trust',
    defaultDescription:
      'Get in touch with the HendAxis Trust team for transaction assistance, dispute support, seller verification, and partnership inquiries.',
  },
];

export const ALIAS_REDIRECT_ROUTES: Record<string, string> = {
  '/directory': '/shops',
  '/security': '/trust-center',
  '/scam-prevention': '/guides',
  '/refer': '/referrals',
  '/docs/api': '/developers',
};
