import { roleCategoryName, translate } from '../locale.js';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot, RefreshCw } from 'lucide-react';
import { errorMessage } from '../../shared/types.js';
import type { Snapshot } from '../../shared/types.js';
import { Combobox } from '../ui/combobox.js';
import { requestRole } from './api.js';
import { RoleAvatar } from './role-avatar.js';

export function SessionRolePicker({ sessionId }: { sessionId: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [roleId, setRoleId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      requestRole('snapshot', undefined, controller.signal), requestRole('sessionRole', { sessionId }, controller.signal),
    ]).then(([catalog, selected]) => {
      if (controller.signal.aborted) return;
      setSnapshot(catalog);
      setRoleId(selected.id ?? '');
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [sessionId, revision]);

  async function select(id: string) {
    if (pending.current || id === roleId) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const selected = await requestRole('selectSessionRole', { sessionId, id });
      setRoleId(selected.id ?? '');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { pending.current = false; setBusy(false); }
  }

  const roles = snapshot?.roles ?? [];
  const options = [{ id: '', name: translate('roles.default'), icon: <Bot size={15} /> }, ...roles.map((role) => {
    return {
      id: role.id, name: role.name,
      icon: <span style={{ display: 'grid', width: 18, height: 18, placeContent: 'center' }}>
        <span style={{ transform: 'scale(.56)' }}><RoleAvatar id={role.avatar} /></span>
      </span>,
      detail: roleCategoryName(role.categoryId, role.category),
    };
  })];
  return <div className="af-actions" style={{ flexShrink: 0, maxWidth: 240 }}>
    {error && !snapshot ? <Button variant="toolbar" size="sm" icon={<RefreshCw size={14} />} title={error} onClick={() => {
      setError('');
      setRevision((value) => value + 1);
    }}>{translate('roles.retry')}</Button> : <Combobox id={`af-session-role-${sessionId}`} label={translate('roles.mainAgent')} value={roleId}
      placeholder={translate('roles.select')} options={options} select={(id) => void select(id)} disabled={!snapshot || busy} />}
    {error && snapshot && <span className="af-alert" role="alert" title={error}>{error}</span>}
  </div>;
}
