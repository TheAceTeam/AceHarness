export const ROLE_CATEGORIES = [
  { id: 'product-design', label: '产品设计' },
  { id: 'tech-engineering', label: '技术工程' },
  { id: 'gaming', label: '游戏空间' },
  { id: 'data-intelligence', label: '数据智能' },
  { id: 'research-analysis', label: '研究分析' },
  { id: 'marketing-growth', label: '营销增长' },
  { id: 'content-creation', label: '内容创作' },
  { id: 'sales-business', label: '销售商务' },
  { id: 'finance-investment', label: '金融投资' },
  { id: 'operations-hr', label: '运营人力' },
  { id: 'project-quality', label: '项目质量' },
  { id: 'coordination-management', label: '协调管理' },
  { id: 'legal-safety', label: '法务安全' },
  { id: 'industry-consulting', label: '行业顾问' },
  { id: 'global-development', label: '全球发展' },
  { id: 'education-learning', label: '教育学习' },
] as const;

export type RoleCategoryId = (typeof ROLE_CATEGORIES)[number]['id'];

const categoryById = new Map<string, (typeof ROLE_CATEGORIES)[number]>(
  ROLE_CATEGORIES.map((category) => [category.id, category]),
);

const categoryAliases = new Map<string, RoleCategoryId>([
  ['产品与设计', 'product-design'],
  ['开发与架构', 'tech-engineering'],
  ['开发工程', 'tech-engineering'],
  ['评审与测试', 'project-quality'],
  ['写作与文档', 'content-creation'],
  ['写作文档', 'content-creation'],
  ['营销与增长', 'marketing-growth'],
  ['销售与商务', 'sales-business'],
  ['运营与人力', 'operations-hr'],
  ['项目与质量', 'project-quality'],
  ['法律与安全', 'legal-safety'],
  ['教育与学习', 'education-learning'],
]);

export function findRoleCategory(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  if (!normalized) return undefined;
  return categoryById.get(normalized)
    ?? ROLE_CATEGORIES.find(({ label }) => label === normalized)
    ?? categoryById.get(categoryAliases.get(normalized) ?? '');
}

export function normalizeRoleCategory(input: { categoryId?: unknown; category?: unknown }) {
  const fromId = findRoleCategory(input.categoryId);
  const fromLabel = findRoleCategory(input.category);
  const category = fromId ?? fromLabel;
  return category
    ? { categoryId: category.id, category: category.label }
    : { categoryId: undefined, category: typeof input.category === 'string' ? input.category.trim() || undefined : undefined };
}

export function roleCategoryLabel(categoryId?: string, legacyLabel?: string) {
  return findRoleCategory(categoryId)?.label ?? legacyLabel ?? '未分类';
}
