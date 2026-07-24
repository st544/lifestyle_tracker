import { colors } from '@app/theme';

/**
 * Publish the mobile app's `colors` (src/theme.ts) as CSS custom properties
 * so styles.css can reference `var(--color-*)` without duplicating the
 * palette — theme.ts stays the single source of truth for both apps.
 */
export function applyThemeVars(): void {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(colors)) {
    root.style.setProperty(`--color-${key}`, value);
  }
}
