import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Megaphone, X } from 'lucide-react';
import { apiClient } from '../api/client';

const STORAGE_KEY_PREFIX = 'dismiss_site_banner_v1:';

export interface SiteBannerConfig {
  enabled: boolean;
  badge?: string;
  message: string;
  color: string;
}

export const BANNER_COLOR_PRESETS: Record<
  string,
  { label: string; swatch: string; containerClass: string; iconClass: string; closeClass: string }
> = {
  amber: {
    label: 'Amber',
    swatch: '#f59e0b',
    containerClass: 'bg-amber-500/15 dark:bg-amber-500/10 border-b border-amber-500/30 text-amber-950 dark:text-amber-200',
    iconClass: 'text-amber-600 dark:text-amber-400',
    closeClass: 'hover:bg-amber-500/20 text-amber-800 dark:text-amber-300',
  },
  blue: {
    label: 'Blue',
    swatch: '#2563eb',
    containerClass: 'bg-blue-600 border-b border-blue-700 text-white',
    iconClass: 'text-blue-100',
    closeClass: 'hover:bg-white/15 text-blue-100',
  },
  emerald: {
    label: 'Emerald',
    swatch: '#059669',
    containerClass: 'bg-emerald-600 border-b border-emerald-700 text-white',
    iconClass: 'text-emerald-100',
    closeClass: 'hover:bg-white/15 text-emerald-100',
  },
  rose: {
    label: 'Rose',
    swatch: '#e11d48',
    containerClass: 'bg-rose-600 border-b border-rose-700 text-white',
    iconClass: 'text-rose-100',
    closeClass: 'hover:bg-white/15 text-rose-100',
  },
  indigo: {
    label: 'Indigo',
    swatch: '#4f46e5',
    containerClass: 'bg-indigo-600 border-b border-indigo-700 text-white',
    iconClass: 'text-indigo-100',
    closeClass: 'hover:bg-white/15 text-indigo-100',
  },
  slate: {
    label: 'Slate',
    swatch: '#0f172a',
    containerClass: 'bg-slate-900 border-b border-slate-800 text-slate-100',
    iconClass: 'text-blue-400',
    closeClass: 'hover:bg-white/10 text-slate-300',
  },
};

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

export function SiteBannerPreview({
  config,
  onDismiss,
}: {
  config: SiteBannerConfig;
  onDismiss?: () => void;
}) {
  if (!config.enabled || !config.message.trim()) return null;

  const colorKey = (config.color || 'amber').trim().toLowerCase();
  const preset = BANNER_COLOR_PRESETS[colorKey];
  const isHex = !preset && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colorKey);
  const lightText = isHex ? !isLightHex(colorKey) : false;

  const containerStyle = isHex
    ? {
        backgroundColor: colorKey,
        color: lightText ? '#ffffff' : '#0f172a',
        borderBottom: lightText ? '1px solid rgba(255,255,255,0.18)' : '1px solid rgba(15,23,42,0.15)',
      }
    : undefined;

  return (
    <div
      role="status"
      style={containerStyle}
      className={`px-4 py-2 text-xs sm:text-sm ${preset ? preset.containerClass : ''}`}
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Megaphone
            className={`h-4 w-4 shrink-0 ${preset ? preset.iconClass : ''}`}
          />
          <p className="font-medium truncate sm:whitespace-normal">
            {config.badge?.trim() && (
              <span className="font-extrabold mr-1.5">{config.badge.trim()}:</span>
            )}
            <span>{config.message}</span>
          </p>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss site announcement"
            className={`p-1 rounded-lg transition shrink-0 cursor-pointer ${
              preset ? preset.closeClass : 'hover:bg-black/10'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

export default function TestingBanner() {
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['public-platform-settings'],
    queryFn: async () => {
      const res = await apiClient.get('/escrow/public-settings');
      return res.data;
    },
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: 1,
  });

  const enabled = data?.site_banner_enabled ?? false;
  const badge = data?.site_banner_badge ?? '';
  const message = data?.site_banner_message ?? '';
  const color = data?.site_banner_color ?? 'amber';
  const signature = `${badge}|${message}|${color}`;

  useEffect(() => {
    if (typeof window !== 'undefined' && signature) {
      if (sessionStorage.getItem(`${STORAGE_KEY_PREFIX}${signature}`) === 'true') {
        setDismissedKey(signature);
      } else {
        setDismissedKey(null);
      }
    }
  }, [signature]);

  if (!enabled || !message.trim() || dismissedKey === signature) return null;

  const handleDismiss = () => {
    setDismissedKey(signature);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(`${STORAGE_KEY_PREFIX}${signature}`, 'true');
    }
  };

  return (
    <SiteBannerPreview
      config={{ enabled, badge, message, color }}
      onDismiss={handleDismiss}
    />
  );
}
