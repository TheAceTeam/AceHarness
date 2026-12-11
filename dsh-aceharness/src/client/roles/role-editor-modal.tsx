import { useEffect, useId, useState } from 'react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { Check } from 'lucide-react';
import { roleCategoryName, translate } from '../locale.js';
import { defaultRoleAvatar } from '../../shared/types.js';
import type { ManagementActions, RoleDraft } from '../../shared/types.js';
import { errorMessage } from '../../shared/types.js';
import { requestRole } from './api.js';
import { AvatarPicker } from './role-avatar.js';
import { RoleSelector } from './role-selector.js';
import { findRoleCategory } from '../../shared/role-categories.js';

export interface RoleEditorModalProps {
  initial?: RoleDraft;
  categories: ReadonlyArray<{ id: string; label: string }>;
  sessionId?: string;
  busy: boolean;
  error?: string;
  title?: string;
  onSubmit(role: RoleDraft): void;
  onClose(): void;
}

function emptyRole(): RoleDraft {
  return {
    avatar: defaultRoleAvatar('new-role'),
    name: '',
    description: '',
    systemPrompt: '',
  };
}

export function RoleEditorModal({ initial, categories, sessionId, busy, error, title, onSubmit, onClose }: RoleEditorModalProps) {
  const formId = useId();
  const [draft, setDraft] = useState<RoleDraft>(() => structuredClone(initial ?? emptyRole()));
  const [skills, setSkills] = useState<ManagementActions['discoverSkills']['result']>([]);
  const [skillError, setSkillError] = useState('');
  const update = <Key extends keyof RoleDraft,>(name: Key, value: RoleDraft[Key]) =>
    setDraft(current => ({ ...current, [name]: value }));
  const selectedSkills = draft.skills ?? [];
  const categoryValue = (findRoleCategory(draft.categoryId) ?? findRoleCategory(draft.category))?.id ?? (draft.category ? 'custom' : '');
  const skillOptions = [
    ...skills.map(({ name }) => ({ value: name, label: name })),
    ...selectedSkills.filter(name => !skills.some(skill => skill.name === name)).map(name => ({ value: name, label: name })),
  ];

  useEffect(() => {
    setSkills([]);
    setSkillError('');
    if (!sessionId) return;
    const controller = new AbortController();
    requestRole('discoverSkills', { sessionId }, controller.signal).then(items => {
      if (!controller.signal.aborted) setSkills(items.filter(item => item.modelInvocable));
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setSkillError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [sessionId]);

  return <Modal open title={title ?? (initial ? translate('common.edit') : translate('roles.new'))}
    description={initial?.name} closeLabel={translate('common.close')} onClose={() => { if (!busy) onClose(); }}
    className="af-role-edit-modal">
    <form id={formId} className="af-role-editor" onSubmit={event => { event.preventDefault(); if (!busy) onSubmit(draft); }}>
      <div className="af-role-edit-identity">
        <AvatarPicker value={draft.avatar} disabled={busy} select={avatar => update('avatar', avatar)} />
        <div className="af-form-grid">
          <label className="af-field">{translate('roles.name')}<input required maxLength={100} value={draft.name}
            onChange={event => update('name', event.target.value)} /></label>
          <label className="af-field">{translate('roles.category')}<RoleSelector id={`af-agent-category-${formId}`} label={translate('roles.category')}
            value={categoryValue} placeholder={translate('roles.uncategorized')}
            options={[{ value: '', label: translate('roles.uncategorized') },
              ...categories.map(({ id, label }) => ({ value: id, label: roleCategoryName(id, label) })),
              { value: 'custom', label: translate('roles.customCategory') }]}
            onValueChange={value => {
              const category = findRoleCategory(value);
              const selected = categories.find(candidate => candidate.id === value);
              if (category) setDraft(current => ({ ...current, categoryId: category.id, category: category.label }));
              else if (selected) setDraft(current => ({ ...current, categoryId: undefined, category: selected.label }));
              else if (!value) setDraft(current => ({ ...current, categoryId: undefined, category: undefined }));
              else setDraft(current => ({ ...current, categoryId: undefined }));
            }} />
            {categoryValue === 'custom' && <input maxLength={100} aria-label={translate('roles.customCategoryName')}
              value={draft.category ?? ''} onChange={event => update('category', event.target.value)}
              placeholder={translate('roles.enterCategory')} />}
          </label>
        </div>
      </div>
      <label className="af-field">{translate('roles.description')}<input maxLength={400} value={draft.description}
        onChange={event => update('description', event.target.value)} placeholder={translate('common.optional')} /></label>
      <div className="af-field af-role-skills-field">
        <label htmlFor={`af-agent-skill-${formId}`}>{translate('roles.skills')}</label>
        <RoleSelector id={`af-agent-skill-${formId}`} label={translate('roles.skills')} value=""
          placeholder={translate('roles.addSkills')} disabled={!sessionId && !selectedSkills.length}
          options={skillOptions} values={selectedSkills} emptyLabel={translate('roles.noSkills')}
          formatSelected={labels => new Intl.ListFormat().format(labels)}
          onValueChange={() => {}} onValuesChange={names => update('skills', names)} />
        {(skillError || !sessionId) && <span className="af-model-meta">{skillError || translate('roles.skillsHint')}</span>}
      </div>
      <label className="af-field">{translate('roles.prompt')}<textarea rows={6} maxLength={30000} value={draft.systemPrompt}
        onChange={event => update('systemPrompt', event.target.value)} placeholder={translate('common.optional')} /></label>
      {error && <div className="af-alert" role="alert">{error}</div>}
      <div className="af-actions">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>{translate('common.cancel')}</Button>
        <Button variant="outline" type="submit" size="sm" icon={<Check size={14} />} disabled={busy}>
          {translate('common.save')}
        </Button>
      </div>
    </form>
  </Modal>;
}
