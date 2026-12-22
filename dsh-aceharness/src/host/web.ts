import type { createAgentActivity } from './agent-activity.js';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errorMessage, MAX_BODY } from '../shared/types.js';
import type { AgentTimelineEvent } from '../shared/agent-activity.js';
import type { WorkflowSummarySnapshot, WorkflowSummaryUpdate } from '../shared/workflow-types.js';
import type { WorkflowEngine } from './workflow/workflow-engine.js';
import type { createOpcService } from './opc/opc-service.js';
import type { OpcBoardSnapshot } from '../shared/opc-types.js';

export interface WebContext {
  inject(services: string[], register: (ctx: WebContext) => void): unknown;
  webServer: {
    host: string;
    getOrigin(): string;
    register(route: {
      kind: 'exact';
      path: string;
      handler(request: IncomingMessage, response: ServerResponse): Promise<void>;
    }): () => void;
  };
  connection: {
    admit?(request: IncomingMessage): { peer: object } | { rejection: 401 | 403 | 503 };
    requestRejection?(request: IncomingMessage): number | undefined;
  };
  effect(register: () => () => void): unknown;
}

// Desktop and newer DSH hosts return a peer on success. Older Web hosts
// return undefined on success, so only use that convention for the legacy API.
function requestRejection(connection: WebContext['connection'], request: IncomingMessage) {
  try {
    if (typeof connection.requestRejection === 'function') {
      return connection.requestRejection(request);
    }
    if (typeof connection.admit === 'function') {
      const admission = connection.admit(request);
      if ('peer' in admission && admission.peer) return undefined;
      return 'rejection' in admission ? admission.rejection : 503;
    }
  } catch {
    // Keep both routes closed if the host authentication service is unavailable.
  }
  return 503;
}

export function registerLocalPage(
  ctx: WebContext, path: string,
  dispatch: (action: unknown, input: unknown, signal: AbortSignal) => Promise<unknown>,
) {
  const server = ctx.webServer;
  if (!/^(?:127\.0\.0\.1|::1)$/u.test(server.host)) return;
  ctx.effect(() => server.register({
    kind: 'exact',
    path,
    async handler(request, response) {
      const respond = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        response.end(JSON.stringify(body));
      };
      if (request.method !== 'POST') {
        respond(405, { error: '该接口仅接受 POST 请求' });
        return;
      }
      const rejection = requestRejection(ctx.connection, request);
      if (rejection) {
        respond(rejection, { error: 'DSH 会话未通过认证，请重新打开工作台' });
        return;
      }

      const controller = new AbortController();
      response.once('close', () => controller.abort());
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > MAX_BODY) {
            respond(413, { error: '导入内容超过 512 KB' });
            return;
          }
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const { action, input } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        respond(200, await dispatch(action, input, controller.signal));
      } catch (error) {
        if (!response.destroyed) respond(400, { error: errorMessage(error) });
      }
    },
  }));
}

export function registerWorkflowEventStream(
  ctx: WebContext,
  path: string,
  engine: Pick<WorkflowEngine, 'subscribe'>,
  opc: Pick<ReturnType<typeof createOpcService>, 'subscribe' | 'recentBoards'>,
  activity: Pick<ReturnType<typeof createAgentActivity>, 'subscribe' | 'snapshot' | 'subscribeTimeline' | 'timelineSnapshot'>,
) {
  const server = ctx.webServer;
  if (!/^(?:127\.0\.0\.1|::1)$/u.test(server.host)) return;
  ctx.effect(() => {
    const controllers = new Set<AbortController>();
    const unregister = server.register({
      kind: 'exact',
      path,
      async handler(request, response) {
        if (request.method !== 'GET') {
          response.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', allow: 'GET' });
          response.end(JSON.stringify({ error: '该事件流接口仅接受 GET 请求' }));
          return;
        }
        const rejection = requestRejection(ctx.connection, request);
        if (rejection) {
          response.writeHead(rejection, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: 'DSH 会话未通过认证，请重新打开工作台' }));
          return;
        }

        const controller = new AbortController();
        controllers.add(controller);
        const abort = () => controller.abort();
        request.once('aborted', abort);
        response.once('close', abort);
        response.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        response.flushHeaders?.();

        let subscription: Awaited<ReturnType<typeof engine.subscribe>> | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let writeQueue = Promise.resolve();
        const queuedChanges: WorkflowSummaryUpdate[] = [];
        const queuedBoards = new Map<string, OpcBoardSnapshot & { sessionId: string; firstBatch: boolean }>();
        const queuedTimeline: AgentTimelineEvent[] = [];
        let snapshotSent = false;
        const write = (event: string, sequence: number | undefined, data: unknown) => {
          if (controller.signal.aborted || response.destroyed || response.writableEnded) return Promise.resolve();
          const frame = `${sequence === undefined ? '' : `id: ${sequence}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          const next = writeQueue.then(async () => {
            if (controller.signal.aborted || response.destroyed || response.writableEnded) return;
            if (!response.write(frame)) {
              await once(response, 'drain', { signal: controller.signal }).catch(() => undefined);
            }
          });
          writeQueue = next.catch(() => undefined);
          return writeQueue;
        };
        const publish = (change: WorkflowSummaryUpdate) => {
          if (!snapshotSent) {
            queuedChanges.push(change);
            return;
          }
          void write('update', change.sequence, change);
        };

        const offOpc = opc.subscribe((sessionId, board, firstBatch) => {
          if (!snapshotSent) {
            queuedBoards.set(sessionId, { sessionId, ...board, firstBatch: firstBatch || queuedBoards.get(sessionId)?.firstBatch === true });
            return;
          }
          void write('opc', undefined, { sessionId, ...board, firstBatch });
        });
        const offActivity = activity.subscribe(updates => {
          if (snapshotSent) void write('agent-activity', undefined, updates);
        });
        const offTimeline = activity.subscribeTimeline(events => {
          if (!snapshotSent) queuedTimeline.push(...events);
          else void write('agent-timeline', undefined, events);
        });
        try {
          subscription = await engine.subscribe(publish);
          if (controller.signal.aborted) return;
          const snapshot: WorkflowSummarySnapshot = { sequence: subscription.sequence, runs: subscription.runs };
          await write('snapshot', snapshot.sequence, snapshot);
          // Board changes arriving during the read follow the snapshot.
          const boards = await opc.recentBoards();
          await write('opc-snapshot', undefined, boards);
          await write('agent-timeline-snapshot', undefined, activity.timelineSnapshot());
          snapshotSent = true;
          void write('agent-activity', undefined, activity.snapshot());
          if (queuedTimeline.length) void write('agent-timeline', undefined, queuedTimeline.splice(0));
          for (const board of queuedBoards.values()) void write('opc', undefined, board);
          queuedBoards.clear();
          for (const change of queuedChanges.splice(0)) publish(change);
          heartbeat = setInterval(() => {
            if (!controller.signal.aborted && !response.destroyed && !response.writableEnded) response.write(': heartbeat\n\n');
          }, 20_000);
          if (!controller.signal.aborted) {
            await new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve(), { once: true }));
          }
        } catch {
          if (!response.destroyed && !response.writableEnded) response.end();
        } finally {
          offOpc();
          offActivity();
          offTimeline();
          if (heartbeat) clearInterval(heartbeat);
          subscription?.unsubscribe();
          controllers.delete(controller);
          request.off('aborted', abort);
          response.off('close', abort);
          if (!response.destroyed && !response.writableEnded) response.end();
        }
      },
    });
    return () => {
      unregister();
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  });
}
