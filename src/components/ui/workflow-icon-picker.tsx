'use client';

import { useState, type ReactNode } from 'react';
import { GitBranch, GitMerge, RotateCcw, Search, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/core/utils';
import { withBasePath } from '@/client/base-url';

const workflowIcons = [
  { id: 'bolt', label: '触发', tags: 'trigger lightning', tone: 'text-amber-600 bg-amber-500/10 dark:text-amber-400' },
  { id: 'play-circle', label: '开始', tags: 'start play', tone: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400' },
  { id: 'stop-circle', label: '停止', tags: 'stop end', tone: 'text-rose-600 bg-rose-500/10 dark:text-rose-400' },
  { id: 'cpu', label: 'Agent', tags: 'ai 模型 处理器', tone: 'text-violet-600 bg-violet-500/10 dark:text-violet-400' },
  { id: 'code-square', label: '代码', tags: 'code script 脚本', tone: 'text-sky-600 bg-sky-500/10 dark:text-sky-400' },
  { id: 'terminal', label: '终端', tags: 'terminal command 命令', tone: 'text-sky-600 bg-sky-500/10 dark:text-sky-400', Icon: Terminal },
  { id: 'widget', label: '工作流', tags: 'workflow state 状态 子工作流', tone: 'text-indigo-600 bg-indigo-500/10 dark:text-indigo-400' },
  { id: 'branch', label: '分支', tags: 'branch parallel 并发', tone: 'text-amber-600 bg-amber-500/10 dark:text-amber-400', Icon: GitBranch },
  { id: 'merge', label: '汇合', tags: 'join merge', tone: 'text-indigo-600 bg-indigo-500/10 dark:text-indigo-400', Icon: GitMerge },
  { id: 'shield-check', label: '审核', tags: 'review shield 校验', tone: 'text-teal-600 bg-teal-500/10 dark:text-teal-400' },
  { id: 'check-circle', label: '完成', tags: 'done check 测试', tone: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400' },
  { id: 'database', label: '数据', tags: 'database storage 存储', tone: 'text-blue-600 bg-blue-500/10 dark:text-blue-400' },
  { id: 'link', label: '连接', tags: 'link mcp 集成', tone: 'text-cyan-600 bg-cyan-500/10 dark:text-cyan-400' },
  { id: 'chart', label: '分析', tags: 'chart metrics 统计', tone: 'text-teal-600 bg-teal-500/10 dark:text-teal-400' },
  { id: 'chat-round', label: '对话', tags: 'chat message 消息', tone: 'text-sky-600 bg-sky-500/10 dark:text-sky-400' },
  { id: 'box', label: '交付', tags: 'box package artifact 产物', tone: 'text-orange-600 bg-orange-500/10 dark:text-orange-400' },
  { id: 'star', label: '重点', tags: 'star favorite', tone: 'text-amber-600 bg-amber-500/10 dark:text-amber-400' },
] as const;

export function WorkflowIcon({ value, fallback, className }: { value?: string; fallback: string; className?: string }) {
  const icon = workflowIcons.find(({ id }) => id === value)
    || workflowIcons.find(({ id }) => id === fallback) || workflowIcons[6];
  const svg = !('Icon' in icon) ? `url("${withBasePath(`/icons/solar/${icon.id}.svg`)}") center / contain no-repeat` : undefined;
  return (
    <span aria-hidden className={cn('grid size-8 shrink-0 place-items-center rounded-xl', icon.tone, className)}>
      {'Icon' in icon ? <icon.Icon className="size-[62%]" /> : (
        <span className="size-[70%] bg-current" style={{ mask: svg, WebkitMask: svg }} />
      )}
    </span>
  );
}

export function WorkflowIconPicker({ value, fallback, onChange, children }: {
  value?: string;
  fallback: string;
  onChange: (value?: string) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const matches = workflowIcons.filter((icon) => `${icon.label} ${icon.id} ${icon.tags}`.toLowerCase().includes(query.trim().toLowerCase()));
  const choose = (next?: string) => { onChange(next); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(''); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label="更换节点图标" title="更换节点图标"
          className="nodrag nopan size-auto shrink-0 rounded-xl p-0" onClick={(event) => event.stopPropagation()}>
          {children || <WorkflowIcon value={value} fallback={fallback} />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="nodrag nopan w-[min(300px,90vw)] rounded-xl p-3" onClick={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">节点图标</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => choose()}><RotateCcw className="mr-1 size-3.5" />默认</Button>
        </div>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input aria-label="搜索图标" placeholder="搜索图标" className="h-9 pl-8" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <ScrollArea className="mt-2 max-h-56">
          <div className="grid grid-cols-5 gap-1 p-1">
            {matches.map(({ id, label }) => (
              <Button key={id} type="button" variant="ghost" size="icon" className="group size-11 rounded-xl"
                title={label} aria-label={label} aria-pressed={(value || fallback) === id} onClick={() => choose(id)}>
                <WorkflowIcon fallback={id} className={cn('motion-safe:transition-transform motion-safe:group-hover:scale-110', (value || fallback) === id && 'ring-2 ring-primary/55')} />
              </Button>
            ))}
          </div>
          {matches.length === 0 && <p className="p-3 text-center text-xs text-muted-foreground">没有匹配的图标</p>}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
