import { useCopy } from '../locale.js';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ChevronsUpDown } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { AiModelSelectorField } from '@/components/AiModelSelectorField.js';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/shadcn.js';

type SelectorProps = Omit<ComponentProps<typeof AiModelSelectorField>, 'renderTrigger' | 'renderPopover' | 'searchPlaceholder'> & {
  id: string;
  label: string;
  toolbar?: ReactNode;
  showSelectedIcon?: boolean;
};

export function RoleSelector({ id, label, toolbar, showSelectedIcon = true, formatSelected, ...props }: SelectorProps) {
  const { locale, t: translate } = useCopy();
  return <AiModelSelectorField
    {...props}
    optionsLabel={label}
    formatSelected={formatSelected ?? ((labels) => labels.length > 2 ? translate('common.selectedCount', { count: labels.length })
      : new Intl.ListFormat(locale).format(labels))}
    searchPlaceholder={translate('common.searchFor', { p0: label })}
    renderTrigger={({ label: selected, icon, disabled }) => <Button
      id={id} type="button" variant="outline" className="af-combobox" disabled={disabled}
      aria-label={`${label}：${selected}`}
    >
      {showSelectedIcon && icon}
      <span className="af-combobox-label">{selected}</span>
      <ChevronsUpDown size={14} aria-hidden="true" />
    </Button>}
    renderPopover={({ open, onOpenChange, trigger, children }) => <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent aria-label={label} className="af-role-selector">
        {children}
        {toolbar && <div className="af-popover-actions">{toolbar}</div>}
      </PopoverContent>
    </Popover>}
  />;
}
