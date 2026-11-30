// Light (default) / dark / high-contrast switch. The choice is an attribute on <html> (no inline style), and the charts
// follow through `color-scheme`, which Axylo's `light-dark()` defaults read. Real forced colors come from the OS
// (or the gate's emulation) and need no switch: the stylesheet's `@media (forced-colors: active)` rules apply.
import { el } from './kit.ts';

export type Theme = 'light' | 'dark' | 'contrast';
const THEMES: readonly { readonly id: Theme; readonly label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'contrast', label: 'Contrast' },
];
const KEY = 'axylo-gallery-theme';

const stored = (): Theme => {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark' || t === 'contrast') return t;
  } catch { /* storage may be blocked; fall back to the system preference */ }
  // Light is the designed default; dark is one click away and remembered.
  return 'light';
};

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* not persisted */ }
}

export function mountThemeSwitch(group: HTMLElement): void {
  let current = stored();
  applyTheme(current);
  const buttons = THEMES.map(t => {
    const b = el('button', 'g-seg-btn', t.label);
    b.type = 'button';
    b.dataset.theme = t.id;
    b.addEventListener('click', () => { current = t.id; applyTheme(current); sync(); });
    return b;
  });
  const sync = () => { for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.theme === current)); };
  sync();
  group.classList.add('g-seg');
  group.append(...buttons);
}
