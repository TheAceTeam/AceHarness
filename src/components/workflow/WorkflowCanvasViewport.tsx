'use client';

import { type ReactNode } from 'react';
import { cn } from '@/lib/core/utils';

export function WorkflowCanvasViewport({ fullscreen, onExit, children }: {
  fullscreen: boolean;
  onExit: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', fullscreen && 'fixed inset-0 z-[45] bg-background')}
      onKeyDown={(event) => {
        if (fullscreen && event.key === 'Escape' && !event.defaultPrevented) onExit();
      }}>
      {children}
    </div>
  );
}
