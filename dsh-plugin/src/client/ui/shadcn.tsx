import type { ComponentProps } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Command as CommandPrimitive } from 'cmdk';
import { Search } from 'lucide-react';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({ className = '', ...props }: ComponentProps<typeof PopoverPrimitive.Content>) {
  return <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content align="start" sideOffset={6} collisionPadding={10} {...props}
      className={`af-popover af-z-50 af-overflow-hidden af-rounded-md af-border af-shadow-md ${className}`} />
  </PopoverPrimitive.Portal>;
}

export const Command = CommandPrimitive;
export const CommandList = CommandPrimitive.List;
export const CommandEmpty = CommandPrimitive.Empty;
export const CommandItem = CommandPrimitive.Item;

export function CommandInput(props: ComponentProps<typeof CommandPrimitive.Input>) {
  return <div className="af-command-search af-flex af-items-center af-gap-2 af-border-b af-px-3">
    <Search size={15} aria-hidden="true" /><CommandPrimitive.Input {...props} />
  </div>;
}
