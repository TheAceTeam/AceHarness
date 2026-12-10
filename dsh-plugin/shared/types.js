const MAX_BODY = 512 * 1024;
function isRoleAvatarId(value) {
  return typeof value === "string" && /^sprite:group1:(?:0|[1-9]\d?)$/u.test(value);
}
function defaultRoleAvatar(seed) {
  let hash = 0;
  for (const character of seed) hash = Math.imul(hash, 31) + character.codePointAt(0) >>> 0;
  return `sprite:group1:${hash % 100}`;
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
export {
  MAX_BODY,
  defaultRoleAvatar,
  errorMessage,
  isRoleAvatarId
};
