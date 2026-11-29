import { requireAuth } from '@/lib/auth/middleware';
import { skillToWorkflowDraft } from '@/lib/workflow/skill-to-workflow';
import { jsonOk, readJsonBody } from '@/server/api-route-runtime/request-utils';

export async function POST(request: Request) {
  const auth = await requireAuth(request);
  if (auth instanceof Response) return auth;
  const body = await readJsonBody(request, {}) as Record<string, unknown>;
  const skillName = typeof body.skillName === 'string' ? body.skillName.trim() : '';
  const content = typeof body.content === 'string' ? body.content : '';
  if (!skillName || !content) return jsonOk({ success: false, error: 'skillName 和 content 不能为空。' }, { status: 400 });
  const draft = skillToWorkflowDraft({ skillName, content });
  const hasError = draft.diagnostics.some((item) => item.severity === 'error');
  return jsonOk({ success: !hasError, data: draft, ...(hasError ? { error: draft.diagnostics.filter((item) => item.severity === 'error').map((item) => item.message).join('；') } : {}) }, { status: hasError ? 422 : 200 });
}
