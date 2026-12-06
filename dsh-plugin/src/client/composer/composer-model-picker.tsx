import { effortName, translate, useCopy } from '../locale.js';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Button, IconChevronDownOutlineRegular, IconDataOutlineRegular, IconWarningOutlineRegular,
  StateDot, Tag, Toast } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot, RotateCcw } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AiModelSelectorField, type AiModelSelectorGroup } from '@/components/AiModelSelectorField.js';
import { LocalizedEffortSlider } from '@/components/ui/effort-slider.js';
import anthropicLogo from '../../../assets/icons/anthropic.svg';
import claudeLogo from '../../../assets/icons/claude.svg';
import codexLogo from '../../../assets/icons/codex.svg';
import openaiLogo from '../../../assets/icons/openai.svg';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/shadcn.js';
import css from './composer-model-picker.css';
import { errorMessage } from '../../shared/types.js';
import { providerLoginIssue, type LoginIssue } from '../../shared/provider-auth.js';

type Selection = { provider: string; model: string; reasoningEffort?: string };
type Effort = { id: string; name: string; description?: string };
type LocalizedText = string | Readonly<Record<string, string>>;
type Model = {
  id: string; name: string; description?: string;
  reasoning?: { efforts: readonly Effort[]; defaultEffort?: string };
  badge?: { text: LocalizedText; tone: 'neutral' | 'info' | 'success' | 'warning' };
};
type Group = { id: string; name: string; models: readonly Model[] };
type DirectorySnapshot = {
  current: Selection | null;
  retainedEffort?: string;
  groups: readonly Group[];
  failures: readonly { id: string; name: string; message: string }[];
  pending: Selection | null;
  status: 'idle' | 'loading' | 'ready' | 'selecting' | 'error';
  error: string | null;
};
type Directory = {
  store: { subscribe(listener: () => void): () => void; getSnapshot(): DirectorySnapshot };
  load(): Promise<DirectorySnapshot>;
  select(selection: Selection): Promise<{ ok: true } | { ok: false; error: { code: string; message: string } }>;
};
type PickerServices = {
  modelDirectories: { directoryFor(sessionId: string): Directory };
  locale: { resolveText(text: LocalizedText): string };
};

export type ComposerPickerContext = {
  effect(setup: () => () => void): unknown;
  inject(services: string[], setup: (scope: PickerServices) => unknown): unknown;
  sessions: { subagentAddress(sessionId: string): unknown };
  slots: {
    inject(name: string, register: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
};

type SeatProps = {
  locked: boolean;
  directory?: Directory;
  resolveText(text: LocalizedText): string;
  t(key: string, values?: Record<string, string>): string;
};

function sortRank(id: string) {
  return id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2;
}

function providerLogo(providerId: string) {
  const id = providerId.toLowerCase();
  if (id.includes('claude-code') || id.includes('anthropic-claude')) return claudeLogo;
  if (id.includes('anthropic') || id === 'claude') return anthropicLogo;
  if (id.includes('openai-codex') || id === 'codex') return codexLogo;
  if (id.includes('openai')) return openaiLogo;
  return undefined;
}

function ProviderIcon({ providerId, className = '' }: { providerId: string; className?: string }) {
  const logo = providerLogo(providerId);
  return logo ? <img src={logo} alt="" aria-hidden="true" className={className} />
    : <Bot aria-hidden="true" className={className} size={16} strokeWidth={1.7} />;
}

function ModelPicker({ directory, locked, resolveText, t }: SeatProps & { directory: Directory }) {
  const { locale } = useCopy();
  const subscribe = useCallback((listener: () => void) => directory.store.subscribe(listener), [directory]);
  const read = useCallback(() => directory.store.getSnapshot(), [directory]);
  const state = useSyncExternalStore(subscribe, read);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Selection>();
  const [selectionFocus, setSelectionFocus] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string }>();
  const [loadError, setLoadError] = useState('');
  const [loginStatus, setLoginStatus] = useState<{ provider: string; issue: LoginIssue }>();
  const reduceMotion = useReducedMotion();
  const toastSequence = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const groups = state.groups.toSorted((left, right) => sortRank(left.id) - sortRank(right.id));
  const providerName = (group: Group) => group.id === 'deepseek-account' ? t('provider.account') : group.name;
  const selectedGroup = groups.find(({ id }) => id === state.current?.provider);
  const selectedModel = selectedGroup?.models.find(({ id }) => id === state.current?.model);
  const currentEffort = state.current?.reasoningEffort ?? selectedModel?.reasoning?.defaultEffort;
  const effortLabel = selectedModel === undefined ? undefined
    : selectedModel.reasoning === undefined ? (state.retainedEffort && effortName(state.retainedEffort))
      : currentEffort === undefined ? translate('common.default')
        : effortName(currentEffort, selectedModel.reasoning.efforts.find(({ id }) => id === currentEffort)?.name);
  const loading = selectedModel === undefined && state.status === 'loading';
  const name = loading ? t('trigger.loading') : selectedModel?.name ?? t('trigger.fallback');
  const triggerLabel = effortLabel === undefined ? name : `${name} · ${effortLabel}`;
  const triggerAria = loading ? t('trigger.loading') : selectedModel === undefined ? t('trigger.selectAria')
    : effortLabel === undefined ? t('trigger.aria', { model: name }) : t('trigger.ariaEffort', { model: name, effort: effortLabel });
  const selected = draft ?? (selectedGroup && selectedModel ? {
    provider: selectedGroup.id, model: selectedModel.id, reasoningEffort: state.current?.reasoningEffort,
  } : undefined);
  const group = groups.find(({ id }) => id === selected?.provider);
  const model = group?.models.find(({ id }) => id === selected?.model);
  const reasoning = model?.reasoning;
  const selectedEffort = reasoning?.efforts.find(({ id }) => id === selected?.reasoningEffort)?.id;
  const defaultEffort = reasoning?.defaultEffort;
  const modelGroups: AiModelSelectorGroup[] = groups.map((provider) => ({
    id: provider.id,
    label: providerName(provider),
    icon: <ProviderIcon providerId={provider.id} className="h-4 w-4" />,
    items: provider.models.map((candidate) => ({
      value: JSON.stringify([provider.id, candidate.id]),
      label: candidate.name,
      description: candidate.description ?? candidate.id,
      keywords: [provider.id, provider.name],
      icon: <ProviderIcon providerId={provider.id} className="h-4 w-4" />,
    })),
  }));
  const busy = state.pending !== null;
  const disabled = locked || busy;
  const canApply = group && model && (state.current?.provider !== group.id || state.current.model !== model.id
    || state.current.reasoningEffort !== selectedEffort);
  const provider = draft?.provider ?? state.current?.provider;
  const loginIssue = loginStatus?.provider === provider ? loginStatus?.issue : undefined;

  function reload() {
    setLoadError('');
    void directory.load().catch((failure: unknown) => setLoadError(errorMessage(failure)));
  }

  function changeOpen(next: boolean) {
    if (next && locked) return;
    if (next) {
      setDraft(undefined);
      setLoginStatus(undefined);
      setSelectionFocus(false);
      reload();
    }
    setOpen(next);
  }

  useEffect(() => {
    if (locked) setOpen(false);
  }, [locked]);

  useEffect(() => {
    const expected = provider ? providerLoginIssue(provider) : undefined;
    if (!open || !provider || !expected) return;
    const selectedProvider = provider;
    const controller = new AbortController();
    const refresh = async () => {
      const response = await fetch('/aceflow/onboarding', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'providerStatus', input: { provider: selectedProvider } }), signal: controller.signal,
      });
      if (!response.ok) return;
      const { issue } = await response.json();
      if (!controller.signal.aborted) setLoginStatus(issue === expected ? { provider: selectedProvider, issue: expected } : undefined);
    };
    void refresh().catch(() => {});
    return () => controller.abort();
  }, [open, provider]);

  async function applySelection() {
    if (!group || !model || disabled || !canApply || pending.current) return;
    pending.current = true;
    setSelectionFocus(true);
    try {
      const result = await directory.select({ provider: group.id, model: model.id,
        ...(selectedEffort === undefined ? {} : { reasoningEffort: selectedEffort }),
      });
      if (!result.ok) {
        if (result.error.code === 'session/writer-held') {
          setToast({ id: ++toastSequence.current, text: t('error.sessionInUse') });
        } else {
          setToast({ id: ++toastSequence.current, text: t('error.action', { message: `${result.error.code}: ${result.error.message}` }) });
        }
        return;
      }
      setOpen(false);
      queueMicrotask(() => { trigger.current?.focus(); });
    } catch (failure) {
      setToast({ id: ++toastSequence.current, text: t('error.action', { message: errorMessage(failure) }) });
    } finally {
      pending.current = false;
    }
  }

  const triggerModel = selectedGroup && selectedModel ? (
    <span data-provider-id={selectedGroup.id} data-model-id={selectedModel.id}>
      {selectedModel.badge === undefined ? selectedModel.name : <span className="af-composer-model-badged">
        <Tag className="af-composer-model-badge" tone={selectedModel.badge.tone}>{resolveText(selectedModel.badge.text)}</Tag>{' '}
        <span className="af-composer-model-badged-text">{selectedModel.name}</span>
      </span>}
    </span>
  ) : name;

  return <div ref={root} className="af-composer-model-root">
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <button ref={trigger} type="button" className="af-composer-model-trigger"
          aria-label={triggerAria} aria-busy={busy} aria-haspopup="dialog" title={triggerLabel}
          data-selection-focus={selectionFocus ? '' : undefined} onBlur={() => setSelectionFocus(false)} disabled={locked}
          onKeyDown={(event) => {
            if (!open || event.nativeEvent.isComposing) return;
            if (event.key === 'Tab' && event.shiftKey) { event.preventDefault(); setOpen(false); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || (event.key === 'Tab' && !event.shiftKey)) {
              const field = firstField.current?.querySelector('input, button:not([disabled])');
              if (field instanceof HTMLElement) { event.preventDefault(); field.focus(); }
            }
          }}>
          <IconDataOutlineRegular className="af-composer-model-icon" size={16} />
          <span className="af-composer-model-label">{triggerModel}</span>
          {effortLabel !== undefined && <span className="af-composer-model-effort">{effortLabel}</span>}
          {busy ? <StateDot state="ongoing" /> : <IconChevronDownOutlineRegular className="af-composer-model-chevron" />}
        </button>
      </PopoverTrigger>
      <PopoverContent className="af-composer-model-popup" align="end" side="top" sideOffset={8}
        aria-label={t('menu.aria')} aria-busy={state.status === 'loading' || busy}
        onOpenAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
        {((state.error && !toast && !busy) || loadError || state.failures.length > 0) && (
          <div className="af-composer-model-notices">
            {(state.error && !toast && !busy || loadError) && <div className="af-composer-model-error" role="alert">
              <span>{t('error.action', { message: loadError || state.error || '' })}</span>
              <Button type="button" size="sm" variant="toolbar" onClick={reload}>{t('action.reload')}</Button>
            </div>}
            {state.failures.map((failure) => <p key={failure.id} className="af-composer-model-warning">
              {t('warning.groupLoad', { name: failure.name, message: failure.message })}
            </p>)}
          </div>
        )}
        {state.status === 'loading' && !groups.length && <p className="af-composer-model-status" role="status">{t('status.loading')}</p>}
        {loginIssue && <p className="af-composer-model-warning" role="status">{translate(`auth.${loginIssue}`)}</p>}
        <div ref={firstField} className="af-composer-model-directory"><AiModelSelectorField
          value={group && model ? JSON.stringify([group.id, model.id]) : ''}
          onValueChange={(route) => {
            const [provider, model] = JSON.parse(route) as [string, string];
            if (provider !== selected?.provider || model !== selected.model) setDraft({ provider, model });
          }}
          groups={modelGroups}
          placeholder={t('trigger.fallback')}
          searchPlaceholder={translate('model.search')}
          emptyLabel={t('search.empty')}
          disabled={disabled || !groups.length}
          forceSidebar
          sidebarLabel={translate('model.provider')}
          renderTrigger={() => null}
          renderPopover={({ children }) => children}
        /></div>
        <AnimatePresence initial={false}>
          {reasoning?.efforts.length && group && model ? (
            <motion.div className="af-composer-effort-reveal" key="reasoning"
              initial={{ height: 0 }}
              animate={{ height: 'auto' }}
              exit={{ height: 0 }}
              transition={{ height: { duration: reduceMotion ? 0 : 0.34, ease: [0.22, 1, 0.36, 1] } }}>
              <motion.div className="af-composer-effort-panel"
                initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.97, filter: 'blur(5px)' }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                exit={reduceMotion ? undefined : { opacity: 0, y: -8, scale: 0.97, filter: 'blur(4px)' }}
                transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
                <Button type="button" size="sm" variant="toolbar" className="af-composer-effort-default"
                  icon={<RotateCcw size={12} aria-hidden />}
                  aria-pressed={selectedEffort === undefined} title={translate('model.providerDefault')}
                  disabled={disabled}
                  onClick={() => setDraft({ provider: group.id, model: model.id })}>
                  {translate('common.default')}
                </Button>
                <LocalizedEffortSlider
                  locale={locale}
                  strings={{ effort: translate('model.reasoning'), faster: translate('model.faster'), smarter: translate('model.smarter'),
                    recommended: '', help: translate('model.reasoningHelp'), note: translate('model.reasoningNote') }}
                  value={selectedEffort ?? defaultEffort ?? reasoning.efforts[Math.floor((reasoning.efforts.length - 1) / 2)].id}
                  efforts={reasoning.efforts.map(({ id }) => id)}
                  labels={Object.fromEntries(reasoning.efforts.map(({ id, name }) => [id, effortName(id, name)]))}
                  onValueChange={(effort) => setDraft({ provider: group.id, model: model.id, reasoningEffort: effort })}
                  className="w-full"
                  disabled={disabled}
                  onValueCommit={selectedEffort === undefined ? (effort) => {
                    setDraft({ provider: group.id, model: model.id, reasoningEffort: effort });
                  } : undefined}
                />
              </motion.div>
            </motion.div>
          ) : null}
        </AnimatePresence>
        <div className="af-composer-model-buttons">
          <Button type="button" size="sm" variant="toolbar" onClick={() => setOpen(false)}>{translate('common.cancel')}</Button>
          <Button type="button" size="sm" variant="primary" disabled={disabled || !canApply} onClick={() => void applySelection()}>{translate('common.apply')}</Button>
        </div>
      </PopoverContent>
    </Popover>
    {toast && <Toast key={toast.id} text={toast.text} icon={<IconWarningOutlineRegular />}
      anchor={root.current?.closest<HTMLElement>('[data-composer-card]') ?? null} onDone={() => setToast(undefined)} />}
  </div>;
}

function ComposerModelSeat(props: SeatProps) {
  return props.directory ? <ModelPicker {...props} directory={props.directory} /> : null;
}

export function registerComposerModelPicker(ctx: ComposerPickerContext) {
  ctx.inject(['modelDirectories', 'locale'], (scope) => {
    ctx.effect(() => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
      return () => style.remove();
    });
    return ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
      name: 'conversation.input.model', priority: -5, locale: 'model',
      inject: (sessionId: string) => ({
        directory: ctx.sessions.subagentAddress(sessionId) === undefined ? scope.modelDirectories.directoryFor(sessionId) : undefined,
        resolveText: (text: LocalizedText) => scope.locale.resolveText(text),
      }),
    }, ComposerModelSeat));
  });
}
