'use client';

import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group';
import { Radio } from '@base-ui/react/radio';
import { cn } from '@/lib/core/utils';

export const RadioGroup = RadioGroupPrimitive;

export function RadioGroupItem({ className, ...props }: Radio.Root.Props) {
  return (
    <Radio.Root className={cn('grid size-4 shrink-0 place-items-center rounded-full border border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[checked]:border-primary', className)} {...props}>
      <Radio.Indicator className="size-2 rounded-full bg-primary" />
    </Radio.Root>
  );
}
