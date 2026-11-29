import { requireAuth } from '@/lib/auth/middleware';
import { rollbackAgentMarketplace } from '@/lib/marketplace/agent-installer';
import { errorMessage, jsonOk, readJsonBody } from '@/server/api-route-runtime/request-utils';

export async function POST(request: Request) {
  const auth = await requireAuth(request);
  if (auth instanceof Response) return auth;
  try {
    const body = await readJsonBody(request, {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return jsonOk({ success: false, error: 'name 不能为空。' }, { status: 400 });
    return jsonOk({ success: true, data: await rollbackAgentMarketplace(name) });
  } catch (error) {
    return jsonOk({ success: false, error: errorMessage(error) || 'Agent 回滚失败。' }, { status: 400 });
  }
}
