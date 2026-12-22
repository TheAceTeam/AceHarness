import { localized, translate } from '../locale.js';
import { createContext, useContext, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import css from './theme.css';
import shellLayoutCss from './shell-layout-theme.css';
import crystalDeer from '../../../../public/favicon.ico';
import { HeroDeer } from './hero-deer.js';
import { DeerRunner } from './deer-runner.js';

type TokenOverrides = Record<string, { light: string; dark: string }>;
type ThemeScope = {
  theme: { overrideTokens(source: string, tokens: TokenOverrides): () => void };
  effect(setup: () => () => void): unknown;
};
type ThemeContext = {
  inject(services: string[], setup: (scope: ThemeScope) => void): unknown;
  slots: {
    inject(name: string, setup: () => unknown): () => void;
    register<Props>(options: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
};

const layerId = 'dsh-aceharness/palette';
const HeroBackdrop = createContext(false);

function AceHarnessHeroFrame({ hero, children }: { hero: boolean; children: ReactNode }) {
  return <HeroBackdrop.Provider value={hero}>{children}</HeroBackdrop.Provider>;
}

const heroParticles = [
  [8, 59, 0.5], [15, 29, 4], [21, 68, 1.7], [31, 23, 2.4], [39, 69, 0.2],
  [62, 26, 4.7], [71, 65, 3.2], [79, 32, 1.3], [86, 72, 3.7], [92, 46, 2.1],
];

function AceHarnessHeroBrand({ size }: { size: number }) {
  const showBackdrop = useContext(HeroBackdrop);
  const [playing, setPlaying] = useState(false);
  const deerButton = useRef<HTMLButtonElement>(null);
  return <span className="af-hero-brand">
    {showBackdrop && <>
      <button type="button" ref={deerButton} className="af-hero-deer-trigger" aria-label={translate('deer.open')}
        aria-haspopup="dialog" aria-expanded={playing} onClick={() => setPlaying(true)}>
        <HeroDeer paused={playing} />
      </button>
      {playing && <DeerRunner close={() => {
        setPlaying(false);
        requestAnimationFrame(() => deerButton.current?.focus({ preventScroll: true }));
      }} />}
    </>}
    <span className="af-hero-halo" aria-hidden="true">
      {heroParticles.map(([x, y, delay]) => <i key={x} className="af-hero-particle" style={{
        '--af-particle-x': `${x}%`, '--af-particle-y': `${y}%`, '--af-particle-delay': `-${delay}s`,
      } as CSSProperties} />)}
    </span>
    <img src={crystalDeer} width={size} height={size} alt=""
      />
    <span className="af-hero-wordmark">
      <span className="af-hero-name">ACEHarness</span>
      <span className="af-hero-tagline">Your team of AI</span>
    </span>
  </span>;
}

const colors = {
  background: { light: '#f8f8fc', dark: '#101219' },
  sidebar: { light: '#f0f0f8', dark: '#141720' },
  panel: { light: '#fbfbfe', dark: '#181c27' },
  surface: { light: '#ffffff', dark: '#1e2330' },
  raised: { light: '#f3f3fa', dark: '#252c3a' },
  active: { light: '#e9e4fc', dark: '#303041' },
  text: { light: '#211d33', dark: '#eef0f7' },
  secondary: { light: '#514b67', dark: '#aeb7cb' },
  tertiary: { light: '#655d7e', dark: '#929eb6' },
  accent: { light: '#6547c5', dark: '#aa9cf5' },
  hoverAccent: { light: '#5435b2', dark: '#c3b8ff' },
  onAccent: { light: '#ffffff', dark: '#17132d' },
  line: { light: '#e3e0ee', dark: '#272c3a' },
  strongLine: { light: '#d1ccdf', dark: '#3a4255' },
  error: { light: '#b3264a', dark: '#f7a0b1' },
  success: { light: '#097455', dark: '#71d8b5' },
  warning: { light: '#865508', dark: '#f7c574' },
};

const palette: TokenOverrides = {
  '--dsw-alias-bg-base': colors.background,
  '--dsw-alias-bg-layer-1': colors.panel,
  '--dsw-alias-bg-layer-2': colors.surface,
  '--dsw-alias-bg-layer-3': colors.raised,
  '--dsw-alias-bg-overlay': colors.surface,
  '--dsw-alias-bg-module-platform': colors.raised,
  '--dsw-alias-bg-document-preview': colors.background,
  '--dsw-alias-bg-document-selection': { light: '#e5ddff', dark: '#3b3268' },
  '--dsw-alias-border-l1': colors.line,
  '--dsw-alias-border-l2': colors.strongLine,
  '--dsw-alias-border-l2-darkmode-thin': colors.line,
  '--dsw-alias-border-l3': { light: '#b7afca', dark: '#46506a' },
  '--dsw-alias-border-l4': { light: '#9b91b2', dark: '#586381' },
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
  '--dsw-alias-interactive-bg-active': { light: '#eae6f7', dark: '#292739' },
  '--dsw-alias-interactive-bg-hover': { light: '#efecf8', dark: '#262839' },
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
  '--dsw-alias-toast-label': colors.text,
  '--dsw-alias-tooltip-bg': colors.raised,
  '--dsw-alias-tooltip-label': colors.text,
  '--dsw-alias-tooltip-key-bg': colors.active,
  '--dsw-focus-ring-color': colors.accent,
  '--dsw-menu-surface-fill': { light: '#fffffff5', dark: '#1e2330f5' },
  '--dsw-specific-bubble': { light: '#eeebf9', dark: '#242439' },
  '--dsw-specific-bubble-highlight': { light: '#e5ddfc', dark: '#342e51' },
  '--dsw-specific-input-major': colors.surface,
  '--dsw-specific-menu': { light: '#fffffffa', dark: '#1e2330fa' },
  '--dsw-specific-selector': colors.raised,
  '--dsw-specific-sidebar-fill': colors.sidebar,
  '--dsw-specific-sidebar-nav-item-active': colors.active,
  '--dsw-specific-sidebar-nav-item-active-accent': colors.active,
  '--dsw-specific-sidebar-right-flash': colors.accent,
  '--dsw-specific-sidebar-wash-top': { light: '#8e79f214', dark: '#8e79f216' },
  '--dsw-specific-sidebar-wash-bottom': { light: '#7697e610', dark: '#7697e610' },
};

export function registerAceHarnessTheme(ctx: ThemeContext) {
  ctx.inject(['theme'], (scope) => {
    scope.effect(() => {
      const style = document.createElement('style');
      style.textContent = `${css}\n${shellLayoutCss}`;
      document.head.append(style);
      document.body.dataset.aceflowPalette = 'aceharness';

      const removePalette = scope.theme.overrideTokens(layerId, palette);
      const removeBrand = ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
        // Desktop also occupies this single slot at the default priority.
        name: 'conversation.hero.brand.mark', priority: -5,
      }, localized(AceHarnessHeroBrand)));
      const removeFrame = ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
        name: 'conversation.hero.frame', id: 'aceflow-running-deer',
      }, AceHarnessHeroFrame));

      return () => {
        removeFrame();
        removeBrand();
        removePalette();
        delete document.body.dataset.aceflowPalette;
        style.remove();
      };
    });
  });
}
