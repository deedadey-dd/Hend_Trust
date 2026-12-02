import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell, preloadRouteChunk } from './App';
import { SEOProvider, type SEOData } from './components/SEOHead';

export async function renderRoute(url: string): Promise<{ html: string; seo: SEOData | null }> {
  await preloadRouteChunk(url);

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  let capturedSeo: SEOData | null = null;
  const collector = {
    data: null as SEOData | null,
    setSEO: (data: SEOData) => {
      capturedSeo = data;
    },
  };

  const html = renderToString(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <SEOProvider collector={collector}>
          <StaticRouter location={url}>
            <AppShell />
          </StaticRouter>
        </SEOProvider>
      </QueryClientProvider>
    </StrictMode>
  );

  return { html, seo: capturedSeo };
}
