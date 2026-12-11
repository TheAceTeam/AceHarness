import { translate } from '../locale.js';
import type { ManagementActions } from '../../shared/types.js';

export async function requestRole<Action extends keyof ManagementActions>(
  action: Action, input: ManagementActions[Action]['input'], signal?: AbortSignal,
): Promise<ManagementActions[Action]['result']> {
  const response = await fetch('/aceflow/management', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, input }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || translate('common.failed'));
  return value;
}
