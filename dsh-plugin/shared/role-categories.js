const ROLE_CATEGORIES = [
  { id: "product-design", label: "\u4EA7\u54C1\u8BBE\u8BA1" },
  { id: "tech-engineering", label: "\u6280\u672F\u5DE5\u7A0B" },
  { id: "gaming", label: "\u6E38\u620F\u7A7A\u95F4" },
  { id: "data-intelligence", label: "\u6570\u636E\u667A\u80FD" },
  { id: "research-analysis", label: "\u7814\u7A76\u5206\u6790" },
  { id: "marketing-growth", label: "\u8425\u9500\u589E\u957F" },
  { id: "content-creation", label: "\u5185\u5BB9\u521B\u4F5C" },
  { id: "sales-business", label: "\u9500\u552E\u5546\u52A1" },
  { id: "finance-investment", label: "\u91D1\u878D\u6295\u8D44" },
  { id: "operations-hr", label: "\u8FD0\u8425\u4EBA\u529B" },
  { id: "project-quality", label: "\u9879\u76EE\u8D28\u91CF" },
  { id: "coordination-management", label: "\u534F\u8C03\u7BA1\u7406" },
  { id: "legal-safety", label: "\u6CD5\u52A1\u5B89\u5168" },
  { id: "industry-consulting", label: "\u884C\u4E1A\u987E\u95EE" },
  { id: "global-development", label: "\u5168\u7403\u53D1\u5C55" },
  { id: "education-learning", label: "\u6559\u80B2\u5B66\u4E60" }
];
const categoryById = new Map(
  ROLE_CATEGORIES.map((category) => [category.id, category])
);
const categoryAliases = /* @__PURE__ */ new Map([
  ["\u4EA7\u54C1\u4E0E\u8BBE\u8BA1", "product-design"],
  ["\u5F00\u53D1\u4E0E\u67B6\u6784", "tech-engineering"],
  ["\u5F00\u53D1\u5DE5\u7A0B", "tech-engineering"],
  ["\u8BC4\u5BA1\u4E0E\u6D4B\u8BD5", "project-quality"],
  ["\u5199\u4F5C\u4E0E\u6587\u6863", "content-creation"],
  ["\u5199\u4F5C\u6587\u6863", "content-creation"],
  ["\u8425\u9500\u4E0E\u589E\u957F", "marketing-growth"],
  ["\u9500\u552E\u4E0E\u5546\u52A1", "sales-business"],
  ["\u8FD0\u8425\u4E0E\u4EBA\u529B", "operations-hr"],
  ["\u9879\u76EE\u4E0E\u8D28\u91CF", "project-quality"],
  ["\u6CD5\u5F8B\u4E0E\u5B89\u5168", "legal-safety"],
  ["\u6559\u80B2\u4E0E\u5B66\u4E60", "education-learning"]
]);
function findRoleCategory(value) {
  if (typeof value !== "string") return void 0;
  const normalized = value.trim();
  if (!normalized) return void 0;
  return categoryById.get(normalized) ?? ROLE_CATEGORIES.find(({ label }) => label === normalized) ?? categoryById.get(categoryAliases.get(normalized) ?? "");
}
function normalizeRoleCategory(input) {
  const fromId = findRoleCategory(input.categoryId);
  const fromLabel = findRoleCategory(input.category);
  const category = fromId ?? fromLabel;
  return category ? { categoryId: category.id, category: category.label } : { categoryId: void 0, category: typeof input.category === "string" ? input.category.trim() || void 0 : void 0 };
}
function roleCategoryLabel(categoryId, legacyLabel) {
  return findRoleCategory(categoryId)?.label ?? legacyLabel ?? "\u672A\u5206\u7C7B";
}
export {
  ROLE_CATEGORIES,
  findRoleCategory,
  normalizeRoleCategory,
  roleCategoryLabel
};
