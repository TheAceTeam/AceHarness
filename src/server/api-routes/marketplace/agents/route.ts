import { requireAuth } from '@/lib/auth/middleware';
import { searchAgentMarketplaceSource } from '@/lib/marketplace/agent-repository';
import { getMarketplaceSource } from '@/lib/marketplace/sources';
import { errorMessage, jsonOk, readJsonBody } from '@/server/api-route-runtime/request-utils';

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request, {}) as Record<string, unknown>;
    const sourceId = typeof body.source === 'string' ? body.source : '';
    const source = await getMarketplaceSource(sourceId);
    if (!source || source.protocol !== 'git-repo' || !source.resourceTypes?.includes('agent')) {
      return jsonOk({ success: false, error: 'Agent 市场来源不存在' }, { status: 404 });
    }
    const auth = await requireAuth(request);
    if (auth instanceof Response) return auth;
    const pageNum = Number.isSafeInteger(body.pageNum) && Number(body.pageNum) > 0 ? Number(body.pageNum) : 1;
    const pageSize = Number.isSafeInteger(body.pageSize) && Number(body.pageSize) > 0 && Number(body.pageSize) <= 100 ? Number(body.pageSize) : 20;
    const keyword = typeof body.keyword === 'string' ? body.keyword : '';
    const page = await searchAgentMarketplaceSource(source, pageNum, pageSize, keyword);
    return jsonOk({ success: true, data: { ...page, totalPages: Math.ceil(page.total / pageSize), pageNum, pageSize } });
  } catch (error) {
    return jsonOk({ success: false, error: errorMessage(error) || 'Agent 市场暂不可用。' }, { status: 502 });
  }
}
