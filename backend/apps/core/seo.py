import html
import json
import re
import uuid
from pathlib import Path
from django.conf import settings
from django.db.models import Avg, Count, Q
from django.http import HttpResponse, HttpResponsePermanentRedirect
from apps.links.models import PaymentLink
from apps.reviews.models import SellerReview
from apps.users.models import User, VerificationStatus

STATIC_PUBLIC_PATHS = [
    '/',
    '/for-buyers',
    '/for-sellers',
    '/how-it-works',
    '/trust-center',
    '/guides',
    '/referrals',
    '/shops',
    '/reviews',
    '/developers',
    '/help',
    '/contact',
]


def _get_frontend_dist_dir() -> Path:
    return Path(settings.BASE_DIR).parent / 'frontend' / 'dist'


def _read_dist_html(filename: str) -> str | None:
    path = _get_frontend_dist_dir() / filename
    if path.exists():
        return path.read_text(encoding='utf-8')
    return None


def robots_view(request):
    """
    Serves robots.txt allowing search engines to crawl public pages and
    storefronts while disallowing private portals, auth pages, and
    transaction-specific payment/tracking URLs.
    """
    main_domain = getattr(settings, 'FRONTEND_URL', 'https://trust.hendaxis.com').rstrip('/')
    content = f"""# HendAxis Trust — Robots.txt Rules for Search Engine Crawlers

User-agent: *
Allow: /
Allow: /for-buyers
Allow: /for-sellers
Allow: /how-it-works
Allow: /trust-center
Allow: /guides
Allow: /referrals
Allow: /shops
Allow: /reviews
Allow: /developers
Allow: /help
Allow: /contact
Allow: /store/

# Block private portals, auth flows, and transaction-specific pages
Disallow: /dashboard
Disallow: /dashboard/
Disallow: /admin
Disallow: /admin/
Disallow: /admin-portal/
Disallow: /profile
Disallow: /ledger
Disallow: /create-link
Disallow: /links
Disallow: /notifications
Disallow: /login
Disallow: /register
Disallow: /forgot-password
Disallow: /reset-password
Disallow: /activate-account
Disallow: /l/
Disallow: /track
Disallow: /ad-invoice/
Disallow: /api/

Sitemap: {main_domain}/sitemap.xml
"""
    return HttpResponse(content.strip() + "\n", content_type="text/plain; charset=utf-8")


def sitemap_view(request):
    """
    Dynamically generates an XML sitemap containing only public, canonical,
    indexable HTTP 200 URLs on the canonical domain (without hardcoded lastmod,
    changefreq, or priority noise).
    """
    main_domain = getattr(settings, 'FRONTEND_URL', 'https://trust.hendaxis.com').rstrip('/')

    urls = [f'{main_domain}{path}' for path in STATIC_PUBLIC_PATHS]

    # Active, non-suspended seller storefronts using canonical /store/<username>
    sellers = (
        User.objects.filter(
            is_active=True,
            is_suspended=False,
            shop_name__gt='',
        )
        .exclude(username='')
        .order_by('username')[:1000]
    )
    for seller in sellers:
        urls.append(f'{main_domain}/store/{seller.username}')

    xml_lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for loc in urls:
        xml_lines.append('  <url>')
        xml_lines.append(f'    <loc>{html.escape(loc)}</loc>')
        xml_lines.append('  </url>')
    xml_lines.append('</urlset>')

    return HttpResponse('\n'.join(xml_lines) + '\n', content_type="application/xml; charset=utf-8")


def _render_not_found_html(request) -> HttpResponse:
    html_404 = _read_dist_html('404.html')
    if not html_404:
        html_404 = (
            '<!doctype html><html lang="en"><head><meta charset="UTF-8" />'
            '<title>Page Not Found (404) | HendAxis Trust</title>'
            '<meta name="robots" content="noindex, nofollow" /></head>'
            '<body><main><h1>404 — Storefront Not Found</h1>'
            '<p>The requested storefront does not exist on HendAxis Trust.</p>'
            '<a href="/shops">Browse Verified Shops</a></main></body></html>'
        )
    response = HttpResponse(html_404, status=404, content_type='text/html; charset=utf-8')
    response['X-Robots-Tag'] = 'noindex, nofollow'
    return response


def storefront_canonical_redirect_view(request, identifier: str):
    """301 redirect trailing-slash /store/<id>/ or /seller/<id> to canonical /store/<id>."""
    clean_id = identifier.strip('/')
    return HttpResponsePermanentRedirect(f'/store/{clean_id}')


def storefront_seo_view(request, identifier: str):
    """
    Serves dynamic storefront HTML for /store/<identifier>:
    - Returns HTTP 404 if the seller does not exist, is inactive, or is suspended.
    - 301-redirects to canonical /store/<username> if accessed via UUID, shop_name, or different case.
    - Returns HTTP 200 with seller-specific title, meta description, canonical URL,
      JSON-LD Store schema, and visible storefront summary for crawlers and users.
    """
    clean_id = identifier.strip('/')
    if not clean_id:
        return _render_not_found_html(request)

    try:
        seller_uuid = uuid.UUID(clean_id)
        seller = User.objects.filter(id=seller_uuid, is_active=True, is_suspended=False).first()
    except ValueError:
        seller = User.objects.filter(
            Q(username__iexact=clean_id) | Q(shop_name__iexact=clean_id),
            is_active=True,
            is_suspended=False,
        ).first()

    if not seller:
        return _render_not_found_html(request)

    canonical_slug = seller.username or str(seller.id)
    if clean_id != canonical_slug:
        return HttpResponsePermanentRedirect(f'/store/{canonical_slug}')

    main_domain = getattr(settings, 'FRONTEND_URL', 'https://trust.hendaxis.com').rstrip('/')
    canonical_url = f'{main_domain}/store/{canonical_slug}'
    shop_name = seller.shop_name or f'@{canonical_slug}'
    shop_desc = (
        seller.shop_description
        or f'Shop safely with {shop_name} on HendAxis Trust. Protected Mobile Money & card payments in Ghana.'
    )
    title = f'{shop_name} — Verified Storefront | HendAxis Trust'

    totals = SellerReview.objects.filter(seller=seller, is_active=True).aggregate(
        avg_o=Avg('rating_overall'),
        count=Count('id'),
    )
    avg_rating = round(totals['avg_o'] or 0.0, 1)
    review_count = totals['count'] or 0
    is_verified = seller.verification_status == VerificationStatus.APPROVED

    active_links = list(
        PaymentLink.objects.filter(seller=seller, is_active=True, is_archived=False)
        .order_by('-created_at')[:12]
    )

    json_ld = {
        '@context': 'https://schema.org',
        '@type': 'Store',
        'name': shop_name,
        'description': shop_desc,
        'url': canonical_url,
    }
    if review_count > 0:
        json_ld['aggregateRating'] = {
            '@type': 'AggregateRating',
            'ratingValue': avg_rating,
            'reviewCount': review_count,
        }

    products_html = ''.join(
        f'<li><a href="/l/{html.escape(str(pl.id))}">{html.escape(pl.title)}</a> — GH₵ {float(pl.price_ghs):.2f}</li>'
        for pl in active_links
    )
    verified_badge = '<p>Verified Seller on HendAxis Trust</p>' if is_verified else ''
    rating_line = f'<p>Rating: {avg_rating}/5 ({review_count} verified reviews)</p>' if review_count else ''
    visible_store_html = (
        f'<main class="max-w-5xl mx-auto px-6 py-12">'
        f'<h1>{html.escape(shop_name)}</h1>'
        f'<p>{html.escape(shop_desc)}</p>'
        f'{verified_badge}{rating_line}'
        f'{"<ul>" + products_html + "</ul>" if products_html else ""}'
        f'</main>'
    )

    template_html = _read_dist_html('app.html') or _read_dist_html('index.html')
    if not template_html:
        template_html = (
            '<!doctype html><html lang="en"><head><meta charset="UTF-8" />'
            '<title>HendAxis Trust</title>'
            '<meta name="title" content="HendAxis Trust" />'
            '<meta name="description" content="" />'
            '<meta name="robots" content="index, follow" />'
            '</head><body><div id="root"></div></body></html>'
        )

    esc_title = html.escape(title, quote=True)
    esc_desc = html.escape(shop_desc, quote=True)
    esc_url = html.escape(canonical_url, quote=True)

    page = template_html
    page = re.sub(r'<title>[\s\S]*?</title>', f'<title>{html.escape(title)}</title>', page, flags=re.IGNORECASE)
    page = re.sub(
        r'<meta\s+name=["\']title["\']\s+content=["\'][\s\S]*?["\']\s*/?>',
        f'<meta name="title" content="{esc_title}" />',
        page,
        flags=re.IGNORECASE,
    )
    page = re.sub(
        r'<meta\s+name=["\']description["\']\s+content=["\'][\s\S]*?["\']\s*/?>',
        f'<meta name="description" content="{esc_desc}" />',
        page,
        flags=re.IGNORECASE,
    )
    page = re.sub(
        r'<meta\s+name=["\']robots["\']\s+content=["\'][\s\S]*?["\']\s*/?>',
        '<meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />',
        page,
        flags=re.IGNORECASE,
    )
    if re.search(r'<link\s+rel=["\']canonical["\']', page, flags=re.IGNORECASE):
        page = re.sub(
            r'<link\s+rel=["\']canonical["\']\s+href=["\'][\s\S]*?["\']\s*/?>',
            f'<link rel="canonical" href="{esc_url}" />',
            page,
            flags=re.IGNORECASE,
        )
    else:
        page = page.replace('</head>', f'  <link rel="canonical" href="{esc_url}" />\n  </head>')

    page = re.sub(
        r'<meta\s+property=["\']og:title["\']\s+content=["\'][\s\S]*?["\']\s*/?>',
        f'<meta property="og:title" content="{esc_title}" />',
        page,
        flags=re.IGNORECASE,
    )
    page = re.sub(
        r'<meta\s+property=["\']og:description["\']\s+content=["\'][\s\S]*?["\']\s*/?>',
        f'<meta property="og:description" content="{esc_desc}" />',
        page,
        flags=re.IGNORECASE,
    )
    page = re.sub(
        r'<meta\s+property=["\']og:url["\']\s+content=["\'][\s\S]*?["\']\s*/?>',
        f'<meta property="og:url" content="{esc_url}" />',
        page,
        flags=re.IGNORECASE,
    )
    page = page.replace(
        '</head>',
        f'  <script type="application/ld+json" id="json-ld-schema">{json.dumps(json_ld)}</script>\n  </head>',
    )
    page = re.sub(
        r'<div\s+id=["\']root["\'][^>]*>[\s\S]*?</div>',
        f'<div id="root">{visible_store_html}</div>',
        page,
        count=1,
        flags=re.IGNORECASE,
    )

    return HttpResponse(page, status=200, content_type='text/html; charset=utf-8')
