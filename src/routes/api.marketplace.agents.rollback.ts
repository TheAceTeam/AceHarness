import { createFileRoute } from '@tanstack/react-router';
import { toStartHandler } from '@/routes/-api-route-handler';
import { POST as apiRoutePOST } from '@/server/api-routes/marketplace/agents/rollback/route';

export const Route = createFileRoute('/api/marketplace/agents/rollback')({
  server: { handlers: { POST: toStartHandler(apiRoutePOST) } },
});
