import React, { createContext, useContext, useEffect } from 'react';

export interface SEOData {
  title: string;
  description: string;
  canonicalUrl?: string;
  ogImage?: string;
  type?: string;
  noIndex?: boolean;
  jsonLd?: Record<string, any> | Record<string, any>[];
}

interface SEOCollector {
  data: SEOData | null;
  setSEO: (data: SEOData) => void;
}

const SEOContext = createContext<SEOCollector | null>(null);

export const SEOProvider: React.FC<{ collector: SEOCollector; children: React.ReactNode }> = ({
  collector,
  children,
}) => <SEOContext.Provider value={collector}>{children}</SEOContext.Provider>;

const DEFAULT_ROBOTS = 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1';
const NOINDEX_ROBOTS = 'noindex, nofollow';

export function normalizeCanonicalUrl(url: string): string {
  try {
    const parsed = new URL(url, 'https://trust.hendaxis.com');
    const cleanPath = parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return url;
  }
}

export default function SEOHead({
  title,
  description,
  canonicalUrl,
  ogImage = 'https://trust.hendaxis.com/og_preview_banner.jpg',
  type = 'website',
  noIndex = false,
  jsonLd,
}: SEOData) {
  const collector = useContext(SEOContext);
  const fullTitle = title.includes('HendAxis') ? title : `${title} | HendAxis Trust`;

  // During SSR, synchronously capture metadata for HTML <head> generation
  if (collector) {
    collector.setSEO({
      title: fullTitle,
      description,
      canonicalUrl: canonicalUrl ? normalizeCanonicalUrl(canonicalUrl) : undefined,
      ogImage,
      type,
      noIndex,
      jsonLd,
    });
  }

  useEffect(() => {
    if (typeof document === 'undefined') return;

    document.title = fullTitle;

    const updateMeta = (selector: string, attrName: string, attrVal: string, content: string) => {
      let el = document.querySelector(`meta[${selector}="${attrVal}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attrName, attrVal);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    updateMeta('name', 'name', 'title', fullTitle);
    updateMeta('name', 'name', 'description', description);
    updateMeta('name', 'name', 'robots', noIndex ? NOINDEX_ROBOTS : DEFAULT_ROBOTS);
    updateMeta('name', 'name', 'twitter:title', fullTitle);
    updateMeta('name', 'name', 'twitter:description', description);
    updateMeta('name', 'name', 'twitter:image', ogImage);

    updateMeta('property', 'property', 'og:title', fullTitle);
    updateMeta('property', 'property', 'og:description', description);
    updateMeta('property', 'property', 'og:type', type);
    updateMeta('property', 'property', 'og:image', ogImage);
    updateMeta('property', 'property', 'og:image:width', '1200');
    updateMeta('property', 'property', 'og:image:height', '630');
    updateMeta('property', 'property', 'og:image:type', 'image/jpeg');

    const rawUrl = canonicalUrl || `${window.location.origin}${window.location.pathname}`;
    const currentUrl = normalizeCanonicalUrl(rawUrl);
    updateMeta('property', 'property', 'og:url', currentUrl);
    updateMeta('name', 'name', 'twitter:url', currentUrl);

    let canonicalEl = document.querySelector('link[rel="canonical"]');
    if (noIndex) {
      if (canonicalEl) {
        canonicalEl.remove();
      }
    } else {
      if (!canonicalEl) {
        canonicalEl = document.createElement('link');
        canonicalEl.setAttribute('rel', 'canonical');
        document.head.appendChild(canonicalEl);
      }
      canonicalEl.setAttribute('href', currentUrl);
    }

    const existingScript = document.getElementById('json-ld-schema');
    if (jsonLd) {
      let scriptEl = existingScript;
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = 'json-ld-schema';
        scriptEl.setAttribute('type', 'application/ld+json');
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = JSON.stringify(jsonLd);
    } else if (existingScript) {
      existingScript.remove();
    }
  }, [fullTitle, description, canonicalUrl, ogImage, type, noIndex, jsonLd]);

  return null;
}
