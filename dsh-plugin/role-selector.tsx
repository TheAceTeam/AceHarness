import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ChevronsUpDown } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { AiModelSelectorField } from '../src/components/AiModelSelectorField.js';
import { Popover, PopoverContent, PopoverTrigger } from './shadcn.js';

type SelectorProps = Omit<ComponentProps<typeof AiModelSelectorField>, 'renderTrigger' | 'renderPopover' | 'searchPlaceholder'> & {
  id: string;
  label: string;
  toolbar?: ReactNode;
  showSelectedIcon?: boolean;
};

export function RoleSelector({ id, label, toolbar, showSelectedIcon = true, ...props }: SelectorProps) {
  return <AiModelSelectorField
    {...props}
    searchPlaceholder={`搜索${label}`}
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
