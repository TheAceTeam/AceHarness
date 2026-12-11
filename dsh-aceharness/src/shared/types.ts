export const MAX_BODY = 512 * 1024;

export type RoleAvatarId = `sprite:group1:${number}`;

export function isRoleAvatarId(value: unknown): value is RoleAvatarId {
  return typeof value === 'string' && /^sprite:group1:(?:0|[1-9]\d?)$/u.test(value);
}

export function defaultRoleAvatar(seed: string): RoleAvatarId {
  let hash = 0;
  for (const character of seed) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) >>> 0;
  return `sprite:group1:${hash % 100}`;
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
export type Snapshot = { roles: Role[] };
export type RoleImport = { text: string };
export type ManagementActions = {
  snapshot: { input: undefined; result: Snapshot };
  discoverSkills: { input: { sessionId: string }; result: { name: string; description: string; modelInvocable: boolean }[] };
  sessionRole: { input: { sessionId: string }; result: { id?: string } };
  selectSessionRole: { input: { sessionId: string; id: string }; result: { id?: string } };
  createRole: { input: { role: RoleDraft; sessionId: string }; result: Role };
  saveRole: { input: RoleDraft; result: Snapshot };
  importRoles: { input: RoleImport; result: Snapshot };
  deleteRole: { input: { id: string }; result: Snapshot };
};

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
