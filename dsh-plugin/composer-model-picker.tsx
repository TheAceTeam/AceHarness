import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Button, IconChevronDownOutlineRegular, IconDataOutlineRegular, IconWarningOutlineRegular,
  StateDot, Tag, Toast } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot } from 'lucide-react';
import { AiModelSelectorField, type AiModelSelectorGroup } from '../src/components/AiModelSelectorField.js';
import { EffortSlider } from '../src/components/ui/effort-slider.js';
import anthropicLogo from './icons/anthropic.svg';
import claudeLogo from './icons/claude.svg';
import codexLogo from './icons/codex.svg';
import openaiLogo from './icons/openai.svg';
import { Popover, PopoverContent, PopoverTrigger } from './shadcn.js';
import css from './composer-model-picker.css';
import { errorMessage } from './types.js';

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
  const subscribe = useCallback((listener: () => void) => directory.store.subscribe(listener), [directory]);
  const read = useCallback(() => directory.store.getSnapshot(), [directory]);
  const state = useSyncExternalStore(subscribe, read);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Selection>();
  const [selectionFocus, setSelectionFocus] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string }>();
  const [loadError, setLoadError] = useState('');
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
    : selectedModel.reasoning === undefined ? state.retainedEffort
      : currentEffort === undefined ? t('effort.providerDefault')
        : selectedModel.reasoning.efforts.find(({ id }) => id === currentEffort)?.name ?? currentEffort;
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
  const selectedEffort = selected?.reasoningEffort === '' ? undefined
    : selected?.reasoningEffort ?? reasoning?.defaultEffort;
  const modelGroups: AiModelSelectorGroup[] = groups.map((provider) => ({
    label: providerName(provider),
    icon: <ProviderIcon providerId={provider.id} className="h-4 w-4" />,
    items: provider.models.map((candidate) => ({
      value: `${provider.id}::${candidate.id}`,
      label: candidate.name,
      description: candidate.description ?? candidate.id,
      keywords: [provider.id, provider.name],
      icon: <ProviderIcon providerId={provider.id} className="h-4 w-4" />,
    })),
  }));
  const busy = state.pending !== null;
  const disabled = locked || busy;
  const configuredEffort = state.current?.reasoningEffort ?? model?.reasoning?.defaultEffort;
  const canApply = group && model && (state.current?.provider !== group.id || state.current.model !== model.id
    || configuredEffort !== selectedEffort);

  function reload() {
    setLoadError('');
    void directory.load().catch((failure: unknown) => setLoadError(errorMessage(failure)));
  }

  function changeOpen(next: boolean) {
    if (next && locked) return;
    if (next) {
      setDraft(undefined);
      setSelectionFocus(false);
      reload();
    }
    setOpen(next);
  }

  useEffect(() => {
    if (locked) setOpen(false);
  }, [locked]);

  async function applySelection() {
    if (!group || !model || disabled || !canApply || pending.current) return;
    pending.current = true;
    setSelectionFocus(true);
    try {
      const effort = selectedEffort;
      const result = await directory.select({ provider: group.id, model: model.id,
        ...(reasoning?.efforts.some(({ id }) => id === effort) ? { reasoningEffort: effort } : {}),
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
              const field = firstField.current?.querySelector('button:not([disabled])');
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
        style={{ width: 'min(680px, calc(100vw - 24px))' }}
        aria-label={t('menu.aria')} aria-busy={state.status === 'loading' || busy}
        onOpenAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
        {(state.error && !toast && !busy || loadError) && <div className="af-composer-model-error" role="alert">
          <span>{t('error.action', { message: loadError || state.error || '' })}</span>
          <Button type="button" size="sm" variant="toolbar" onClick={reload}>{t('action.reload')}</Button>
        </div>}
        {state.failures.map((failure) => <p key={failure.id} className="af-composer-model-warning">
          {t('warning.groupLoad', { name: failure.name, message: failure.message })}
        </p>)}
        {state.status === 'loading' && !groups.length && <p className="af-composer-model-status" role="status">{t('status.loading')}</p>}
        <AiModelSelectorField
          value={group && model ? `${group.id}::${model.id}` : ''}
          onValueChange={(route) => {
            const separator = route.indexOf('::');
            if (separator < 0) return;
            const providerId = route.slice(0, separator);
            const modelId = route.slice(separator + 2);
            const selectedProvider = groups.find(({ id }) => id === providerId);
            const selectedModel = selectedProvider?.models.find(({ id }) => id === modelId);
            if (!selectedProvider || !selectedModel) return;
            setDraft({ provider: selectedProvider.id, model: selectedModel.id,
              reasoningEffort: selectedModel.reasoning?.defaultEffort ?? '' });
          }}
          groups={modelGroups}
          placeholder={t('trigger.fallback')}
          searchPlaceholder="搜索模型或引擎…"
          emptyLabel={t('search.empty')}
          disabled={disabled || !groups.length}
          forceSidebar
          renderTrigger={() => null}
          renderPopover={({ children }) => <div>{children}</div>}
        />
        {reasoning?.efforts.length && group && model ? <div>
          <EffortSlider
            value={selectedEffort ?? reasoning.defaultEffort ?? reasoning.efforts[0].id}
            efforts={reasoning.efforts.map(({ id }) => id)}
            onValueChange={(effort) => setDraft({ provider: group.id, model: model.id, reasoningEffort: effort })}
            className="w-full"
          />
          <Button type="button" size="sm" variant="toolbar" onClick={() => setDraft({
            provider: group.id, model: model.id, reasoningEffort: '',
          })}>默认</Button>
        </div> : null}
        <div className="af-composer-model-buttons">
          <Button type="button" size="sm" variant="toolbar" onClick={() => setOpen(false)}>取消</Button>
          <Button type="button" size="sm" variant="primary" disabled={disabled || !canApply} onClick={() => void applySelection()}>应用</Button>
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
