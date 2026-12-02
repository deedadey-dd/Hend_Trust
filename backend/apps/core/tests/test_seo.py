import xml.etree.ElementTree as ET
from pathlib import Path
import pytest
from django.conf import settings
from django.test import Client
from apps.links.models import PaymentLink
from apps.users.models import User, VerificationStatus


@pytest.mark.django_db
class TestTechnicalSEO:
    def test_robots_txt_permits_public_and_blocks_private(self):
        client = Client()
        resp = client.get('/robots.txt')
        assert resp.status_code == 200
        body = resp.content.decode('utf-8')

        assert 'Allow: /for-buyers' in body
        assert 'Allow: /shops' in body
        assert 'Allow: /store/' in body
        assert 'Disallow: /dashboard' in body
        assert 'Disallow: /admin' in body
        assert 'Disallow: /l/' in body
        assert 'Disallow: /login' in body
        assert 'Disallow: /register' in body
        assert 'Sitemap:' in body
        assert '/sitemap.xml' in body

    def test_sitemap_xml_contains_only_canonical_public_urls(self):
        active_seller = User.objects.create_user(
            username='verified_kofi',
            email='kofi@example.com',
            phone_number='0240000001',
            password='Password123!',
            shop_name='Kofi Electronics',
            shop_description='Trusted electronics in Accra',
            verification_status=VerificationStatus.APPROVED,
            is_active=True,
            is_suspended=False,
        )
        User.objects.create_user(
            username='suspended_shop',
            email='suspended@example.com',
            phone_number='0240000002',
            password='Password123!',
            shop_name='Suspended Shop',
            is_active=True,
            is_suspended=True,
        )
        PaymentLink.objects.create(
            seller=active_seller,
            title='Private Checkout Link',
            description='Should not appear in sitemap',
            price_ghs=250.00,
            is_active=True,
        )

        client = Client()
        resp = client.get('/sitemap.xml')
        assert resp.status_code == 200
        assert 'application/xml' in resp['Content-Type']

        xml_text = resp.content.decode('utf-8')
        assert '<priority>' not in xml_text
        assert '<changefreq>' not in xml_text
        assert '<lastmod>' not in xml_text
        assert '2026-09-25' not in xml_text
        assert '/l/' not in xml_text
        assert '/directory' not in xml_text
        assert 'suspended_shop' not in xml_text

        root = ET.fromstring(xml_text)
        ns = {'sm': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
        locs = [el.text for el in root.findall('sm:url/sm:loc', ns)]

        assert any(loc.endswith('/for-buyers') for loc in locs)
        assert any(loc.endswith('/shops') for loc in locs)
        assert any(loc.endswith('/store/verified_kofi') for loc in locs)
        # No non-root trailing slashes
        for loc in locs:
            path = loc.split('://', 1)[1].split('/', 1)[1] if '/' in loc.split('://', 1)[1] else ''
            if path:
                assert not path.endswith('/'), f'Unexpected trailing slash in sitemap URL: {loc}'

    def test_valid_storefront_returns_200_with_canonical_and_no_pii(self):
        seller = User.objects.create_user(
            username='accra_gadgets',
            email='secret-owner-email@example.com',
            password='Password123!',
            phone_number='0241234567',
            shop_name='Accra Gadgets Hub',
            shop_description='Original phones and laptops with escrow protection.',
            verification_status=VerificationStatus.APPROVED,
            is_active=True,
            is_suspended=False,
        )
        PaymentLink.objects.create(
            seller=seller,
            title='Samsung Galaxy A55',
            price_ghs=4200.00,
            is_active=True,
        )

        client = Client()
        resp = client.get('/store/accra_gadgets')
        assert resp.status_code == 200
        html_body = resp.content.decode('utf-8')

        assert '<title>Accra Gadgets Hub' in html_body
        assert '<link rel="canonical" href="' in html_body
        assert '/store/accra_gadgets"' in html_body
        assert 'Accra Gadgets Hub' in html_body
        assert 'Samsung Galaxy A55' in html_body
        assert 'application/ld+json' in html_body
        # Private seller email must not leak in pre-rendered storefront HTML
        assert 'secret-owner-email@example.com' not in html_body

    def test_nonexistent_and_suspended_storefronts_return_404(self):
        User.objects.create_user(
            username='banned_vendor',
            email='banned@example.com',
            password='Password123!',
            shop_name='Banned Vendor',
            is_active=True,
            is_suspended=True,
        )

        client = Client()
        resp_missing = client.get('/store/does-not-exist-999')
        assert resp_missing.status_code == 404
        assert 'noindex' in resp_missing.get('X-Robots-Tag', '')
        assert 'noindex' in resp_missing.content.decode('utf-8')

        resp_suspended = client.get('/store/banned_vendor')
        assert resp_suspended.status_code == 404

    def test_storefront_trailing_slash_and_seller_alias_redirect_301(self):
        User.objects.create_user(
            username='kumasi_kicks',
            email='kicks@example.com',
            password='Password123!',
            shop_name='Kumasi Kicks',
            is_active=True,
            is_suspended=False,
        )

        client = Client()
        r1 = client.get('/store/kumasi_kicks/')
        assert r1.status_code == 301
        assert r1['Location'].endswith('/store/kumasi_kicks')

        r2 = client.get('/seller/kumasi_kicks')
        assert r2.status_code == 301
        assert r2['Location'].endswith('/store/kumasi_kicks')

    def test_sitemap_static_urls_match_built_dist_files(self):
        dist_dir = Path(settings.BASE_DIR).parent / 'frontend' / 'dist'
        if not dist_dir.exists():
            pytest.skip('frontend/dist not built')

        client = Client()
        resp = client.get('/sitemap.xml')
        root = ET.fromstring(resp.content.decode('utf-8'))
        ns = {'sm': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
        for el in root.findall('sm:url/sm:loc', ns):
            loc = el.text or ''
            path = '/' + loc.split('://', 1)[1].split('/', 1)[1] if '/' in loc.split('://', 1)[1] else '/'
            if path.startswith('/store/'):
                assert client.get(path).status_code == 200
            elif path == '/':
                assert (dist_dir / 'index.html').exists()
            else:
                assert (dist_dir / f"{path.lstrip('/')}.html").exists(), f'Missing pre-rendered file for {path}'
