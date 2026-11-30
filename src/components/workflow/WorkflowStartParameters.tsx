'use client';

import { useId, useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { WorkflowTaskInputFieldDefinition, WorkflowTaskInputFieldType } from '@/lib/workflow/task-input';
import { InspectorSelect } from './WorkflowCanvasInspector';

const fieldTypes = [
  { value: 'text', label: '单行文本' },
  { value: 'textarea', label: '多行文本' },
  { value: 'url', label: '链接' },
] satisfies { value: WorkflowTaskInputFieldType; label: string }[];

export function WorkflowStartParameters({ fields, onChange }: {
  fields: WorkflowTaskInputFieldDefinition[];
  onChange?: (fields: WorkflowTaskInputFieldDefinition[]) => void;
}) {
  const prefix = useId();
  const [editing, setEditing] = useState<{ index: number; field: WorkflowTaskInputFieldDefinition } | null>(null);

  function updateField(changes: Partial<WorkflowTaskInputFieldDefinition>) {
    setEditing((current) => current && { ...current, field: { ...current.field, ...changes } });
  }

  const id = editing?.field.id.trim() || '';
  const duplicate = fields.some((field, index) => index !== editing?.index && field.id === id);
  const valid = /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !duplicate && Boolean(editing?.field.label.trim());

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!editing || !valid) return;
    const field = { ...editing.field, id, label: editing.field.label.trim() };
    onChange?.(editing.index === fields.length
      ? [...fields, field]
      : fields.map((item, index) => index === editing.index ? field : item));
    setEditing(null);
  }

  return (
    <section aria-label="启动参数" className="space-y-3 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">启动参数</h4>
        {onChange && <Button type="button" variant="ghost" size="sm" disabled={Boolean(editing)}
          onClick={() => setEditing({ index: fields.length, field: { id: '', label: '', type: 'text', required: false } })}>
          <Plus className="size-4" />添加参数
        </Button>}
      </div>
      {fields.length === 0 && !editing && <p className="text-xs text-muted-foreground">没有启动参数</p>}
      {fields.map((field, index) => (
        <div key={field.id} className="flex items-center gap-2 rounded-lg border px-2.5 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium" title={field.label}>{field.label}</p>
            <p className="truncate text-xs text-muted-foreground" title={field.id}>{field.id} · {field.required ? '必填' : '选填'}</p>
          </div>
          {onChange && <>
            <Button type="button" variant="ghost" size="icon" className="size-7" disabled={Boolean(editing)}
              aria-label={`编辑 ${field.label}`} onClick={() => setEditing({ index, field })}>
              <Pencil className="size-3.5" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-7 hover:text-destructive" disabled={Boolean(editing)}
              aria-label={`删除 ${field.label}`} onClick={() => onChange(fields.filter((_, itemIndex) => itemIndex !== index))}>
              <Trash2 className="size-3.5" />
            </Button>
          </>}
        </div>
      ))}
      {editing && (
        <form className="space-y-3 rounded-lg border bg-muted/20 p-3" onSubmit={apply}>
          <div className="space-y-1.5">
            <Label htmlFor={prefix + '-label'}>显示名称</Label>
            <Input id={prefix + '-label'} maxLength={120} value={editing.field.label}
              onChange={(event) => updateField({ label: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={prefix + '-id'}>参数键</Label>
            <Input id={prefix + '-id'} maxLength={80} value={editing.field.id} placeholder="issueUrl"
              aria-invalid={duplicate || (id !== '' && !/^[a-zA-Z0-9_-]+$/.test(id))}
              onChange={(event) => updateField({ id: event.target.value })} />
            <p className="text-xs text-muted-foreground">
              {duplicate ? '参数键已存在' : '可使用英文字母、数字、下划线和连字符'}
            </p>
          </div>
          <InspectorSelect label="参数类型" value={editing.field.type || 'text'} options={fieldTypes}
            onChange={(type) => updateField({ type: fieldTypes.find((item) => item.value === type)?.value })} />
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={prefix + '-required'}>必填</Label>
            <Switch id={prefix + '-required'} checked={Boolean(editing.field.required)}
              onCheckedChange={(required) => updateField({ required })} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>取消</Button>
            <Button type="submit" size="sm" disabled={!valid}>应用</Button>
          </div>
        </form>
      )}
    </section>
  );
}
