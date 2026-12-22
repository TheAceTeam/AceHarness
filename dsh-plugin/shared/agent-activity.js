const readableActivityKeys = ["evidence", "summary", "result", "text", "output", "content", "message", "detail", "description"];
const activityMetadataKeys = /* @__PURE__ */ new Set(["type", "kind", "id", "status", "timestamp", "at", "tool", "model", "token", "sequence"]);
function extractActivityText(value, depth = 0) {
  if (depth > 5) return;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return;
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed !== "string" && (Array.isArray(parsed) || parsed && typeof parsed === "object")) {
        return extractActivityText(parsed, depth + 1);
      }
      if (typeof parsed === "string") return extractActivityText(parsed, depth + 1);
    } catch {
    }
    return text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => extractActivityText(item, depth + 1)).filter(Boolean).join(" ") || void 0;
  }
  if (!value || typeof value !== "object") return;
  const record = value;
  for (const key of readableActivityKeys) {
    const text = extractActivityText(record[key], depth + 1);
    if (text) return text;
  }
  const values = Object.entries(record).filter(([key]) => !activityMetadataKeys.has(key.toLowerCase())).map(([, entry]) => extractActivityText(entry, depth + 1)).filter(Boolean);
  return values.length ? values.join(" ") : void 0;
}
function activityExcerpt(text) {
  const readable = extractActivityText(text) ?? "";
  return readable.trim().replace(/\s+/gu, " ").slice(0, 240);
}
export {
  activityExcerpt
};
