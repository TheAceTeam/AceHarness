import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { createContext, useContext, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import css from './theme.css';
import shellLayoutCss from './shell-layout-theme.css';
import crystalDeer from '../public/favicon.ico';
import { HeroDeer } from './hero-deer.js';

type Palette = 'aceharness' | 'dsh';
type TokenOverrides = Record<string, { light: string; dark: string }>;
type ThemeSnapshot = { preference: string };
type ThemeRuntime = {
  getTheme(): ThemeSnapshot;
  register(theme: { id: string; colorScheme: 'dark'; tokens: Record<string, string> }): () => void;
  overrideTokens(source: string, tokens: TokenOverrides): () => void;
  setTheme(id: string): void;
};
type ThemeScope = {
  theme: ThemeRuntime;
  effect(setup: () => () => void): unknown;
  on(event: 'theme/change', listener: (snapshot: ThemeSnapshot) => void): () => void;
};
type ThemeContext = {
  inject(services: string[], setup: (scope: ThemeScope) => void): unknown;
  slots: {
    inject(name: string, setup: () => unknown): () => void;
    register<Props>(options: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
};

const themeId = 'aceharness';
const layerId = 'dsh-plugin-aceflow/palette';
const preferenceKey = 'dsh-plugin-aceflow:palette';
const HeroBackdrop = createContext(false);

const heroParticles = [
  [8, 59, 0.5], [15, 29, 4], [21, 68, 1.7], [31, 23, 2.4], [39, 69, 0.2],
  [62, 26, 4.7], [71, 65, 3.2], [79, 32, 1.3], [86, 72, 3.7], [92, 46, 2.1],
];

function AceHarnessHeroBrand({ size }: { size: number }) {
  const showBackdrop = useContext(HeroBackdrop);
  return <span className="af-hero-brand">
    {showBackdrop && <HeroDeer />}
    <span className="af-hero-halo" aria-hidden="true">
      {heroParticles.map(([x, y, delay]) => <i key={x} className="af-hero-particle" style={{
        '--af-particle-x': `${x}%`, '--af-particle-y': `${y}%`, '--af-particle-delay': `-${delay}s`,
      } as CSSProperties} />)}
    </span>
    <img src={crystalDeer} width={size} height={size} alt=""
      />
    <span className="af-hero-name">ACE工作助手</span>
  </span>;
}

const colors = {
  background: '#101219',
  sidebar: '#141720',
  panel: '#181c27',
  surface: '#1e2330',
  raised: '#252c3a',
  active: '#303041',
  text: '#eef0f7',
  secondary: '#aeb7cb',
  tertiary: '#929eb6',
  accent: '#aa9cf5',
  hoverAccent: '#c3b8ff',
  onAccent: '#17132d',
  line: '#272c3a',
  strongLine: '#3a4255',
  error: '#f7a0b1',
  success: '#71d8b5',
  warning: '#f7c574',
};

const palette = {
  '--dsw-alias-bg-base': colors.background,
  '--dsw-alias-bg-layer-1': colors.panel,
  '--dsw-alias-bg-layer-2': colors.surface,
  '--dsw-alias-bg-layer-3': colors.raised,
  '--dsw-alias-bg-overlay': colors.surface,
  '--dsw-alias-bg-module-platform': colors.raised,
  '--dsw-alias-bg-document-preview': colors.background,
  '--dsw-alias-bg-document-selection': '#3b3268',
  '--dsw-alias-border-l1': colors.line,
  '--dsw-alias-border-l2': colors.strongLine,
  '--dsw-alias-border-l2-darkmode-thin': colors.line,
  '--dsw-alias-border-l3': '#46506a',
  '--dsw-alias-border-l4': '#586381',
  '--dsw-alias-border-selected': colors.accent,
  '--dsw-alias-brand-primary': colors.accent,
  '--dsw-alias-brand-primary-new-colorprimary-new-color': colors.accent,
  '--dsw-alias-brand-text': colors.text,
  '--dsw-alias-button-primary-fill': colors.accent,
  '--dsw-alias-button-primary-hover': colors.hoverAccent,
  '--dsw-alias-button-info-fill': colors.accent,
  '--dsw-alias-button-info-hover': colors.hoverAccent,
  '--dsw-alias-button-floating-fill': colors.raised,
  '--dsw-alias-button-floating-hover': colors.active,
  '--dsw-alias-button-ghost-active-fill': colors.active,
  '--dsw-alias-card-fill': colors.panel,
  '--dsw-alias-card-fill-hover': colors.surface,
  '--dsw-alias-hovercard-bg': colors.raised,
  '--dsw-alias-interactive-bg-active': '#292739',
  '--dsw-alias-interactive-bg-hover': '#262839',
  '--dsw-alias-interactive-bg-hover-accent': colors.active,
  '--dsw-alias-interactive-bg-hover-solid': colors.raised,
  '--dsw-alias-label-primary': colors.text,
  '--dsw-alias-label-secondary': colors.secondary,
  '--dsw-alias-label-tertiary': colors.tertiary,
  '--dsw-alias-label-caption': colors.tertiary,
  '--dsw-alias-label-document-preview': colors.secondary,
  '--dsw-alias-label-primary-foreground': colors.onAccent,
  '--dsw-alias-link': colors.hoverAccent,
  '--dsw-alias-markdown-code-block': colors.panel,
  '--dsw-alias-markdown-code-block-banner': colors.surface,
  '--dsw-alias-markdown-inline-code': colors.raised,
  '--dsw-alias-menu-group-header-fill': colors.panel,
  '--dsw-alias-state-business-primary': colors.accent,
  '--dsw-alias-state-done-primary': colors.accent,
  '--dsw-alias-state-idle-primary': colors.tertiary,
  '--dsw-alias-state-error-primary': colors.error,
  '--dsw-alias-state-error-secondary': colors.error,
  '--dsw-alias-state-success-primary': colors.success,
  '--dsw-alias-state-success-secondary': colors.success,
  '--dsw-alias-state-warn-label': colors.warning,
  '--dsw-alias-state-warn-primary': colors.warning,
  '--dsw-alias-state-warn-secondary': colors.warning,
  '--dsw-alias-toast-action': colors.hoverAccent,
  '--dsw-alias-toast-bg': colors.raised,
  '--dsw-alias-tooltip-bg': colors.raised,
  '--dsw-focus-ring-color': colors.accent,
  '--dsw-menu-surface-fill': '#1e2330f5',
  '--dsw-specific-bubble': '#242439',
  '--dsw-specific-bubble-highlight': '#342e51',
  '--dsw-specific-input-major': colors.surface,
  '--dsw-specific-menu': '#1e2330fa',
  '--dsw-specific-selector': colors.raised,
  '--dsw-specific-sidebar-fill': colors.sidebar,
  '--dsw-specific-sidebar-nav-item-active': colors.active,
  '--dsw-specific-sidebar-nav-item-active-accent': colors.active,
  '--dsw-specific-sidebar-right-flash': colors.accent,
  '--dsw-specific-sidebar-wash-top': '#8e79f216',
  '--dsw-specific-sidebar-wash-bottom': '#7697e610',
};

function readPalette(): Palette {
  try { return localStorage.getItem(preferenceKey) === 'dsh' ? 'dsh' : themeId; }
  catch { return themeId; }
}

export function registerAceHarnessTheme(ctx: ThemeContext) {
  ctx.inject(['theme'], (scope) => {
    const { theme } = scope;
    let selection = readPalette();
    let previous = theme.getTheme().preference;
    let clearLayer: (() => void) | undefined;
    let clearHero: (() => void) | undefined;
    let live = true;
    const listeners = new Set<() => void>();
    const subscribe = (notify: () => void) => {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    };
    const readSelection = () => selection;

    function AceHarnessHeroFrame({ hero, children }: { hero: boolean; children: ReactNode }) {
      const value = useSyncExternalStore(subscribe, readSelection);
      return <HeroBackdrop.Provider value={hero && value === themeId}>{children}</HeroBackdrop.Provider>;
    }

    scope.effect(() => {
      const unregisterTheme = theme.register({ id: themeId, colorScheme: 'dark', tokens: {} });
      const style = document.createElement('style');
      style.textContent = `${css}\n${shellLayoutCss}`;
      document.head.append(style);

      function applyPalette() {
        if (selection === themeId) {
          const current = theme.getTheme().preference;
          if (current !== themeId) {
            previous = current;
            theme.setTheme(themeId);
          }
          clearLayer ??= theme.overrideTokens(layerId, Object.fromEntries(
            Object.entries(palette).map(([name, value]) => [name, { light: value, dark: value }]),
          ));
          document.body.dataset.aceflowPalette = themeId;
          clearHero ??= ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
            name: 'conversation.hero.brand.mark',
          }, AceHarnessHeroBrand));
          return;
        }
        clearLayer?.();
        clearLayer = undefined;
        clearHero?.();
        clearHero = undefined;
        delete document.body.dataset.aceflowPalette;
        if (theme.getTheme().preference === themeId) theme.setTheme(previous);
      }

      function select(next: Palette) {
        if (next === selection) return;
        selection = next;
        try { localStorage.setItem(preferenceKey, next); } catch { /* Keep the session choice. */ }
        applyPalette();
        listeners.forEach((notify) => notify());
      }

      function PaletteSetting() {
        const value = useSyncExternalStore(subscribe, readSelection);
        return <div className="af-theme-setting">
          <span>配色主题</span>
          <div className="af-theme-options" role="group" aria-label="配色主题">
            <Button type="button" variant={value === themeId ? 'primary' : 'outline'} aria-pressed={value === themeId}
              onClick={() => select(themeId)}>ACEHarness 深色</Button>
            <Button type="button" variant={value === 'dsh' ? 'primary' : 'outline'} aria-pressed={value === 'dsh'}
              onClick={() => select('dsh')}>DSH</Button>
          </div>
        </div>;
      }

      applyPalette();
      const unsubscribe = scope.on('theme/change', ({ preference }) => {
        if (preference === themeId) return;
        previous = preference;
        if (selection === themeId) queueMicrotask(() => {
          if (live && selection === themeId) applyPalette();
        });
      });
      const removeSetting = ctx.slots.inject('settings.general.item', () => ctx.slots.register({
        name: 'settings.general.item', id: 'aceflow-color-palette', order: 10.5,
      }, PaletteSetting));
      const removeFrame = ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
        name: 'conversation.hero.frame', id: 'aceflow-running-deer',
      }, AceHarnessHeroFrame));
      return () => {
        live = false;
        unsubscribe();
        removeSetting();
        removeFrame();
        selection = 'dsh';
        applyPalette();
        unregisterTheme();
        style.remove();
      };
    });
  });
}
