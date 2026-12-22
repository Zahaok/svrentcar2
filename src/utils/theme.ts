import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'svdrivers-theme';

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* ignore */ }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
}

// Простой провайдер темы без контекста: состояние храним в модуле + подписки
let currentTheme: Theme = typeof document !== 'undefined' ? getInitialTheme() : 'light';
if (typeof document !== 'undefined') applyTheme(currentTheme);

const listeners = new Set<(t: Theme) => void>();

export function setTheme(theme: Theme) {
  currentTheme = theme;
  applyTheme(theme);
  try { localStorage.setItem(STORAGE_KEY, theme); } catch { /* ignore */ }
  listeners.forEach((l) => l(theme));
}

export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setLocal] = useState<Theme>(currentTheme);
  useEffect(() => {
    const l = (t: Theme) => setLocal(t);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return { theme, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') };
}
