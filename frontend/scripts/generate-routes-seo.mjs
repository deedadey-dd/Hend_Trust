import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(FRONTEND_DIR, 'dist');

function buildAssetUrlMap() {
  const assetsDir = path.join(DIST_DIR, 'assets');
  const map = new Map();
  if (!fs.existsSync(assetsDir)) return map;

  for (const file of fs.readdirSync(assetsDir)) {
    const ext = path.extname(file);
    const base = path.basename(file, ext);
    // Match Vite hashed output: <name>-<8+char-hash><ext>
    const match = base.match(/^(.+)-[A-Za-z0-9_-]{6,}$/);
    if (match) {
      map.set(`/src/assets/${match[1]}${ext}`, `/assets/${file}`);
    }
  }
  return map;
}

function rewriteDevAssetPaths(html, assetMap) {
  let out = html;
  for (const [devPath, prodPath] of assetMap.entries()) {
    out = out.split(devPath).join(prodPath);
  }
  return out;
}

function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildPageHtml(templateHtml, options) {
  const {
    title,
    description,
    canonical,
    ogImage,
    type = 'website',
    noIndex = false,
    jsonLd = null,
    renderedHtml = '',
    ssrRoute = '',
  } = options;

  let html = templateHtml;
  const escapedTitle = escapeHtmlAttr(title);
  const escapedDesc = escapeHtmlAttr(description);
  const escapedOgImage = escapeHtmlAttr(ogImage || 'https://trust.hendaxis.com/og_preview_banner.jpg');

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(title)}</title>`);
  html = html.replace(
    /<meta\s+name=["']title["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta name="title" content="${escapedTitle}" />`
  );
  html = html.replace(
    /<meta\s+name=["']description["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta name="description" content="${escapedDesc}" />`
  );

  const robotsContent = noIndex
    ? 'noindex, nofollow'
    : 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1';
  html = html.replace(
    /<meta\s+name=["']robots["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta name="robots" content="${robotsContent}" />`
  );

  if (noIndex || !canonical) {
    html = html.replace(/\s*<link\s+rel=["']canonical["']\s+href=["'][\s\S]*?["']\s*\/?>/i, '');
  } else {
    html = html.replace(
      /<link\s+rel=["']canonical["']\s+href=["'][\s\S]*?["']\s*\/?>/i,
      `<link rel="canonical" href="${escapeHtmlAttr(canonical)}" />`
    );
  }

  html = html.replace(
    /<meta\s+property=["']og:type["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta property="og:type" content="${escapeHtmlAttr(type)}" />`
  );
  html = html.replace(
    /<meta\s+property=["']og:title["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta property="og:title" content="${escapedTitle}" />`
  );
  html = html.replace(
    /<meta\s+property=["']og:description["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta property="og:description" content="${escapedDesc}" />`
  );
  if (canonical) {
    html = html.replace(
      /<meta\s+property=["']og:url["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
      `<meta property="og:url" content="${escapeHtmlAttr(canonical)}" />`
    );
    html = html.replace(
      /<meta\s+name=["']twitter:url["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
      `<meta name="twitter:url" content="${escapeHtmlAttr(canonical)}" />`
    );
  }
  html = html.replace(
    /<meta\s+property=["']og:image["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta property="og:image" content="${escapedOgImage}" />`
  );

  html = html.replace(
    /<meta\s+name=["']twitter:title["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta name="twitter:title" content="${escapedTitle}" />`
  );
  html = html.replace(
    /<meta\s+name=["']twitter:description["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta name="twitter:description" content="${escapedDesc}" />`
  );
  html = html.replace(
    /<meta\s+name=["']twitter:image["']\s+content=["'][\s\S]*?["']\s*\/?>/i,
    `<meta name="twitter:image" content="${escapedOgImage}" />`
  );

  if (jsonLd && !noIndex) {
    const jsonLdScript = `\n    <script type="application/ld+json" id="json-ld-schema">${JSON.stringify(jsonLd)}</script>`;
    html = html.replace('</head>', `${jsonLdScript}\n  </head>`);
  }

  // Preload high-priority LCP hero image if present in SSR markup
  const highPriorityImgMatch = renderedHtml.match(/<img[^>]+src=["']([^"']+)["'][^>]+fetchPriority=["']high["']/i)
    || renderedHtml.match(/<img[^>]+fetchPriority=["']high["'][^>]+src=["']([^"']+)["']/i);
  if (highPriorityImgMatch?.[1] && !noIndex) {
    const preloadTag = `\n    <link rel="preload" as="image" href="${escapeHtmlAttr(highPriorityImgMatch[1])}" fetchpriority="high" />`;
    html = html.replace('</head>', `${preloadTag}\n  </head>`);
  }

  const rootAttr = ssrRoute ? ` data-ssr-route="${escapeHtmlAttr(ssrRoute)}"` : '';
  html = html.replace(
    /<div\s+id=["']root["']\s*>[\s\S]*?<\/div>/i,
    `<div id="root"${rootAttr}>${renderedHtml}</div>`
  );

  return html;
}

async function main() {
  const templatePath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(templatePath)) {
    console.error(`[generate-routes-seo] Error: dist/index.html not found at ${templatePath}. Run vite build first.`);
    process.exit(1);
  }

  const templateHtml = fs.readFileSync(templatePath, 'utf8');
  const assetMap = buildAssetUrlMap();

  const vite = await createServer({
    root: FRONTEND_DIR,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });

  try {
    const { renderRoute } = await vite.ssrLoadModule('/src/entry-server.tsx');
    const { PUBLIC_INDEXABLE_ROUTES, BASE_URL } = await vite.ssrLoadModule('/src/seo/routeRegistry.ts');

    console.log(`[generate-routes-seo] Pre-rendering ${PUBLIC_INDEXABLE_ROUTES.length} public React routes...`);

    for (const route of PUBLIC_INDEXABLE_ROUTES) {
      const { html: rawRenderedHtml, seo } = await renderRoute(route.path);
      const renderedHtml = rewriteDevAssetPaths(rawRenderedHtml, assetMap);
      const canonical = seo?.canonicalUrl || `${BASE_URL}${route.path}`;
      const title = seo?.title || route.defaultTitle;
      const description = seo?.description || route.defaultDescription;
      const ogImage = seo?.ogImage || `${BASE_URL}/og_preview_banner.jpg`;
      const jsonLd = seo?.jsonLd || {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
        description,
        url: canonical,
        publisher: {
          '@type': 'Organization',
          name: 'HendAxis Trust',
          url: BASE_URL,
          logo: `${BASE_URL}/favicon.svg`,
        },
      };

      const fullHtml = buildPageHtml(templateHtml, {
        title,
        description,
        canonical,
        ogImage,
        type: seo?.type || 'website',
        noIndex: false,
        jsonLd,
        renderedHtml,
        ssrRoute: route.path,
      });

      const targetFile = path.join(DIST_DIR, route.outputPath);
      fs.writeFileSync(targetFile, fullHtml, 'utf8');
      console.log(`  ✓ Pre-rendered: ${route.outputPath} (${canonical}) -> ${title}`);
    }

    // Generate genuine 404.html (visible NotFoundView + noindex)
    const { html: rawNotFoundHtml, seo: notFoundSeo } = await renderRoute('/404-not-found');
    const notFoundHtml = rewriteDevAssetPaths(rawNotFoundHtml, assetMap);
    const full404Html = buildPageHtml(templateHtml, {
      title: notFoundSeo?.title || 'Page Not Found (404) | HendAxis Trust',
      description: notFoundSeo?.description || 'The requested page could not be found on HendAxis Trust.',
      noIndex: true,
      renderedHtml: notFoundHtml,
      ssrRoute: '/404-not-found',
    });
    fs.writeFileSync(path.join(DIST_DIR, '404.html'), full404Html, 'utf8');
    console.log('  ✓ Pre-rendered: 404.html (noindex, nofollow)');

    // Generate clean SPA shell app.html for private/auth/transaction routes (noindex, no homepage canonical)
    const appShellHtml = buildPageHtml(templateHtml, {
      title: 'HendAxis Trust',
      description: 'HendAxis Trust — Secure Payment Protection Portal',
      noIndex: true,
      renderedHtml: '',
      ssrRoute: '',
    });
    fs.writeFileSync(path.join(DIST_DIR, 'app.html'), appShellHtml, 'utf8');
    console.log('  ✓ Generated: app.html (noindex SPA shell for private/utility routes)');

    console.log('[generate-routes-seo] All routes pre-rendered successfully!');
  } finally {
    await vite.close();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[generate-routes-seo] Fatal error:', err);
  process.exit(1);
});
