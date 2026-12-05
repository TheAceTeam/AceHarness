export type RoleAvatarId = `sprite:group1:${number}`;

export function isRoleAvatarId(value: unknown): value is RoleAvatarId {
  return typeof value === 'string' && /^sprite:group1:(?:0|[1-9]\d?)$/u.test(value);
}

export interface RoleDraft {
  id?: string;
  avatar?: RoleAvatarId;
  name: string;
  description: string;
  categoryId?: string;
  /** Display label retained for old role files and custom legacy categories. */
  category?: string;
  systemPrompt: string;
  skills?: string[];
}

export type Role = RoleDraft & { id: string };
export type Model = { id: string; name: string; efforts?: { id: string; name: string }[]; defaultEffort?: string };
export type EngineStatus = { id: string; displayName: string; icon: string } & (
  | { status: 'installed' }
  | { status: 'missing'; requirements: { kind: 'command' | 'package'; name: string }[] }
  | { status: 'error'; message: string }
);
export type OfficialSubagentState = 'ready' | 'missing' | 'disabled' | 'unloaded' | 'unavailable';
export type ProviderView = { id: string; displayName: string; icon?: string };
export type Snapshot = { roles: Role[] };
export type RoleImport = { text: string };
export type ManagementActions = {
  snapshot: { input: undefined; result: Snapshot };
  discoverSkills: { input: { sessionId: string }; result: { name: string; description: string; modelInvocable: boolean }[] };
  sessionRole: { input: { sessionId: string }; result: { id?: string } };
  selectSessionRole: { input: { sessionId: string; id: string }; result: { id?: string } };
  saveRole: { input: RoleDraft; result: Snapshot };
  importRoles: { input: RoleImport; result: Snapshot };
  deleteRole: { input: { id: string }; result: Snapshot };
};

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
