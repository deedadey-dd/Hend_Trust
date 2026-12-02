import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import App, { preloadRouteChunk } from './App.tsx';
import { useThemeStore } from './store/themeStore';

useThemeStore.getState().initTheme();

const queryClient = new QueryClient();
const rootEl = document.getElementById('root')!;

const appTree = (
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>
);

async function mount() {
  const ssrRoute = rootEl.getAttribute('data-ssr-route');
  const normalizedPath = window.location.pathname === '/' ? '/' : window.location.pathname.replace(/\/+$/, '');

  if (ssrRoute && ssrRoute === normalizedPath && rootEl.firstElementChild) {
    await preloadRouteChunk(ssrRoute);
    hydrateRoot(rootEl, appTree);
  } else {
    createRoot(rootEl).render(appTree);
  }
}

mount();
