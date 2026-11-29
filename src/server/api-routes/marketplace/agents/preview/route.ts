import { requireAuth } from '@/lib/auth/middleware';
import { previewAgentFromMarketplace } from '@/lib/marketplace/agent-installer';
import { getMarketplaceSource } from '@/lib/marketplace/sources';
import { errorMessage, jsonOk, readJsonBody } from '@/server/api-route-runtime/request-utils';

export async function POST(request: Request) {
  const auth = await requireAuth(request);
  if (auth instanceof Response) return auth;
  try {
    const body = await readJsonBody(request, {}) as Record<string, unknown>;
    const source = await getMarketplaceSource(typeof body.source === 'string' ? body.source : '');
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
    if (!source || source.protocol !== 'git-repo' || !source.resourceTypes?.includes('agent')) return jsonOk({ success: false, error: 'Agent 市场来源不存在' }, { status: 404 });
    if (!agentId) return jsonOk({ success: false, error: 'agentId 不能为空。' }, { status: 400 });
    return jsonOk({ success: true, data: await previewAgentFromMarketplace({ source, agentId }) });
  } catch (error) {
    return jsonOk({ success: false, error: errorMessage(error) || 'Agent 预览失败。' }, { status: 400 });
  }
}
