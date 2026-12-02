from django.conf import settings
from django.contrib import admin
from django.urls import path
from .api import api
from apps.core.seo import (
    robots_view,
    sitemap_view,
    storefront_canonical_redirect_view,
    storefront_seo_view,
)
from apps.core.views import admin_honeypot_view, health_check_view

admin_url_path = getattr(settings, 'DJANGO_ADMIN_URL', 'admin/').strip('/') + '/'

urlpatterns = [
    path('health/', health_check_view, name='health_root'),
    path('api/health/', health_check_view, name='health_check'),
    path('robots.txt', robots_view, name='robots'),
    path('sitemap.xml', sitemap_view, name='sitemap'),
    path('store/<str:identifier>', storefront_seo_view, name='storefront_seo'),
    path('store/<str:identifier>/', storefront_canonical_redirect_view, name='storefront_slash_redirect'),
    path('seller/<str:identifier>', storefront_canonical_redirect_view, name='seller_canonical_redirect'),
    path('seller/<str:identifier>/', storefront_canonical_redirect_view, name='seller_slash_redirect'),
    path(admin_url_path, admin.site.urls),
    path(f'api/{admin_url_path}', admin.site.urls),
    path('api/v1/', api.urls),
]

# If admin URL is customized away from 'admin/', set decoy honeypot trap on /admin/
if admin_url_path != 'admin/':
    urlpatterns.insert(2, path('admin/', admin_honeypot_view, name='admin_honeypot'))

