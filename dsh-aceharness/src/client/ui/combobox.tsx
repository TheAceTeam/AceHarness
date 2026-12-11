import { translate } from '../locale.js';
import { useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown, Settings2 } from 'lucide-react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList, Popover, PopoverContent, PopoverTrigger } from './shadcn.js';

type Option = { id: string; name: string; detail?: string; icon?: ReactNode; disabled?: boolean };

export function Combobox({ id, label, value, options, placeholder, select, disabled, empty, toolbar, manage }: {
  id: string; label: string; value: string; options: Option[]; placeholder: string; select(id: string): void;
  disabled?: boolean; empty?: string; toolbar?: ReactNode; manage?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const selected = options.find((option) => option.id === value);

  return <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setManaging(false); }}>
    <PopoverTrigger asChild>
      <Button id={id} variant="outline" className="af-combobox" disabled={disabled} aria-label={`${label}：${selected?.name ?? placeholder}`}>
        {selected?.icon}<span className="af-combobox-label">{selected?.name ?? placeholder}</span><ChevronsUpDown size={14} aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label={label} onOpenAutoFocus={(event) => {
      const content = event.currentTarget;
      if (!(content instanceof HTMLElement)) return;
      const search = content.querySelector<HTMLInputElement>('input[cmdk-input]');
      if (search) { event.preventDefault(); search.focus(); }
    }}>
      {managing ? manage : <Command label={label}>
        <CommandInput placeholder={translate('common.searchFor', { p0: label })} aria-label={translate('common.searchFor', { p0: label })} />
        <CommandList className="af-command-list">
          <CommandEmpty className="af-command-empty">{empty ?? translate('common.empty')}</CommandEmpty>
          {options.map((option) => <CommandItem key={option.id} value={option.id || 'use-file'}
            keywords={[option.name]} disabled={option.disabled} onSelect={() => { select(option.id); setOpen(false); }}>
            {option.icon}<span>{option.name}</span>{option.detail && <small>{option.detail}</small>}
            {option.id === value && <Check size={15} aria-hidden="true" />}
          </CommandItem>)}
        </CommandList>
      </Command>}
      {(toolbar || manage) && <div className="af-popover-actions">
        {toolbar}
        {manage && <Button variant="outline" size="sm" icon={<Settings2 size={14} />} aria-pressed={managing} onClick={() => setManaging(!managing)}>
          {managing ? translate('common.backToEngines') : translate('common.manageEngines')}
        </Button>}
      </div>}
    </PopoverContent>
  </Popover>;
}
