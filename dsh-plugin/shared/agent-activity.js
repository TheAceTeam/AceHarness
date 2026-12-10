function activityExcerpt(text) {
  return text.trim().replace(/\s+/gu, " ").slice(0, 240);
}
export {
  activityExcerpt
};
