'use client';

import { Button } from '@/components/ui/button';
import {
  ModelSelector,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorName,
  ModelSelectorTrigger,
} from '@/components/ai-elements/model-selector';
import { DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Command } from '@/components/ui/command';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/core/utils';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface AiModelSelectorOption {
  value: string;
  label: string;
  icon?: ReactNode;
  description?: string;
  keywords?: string[];
  disabled?: boolean;
}

export interface AiModelSelectorGroup {
  id?: string;
  label: string;
  icon?: ReactNode;
  items: AiModelSelectorOption[];
}

interface AiModelSelectorFieldProps {
  value: string;
  onValueChange: (value: string) => void;
  values?: string[];
  onValuesChange?: (values: string[]) => void;
  groups?: AiModelSelectorGroup[];
  options?: AiModelSelectorOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
  triggerLabel?: string;
  triggerIcon?: ReactNode;
  forceSidebar?: boolean;
  sidebarLabel?: string;
  optionsLabel?: string;
  formatSelected?: (labels: string[]) => string;
  renderTrigger?: (input: { label: string; icon: ReactNode; disabled: boolean }) => ReactNode;
  renderPopover?: (input: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    trigger: ReactNode;
    children: ReactNode;
  }) => ReactNode;
}

export function AiModelSelectorField({
  value,
  onValueChange,
  values,
  onValuesChange,
  groups,
  options,
  placeholder = 'Select option',
  searchPlaceholder = 'Search...',
  emptyLabel = 'No results.',
  disabled = false,
  className = '',
  triggerLabel,
  triggerIcon,
  forceSidebar = false,
  optionsLabel = 'Options',
  formatSelected,
  sidebarLabel = '引擎',
  renderTrigger,
  renderPopover,
}: AiModelSelectorFieldProps) {
  const [open, setOpen] = useState(false);
  const [activeGroupIndex, setActiveGroupIndex] = useState(0);
  const [hoveredGroupIndex, setHoveredGroupIndex] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const groupElMap = useRef(new Map<number, HTMLDivElement>());
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const requestedGroup = useRef<number | null>(null);
  const initializedList = useRef<HTMLDivElement | null>(null);

  const normalizedGroups = useMemo(() => {
    if (groups?.length) return groups;
    if (options?.length) return [{ label: optionsLabel, items: options }];
    return [];
  }, [groups, options, optionsLabel]);

  const selectedOption = useMemo(
    () => normalizedGroups.flatMap((group) => group.items).find((item) => item.value === value),
    [normalizedGroups, value],
  );
  const selectedValues = useMemo(() => new Set(values || []), [values]);
  const isMulti = Boolean(onValuesChange);
  const selectedOptions = useMemo(
    () => normalizedGroups.flatMap((group) => group.items).filter((item) => selectedValues.has(item.value)),
    [normalizedGroups, selectedValues],
  );

  const resolvedLabel = triggerLabel
    || (isMulti
      ? selectedOptions.length > 0
        ? formatSelected?.(selectedOptions.map(({ label }) => label)) ?? (selectedOptions.length <= 2
          ? selectedOptions.map((item) => item.label).join('、')
          : `已选择 ${selectedOptions.length} 项`)
        : placeholder
      : selectedOption?.label || placeholder);
  const resolvedIcon = triggerIcon ?? (isMulti ? selectedOptions[0]?.icon : selectedOption?.icon) ?? null;
  const showSidebar = forceSidebar ? normalizedGroups.length > 0 : normalizedGroups.length > 2;

  const scrollToGroup = useCallback((index: number, smooth = true) => {
    const list = listRef.current;
    const el = groupElMap.current.get(index);
    if (list && el) {
      requestedGroup.current = index;
      const top = list.scrollTop + el.getBoundingClientRect().top - list.getBoundingClientRect().top;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      list.scrollTo({ top, behavior: smooth && !reduceMotion ? 'smooth' : 'instant' });
      setActiveGroupIndex(index);
      setHoveredGroupIndex(null);
    }
  }, []);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) { setHoveredGroupIndex(null); setQuery(''); }
  }, []);

  const syncActiveGroupFromScroll = useCallback(() => {
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
    }
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const listEl = listRef.current;
      if (!listEl) return;
      if (requestedGroup.current !== null) return;
      const visible = [...groupElMap.current.entries()]
        .filter(([, el]) => el.getBoundingClientRect().height > 0);
      if (visible.length === 0) return;
      const listTop = listEl.getBoundingClientRect().top;
      const atEnd = listEl.scrollHeight > listEl.clientHeight
        && listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 2;
      let nextIndex = visible[0][0];
      for (const [index, el] of visible) {
        if (!atEnd && el.getBoundingClientRect().top > listTop + 10) break;
        nextIndex = index;
      }
      setActiveGroupIndex(nextIndex);
    });
  }, []);

  const enableScrollTracking = useCallback(() => {
    requestedGroup.current = null;
    syncActiveGroupFromScroll();
  }, [syncActiveGroupFromScroll]);

  const handleListWrapperRef = useCallback((node: HTMLDivElement | null) => {
    listRef.current?.removeEventListener('scroll', syncActiveGroupFromScroll);
    if (!node) {
      initializedList.current = null;
      requestedGroup.current = null;
    }
    listRef.current = node?.querySelector<HTMLDivElement>('[cmdk-list]') ?? null;
    listRef.current?.addEventListener('scroll', syncActiveGroupFromScroll, { passive: true });
  }, [syncActiveGroupFromScroll]);

  useEffect(() => {
    const list = listRef.current;
    if (!showSidebar || !list || initializedList.current === list) return;
    initializedList.current = list;
    const index = Math.max(0, normalizedGroups.findIndex(({ items }) => items.some((item) => item.value === value)));
    scrollToGroup(index, false);
  }, [normalizedGroups, scrollToGroup, showSidebar, value, open]);

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
  }, []);

  const triggerButton = renderTrigger ? renderTrigger({ label: resolvedLabel, icon: resolvedIcon, disabled }) : (
    <Button
      type="button"
      variant="outline"
      className={cn(
        'w-full justify-between gap-2 px-3 text-left font-normal',
        !selectedOption && !triggerLabel ? 'text-muted-foreground' : '',
        className,
      )}
      disabled={disabled}
    >
      <span className="flex min-w-0 items-center gap-2">
        {resolvedIcon ? <span className="shrink-0">{resolvedIcon}</span> : null}
        <span className="truncate">{resolvedLabel}</span>
      </span>
      <ChevronDownIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
    </Button>
  );

  const renderGroupItems = (group: AiModelSelectorGroup) =>
    group.items.map((item) => (
      <ModelSelectorItem
        key={`${group.label}-${item.value}`}
        value={[item.label, item.value, ...(item.keywords || [])].join(' ')}
        onSelect={() => {
          if (item.disabled) return;
          if (isMulti && onValuesChange) {
            const next = new Set(selectedValues);
            if (next.has(item.value)) next.delete(item.value);
            else next.add(item.value);
            onValuesChange(Array.from(next));
            return;
          }
          onValueChange(item.value);
          handleOpenChange(false);
        }}
        disabled={item.disabled}
        className="flex items-center gap-2"
      >
        {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ModelSelectorName>{item.label}</ModelSelectorName>
          {item.description ? (
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              {item.description}
            </span>
          ) : null}
        </div>
        {(isMulti ? selectedValues.has(item.value) : item.value === value) ? <CheckIcon className="h-4 w-4 shrink-0" /> : null}
      </ModelSelectorItem>
    ));

  const renderSearchList = () => (
    <Command className="**:data-[slot=command-input-wrapper]:h-auto">
      <ModelSelectorInput placeholder={searchPlaceholder} aria-label={searchPlaceholder} value={query} onValueChange={setQuery} />
      <ModelSelectorList>
        <ModelSelectorEmpty>{emptyLabel}</ModelSelectorEmpty>
        {normalizedGroups.map((group) => (
          <ModelSelectorGroup key={group.id ?? group.label} heading={group.label}>
            {renderGroupItems(group)}
          </ModelSelectorGroup>
        ))}
      </ModelSelectorList>
    </Command>
  );

  const renderSidebarSearchList = () => (
    <div className="flex min-w-0" style={{ maxHeight: 'var(--ai-model-selector-list-max-height, min(340px, 52vh))' }}>
      <nav aria-label={sidebarLabel} className="flex w-36 shrink-0 flex-col border-r">
        <div className="shrink-0 px-2.5 pb-1 pt-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider">{sidebarLabel}</div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5 space-y-0.5">
          <TooltipProvider delayDuration={300}>
            {normalizedGroups.map((group, i) => (
              <Tooltip key={group.id ?? group.label} open={hoveredGroupIndex === i}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-current={activeGroupIndex === i ? 'true' : undefined}
                    disabled={disabled}
                    className={cn(
                      'w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-left rounded-sm transition-colors hover:bg-accent',
                      activeGroupIndex === i && 'bg-accent font-medium',
                    )}
                    onPointerEnter={() => setHoveredGroupIndex(i)}
                    onPointerLeave={() => setHoveredGroupIndex((current) => (current === i ? null : current))}
                    onBlur={() => setHoveredGroupIndex((current) => (current === i ? null : current))}
                    onClick={() => {
                      if (!query.trim()) scrollToGroup(i);
                      else { setQuery(''); requestAnimationFrame(() => scrollToGroup(i)); }
                    }}
                  >
                    {group.icon || group.items[0]?.icon ? (
                      <span className="shrink-0">{group.icon || group.items[0]?.icon}</span>
                    ) : null}
                    <span className="truncate">{group.label}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {group.label}
                </TooltipContent>
              </Tooltip>
            ))}
          </TooltipProvider>
        </div>
      </nav>
      <Command className="h-auto flex-1 min-w-0 **:data-[slot=command-input-wrapper]:h-auto">
        <ModelSelectorInput placeholder={searchPlaceholder} aria-label={searchPlaceholder} value={query} onValueChange={(value) => {
          setQuery(value);
          enableScrollTracking();
        }} />
        <div ref={handleListWrapperRef} className="min-h-0 flex-1" onWheel={enableScrollTracking}
          onTouchStart={enableScrollTracking} onPointerDown={enableScrollTracking} onKeyDown={enableScrollTracking}>
          <ModelSelectorList className="max-h-none h-full">
            <ModelSelectorEmpty>{emptyLabel}</ModelSelectorEmpty>
            {normalizedGroups.map((group, i) => (
              <div
                key={group.id ?? group.label}
                ref={(el) => {
                  if (el) groupElMap.current.set(i, el);
                  else groupElMap.current.delete(i);
                }}
              >
                <ModelSelectorGroup heading={group.label}>
                  {renderGroupItems(group)}
                </ModelSelectorGroup>
              </div>
            ))}
          </ModelSelectorList>
        </div>
      </Command>
    </div>
  );

  if (renderPopover) {
    return renderPopover({ open, onOpenChange: handleOpenChange, trigger: triggerButton,
      children: showSidebar ? renderSidebarSearchList() : renderSearchList() });
  }

  if (showSidebar) {
    return (
      <ModelSelector open={open} onOpenChange={handleOpenChange}>
        <ModelSelectorTrigger asChild>{triggerButton}</ModelSelectorTrigger>
        <DialogContent
          aria-describedby={undefined}
          className="outline! border-none! p-0 outline-border! outline-solid! sm:max-w-[680px]"
        >
          <DialogTitle className="sr-only">{placeholder}</DialogTitle>
          {renderSidebarSearchList()}
        </DialogContent>
      </ModelSelector>
    );
  }

  return (
    <ModelSelector open={open} onOpenChange={handleOpenChange}>
      <ModelSelectorTrigger asChild>{triggerButton}</ModelSelectorTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="outline! border-none! p-0 outline-border! outline-solid! sm:max-w-[560px]"
      >
        <DialogTitle className="sr-only">{placeholder}</DialogTitle>
        {renderSearchList()}
      </DialogContent>
    </ModelSelector>
  );
}
