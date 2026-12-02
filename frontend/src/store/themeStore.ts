import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark' | 'system';

interface ThemeState {
  theme: ThemeMode;
  effectiveTheme: 'light' | 'dark';
  setTheme: (theme: ThemeMode) => void;
  initTheme: () => void;
}

const getSystemTheme = (): 'light' | 'dark' => {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
};

const applyThemeToDOM = (effectiveTheme: 'light' | 'dark') => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (effectiveTheme === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
  } else {
    root.classList.add('light');
    root.classList.remove('dark');
  }
};

const getStoredTheme = (): ThemeMode => {
  if (typeof window === 'undefined') return 'system';
  return (localStorage.getItem('hendaxis_theme_mode') as ThemeMode) || 'system';
};

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: getStoredTheme(),
  effectiveTheme: 'dark',

  setTheme: (mode: ThemeMode) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('hendaxis_theme_mode', mode);
    }
    const effective = mode === 'system' ? getSystemTheme() : mode;
    applyThemeToDOM(effective);
    set({ theme: mode, effectiveTheme: effective });
  },

  initTheme: () => {
    const saved = getStoredTheme();
    const effective = saved === 'system' ? getSystemTheme() : saved;
    applyThemeToDOM(effective);
    set({ theme: saved, effectiveTheme: effective });

    // System theme listener
    if (typeof window !== 'undefined' && window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
        if (get().theme === 'system') {
          const newEffective = e.matches ? 'dark' : 'light';
          applyThemeToDOM(newEffective);
          set({ effectiveTheme: newEffective });
        }
      });
    }
  }
}));
