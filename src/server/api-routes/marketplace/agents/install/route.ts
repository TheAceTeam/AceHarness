import { requireAuth } from '@/lib/auth/middleware';
import { installAgentFromMarketplace } from '@/lib/marketplace/agent-installer';
import { getMarketplaceSource } from '@/lib/marketplace/sources';
import { errorMessage, jsonOk, readJsonBody } from '@/server/api-route-runtime/request-utils';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof Response) return auth;
    const body = await readJsonBody(request, {}) as Record<string, unknown>;
    const sourceId = typeof body.source === 'string' ? body.source : '';
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
    if (!sourceId || !agentId) return jsonOk({ success: false, error: 'source 和 agentId 不能为空。' }, { status: 400 });
    const source = await getMarketplaceSource(sourceId);
    if (!source || source.protocol !== 'git-repo' || !source.resourceTypes?.includes('agent')) return jsonOk({ success: false, error: 'Agent 市场来源不存在' }, { status: 404 });
    const result = await installAgentFromMarketplace({ source, agentId, replace: body.replace === true });
    return jsonOk({ success: true, data: result });
  } catch (error: any) {
    const status = error?.code === 'LOCAL_MODIFIED' ? 409 : 400;
    return jsonOk({ success: false, error: errorMessage(error) || 'Agent 安装失败。', code: error?.code, name: error?.name }, { status });
  }
}
