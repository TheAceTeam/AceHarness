'use client';

import type { ReactNode } from 'react';
import { Background, useReactFlow } from 'reactflow';
import { Focus, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/core/utils';

export const WORKFLOW_CANVAS_GRID: [number, number] = [20, 20];

export function snapWorkflowPosition({ x, y }: { x: number; y: number }) {
  const [column, row] = WORKFLOW_CANVAS_GRID;
  return { x: Math.round(x / column) * column, y: Math.round(y / row) * row };
}

export function WorkflowCanvasWorkspace({ label, palette, toolbar, inspector, status, children, className }: {
  label: string;
  palette: ReactNode;
  toolbar: ReactNode;
  inspector: ReactNode;
  status: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={label} className={cn('flex h-full min-h-0 min-w-0 flex-col bg-background', className)}>
      <div role="toolbar" aria-label="画布工具栏" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-card px-3 py-2">
        {toolbar}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto lg:flex-row lg:overflow-hidden">
        <aside aria-label="组件库" className="shrink-0 overflow-auto border-b bg-card px-3 py-2 lg:w-48 lg:border-b-0 lg:border-r lg:py-3 xl:w-52">
          {palette}
        </aside>
        <div className="flex min-h-64 min-w-0 flex-1 flex-col bg-[radial-gradient(ellipse_at_top,hsl(var(--primary)/0.035),transparent_65%)] lg:min-h-0">
          {children}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
            {status}
          </div>
        </div>
        <aside aria-label="属性面板" className="max-h-[34dvh] min-w-0 shrink-0 overflow-auto border-t bg-card lg:max-h-none lg:w-64 lg:border-l lg:border-t-0 xl:w-72">
          {inspector}
        </aside>
      </div>
    </section>
  );
}

export function WorkflowCanvasGrid() {
  return <Background gap={WORKFLOW_CANVAS_GRID[0]} size={1.25} className="text-slate-400/45 dark:text-slate-400/40 [&_circle]:fill-current" />;
}

export function WorkflowCanvasControls({ onFit }: { onFit?: () => void }) {
  const flow = useReactFlow();
  return (
    <div className="absolute bottom-3 left-3 z-10 inline-flex items-center gap-0.5 rounded-lg border bg-card p-0.5 shadow-sm">
      <Button type="button" variant="ghost" size="icon" className="size-7" title="缩小" aria-label="缩小" onClick={() => void flow.zoomOut({ duration: 160 })}><Minus className="size-4" /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-7" title="放大" aria-label="放大" onClick={() => void flow.zoomIn({ duration: 160 })}><Plus className="size-4" /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-7" title="适应画布" aria-label="适应画布" onClick={onFit || (() => void flow.fitView({ padding: 0.2, maxZoom: 1, duration: 160 }))}><Focus className="size-4" /></Button>
    </div>
  );
}
