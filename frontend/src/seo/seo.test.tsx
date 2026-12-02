import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PUBLIC_INDEXABLE_ROUTES, BASE_URL } from './routeRegistry';
import { AppShell, preloadRouteChunk } from '../App';
import { SEOProvider, type SEOData } from '../components/SEOHead';

const DIST_DIR = path.resolve(__dirname, '../../dist');

describe('Technical SEO & Pre-rendering Regression Suite', () => {
  it('renders every public indexable route via SSR without errors and captures unique metadata', async () => {
    const seenTitles = new Set<string>();
    const seenDescriptions = new Set<string>();

    for (const route of PUBLIC_INDEXABLE_ROUTES) {
      await preloadRouteChunk(route.path);
      let captured: SEOData | null = null;
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

      const html = renderToString(
        <QueryClientProvider client={queryClient}>
          <SEOProvider
            collector={{
              data: null,
              setSEO: (d) => {
                captured = d;
              },
            }}
          >
            <StaticRouter location={route.path}>
              <AppShell />
            </StaticRouter>
          </SEOProvider>
        </QueryClientProvider>
      );

      expect(html).toContain('<h1');
      expect(html).not.toContain('seo-crawler-content');
      expect(html).not.toContain('app-pre-spinner');
      expect(captured).not.toBeNull();
      expect(captured!.noIndex).not.toBe(true);
      expect(seenTitles.has(captured!.title)).toBe(false);
      expect(seenDescriptions.has(captured!.description)).toBe(false);

      seenTitles.add(captured!.title);
      seenDescriptions.add(captured!.description);
    }
  });

  it('renders NotFoundView with noIndex on unknown routes', () => {
    let captured: SEOData | null = null;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const html = renderToString(
      <QueryClientProvider client={queryClient}>
        <SEOProvider
          collector={{
            data: null,
            setSEO: (d) => {
              captured = d;
            },
          }}
        >
          <StaticRouter location="/this-route-does-not-exist-123">
            <AppShell />
          </StaticRouter>
        </SEOProvider>
      </QueryClientProvider>
    );

    expect(html).toContain('Page Not Found');
    expect(captured?.noIndex).toBe(true);
  });

  it('validates built dist/*.html files when dist exists', () => {
    if (!fs.existsSync(DIST_DIR)) return;

    const titles = new Set<string>();

    for (const route of PUBLIC_INDEXABLE_ROUTES) {
      const filePath = path.join(DIST_DIR, route.outputPath);
      expect(fs.existsSync(filePath)).toBe(true);
      const content = fs.readFileSync(filePath, 'utf8');

      // No hidden crawler blocks or spinner-only root
      expect(content).not.toContain('seo-crawler-content');
      expect(content).not.toContain('app-pre-loader');
      expect(content).toContain(`data-ssr-route="${route.path}"`);
      expect(content).toContain('<h1');

      // GSC verification preserved
      expect(content).toContain('uYsrSnVRn5g_hb-xUwsupf1x7A38oKqBQm1XixO11kE');

      // Exactly one canonical URL matching route
      const canonicalMatches = content.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/gi) || [];
      expect(canonicalMatches.length).toBe(1);
      expect(canonicalMatches[0]).toContain(`${BASE_URL}${route.path}`);

      const titleMatch = content.match(/<title>([^<]+)<\/title>/i);
      expect(titleMatch).not.toBeNull();
      expect(titles.has(titleMatch![1])).toBe(false);
      titles.add(titleMatch![1]);
    }

    // 404.html & app.html must be noindex and have no canonical
    for (const specialFile of ['404.html', 'app.html']) {
      const filePath = path.join(DIST_DIR, specialFile);
      expect(fs.existsSync(filePath)).toBe(true);
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).toContain('noindex, nofollow');
      expect(content).not.toMatch(/<link\s+rel=["']canonical["']/i);
    }
  });
});
