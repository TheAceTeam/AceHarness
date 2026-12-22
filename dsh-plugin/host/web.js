import { once } from "node:events";
import { errorMessage, MAX_BODY } from "../shared/types.js";
function requestRejection(connection, request) {
  try {
    if (typeof connection.requestRejection === "function") {
      return connection.requestRejection(request);
    }
    if (typeof connection.admit === "function") {
      const admission = connection.admit(request);
      if ("peer" in admission && admission.peer) return void 0;
      return "rejection" in admission ? admission.rejection : 503;
    }
  } catch {
  }
  return 503;
}
function registerLocalPage(ctx, path, dispatch) {
  const server = ctx.webServer;
  if (!/^(?:127\.0\.0\.1|::1)$/u.test(server.host)) return;
  ctx.effect(() => server.register({
    kind: "exact",
    path,
    async handler(request, response) {
      const respond = (status, body) => {
        response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        response.end(JSON.stringify(body));
      };
      if (request.method !== "POST") {
        respond(405, { error: "\u8BE5\u63A5\u53E3\u4EC5\u63A5\u53D7 POST \u8BF7\u6C42" });
        return;
      }
      const rejection = requestRejection(ctx.connection, request);
      if (rejection) {
        respond(rejection, { error: "DSH \u4F1A\u8BDD\u672A\u901A\u8FC7\u8BA4\u8BC1\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u5DE5\u4F5C\u53F0" });
        return;
      }
      const controller = new AbortController();
      response.once("close", () => controller.abort());
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > MAX_BODY) {
            respond(413, { error: "\u5BFC\u5165\u5185\u5BB9\u8D85\u8FC7 512 KB" });
            return;
          }
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const { action, input } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        respond(200, await dispatch(action, input, controller.signal));
      } catch (error) {
        if (!response.destroyed) respond(400, { error: errorMessage(error) });
      }
    }
  }));
}
function registerWorkflowEventStream(ctx, path, engine, opc, activity) {
  const server = ctx.webServer;
  if (!/^(?:127\.0\.0\.1|::1)$/u.test(server.host)) return;
  ctx.effect(() => {
    const controllers = /* @__PURE__ */ new Set();
    const unregister = server.register({
      kind: "exact",
      path,
      async handler(request, response) {
        if (request.method !== "GET") {
          response.writeHead(405, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", allow: "GET" });
          response.end(JSON.stringify({ error: "\u8BE5\u4E8B\u4EF6\u6D41\u63A5\u53E3\u4EC5\u63A5\u53D7 GET \u8BF7\u6C42" }));
          return;
        }
        const rejection = requestRejection(ctx.connection, request);
        if (rejection) {
          response.writeHead(rejection, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: "DSH \u4F1A\u8BDD\u672A\u901A\u8FC7\u8BA4\u8BC1\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u5DE5\u4F5C\u53F0" }));
          return;
        }
        const controller = new AbortController();
        controllers.add(controller);
        const abort = () => controller.abort();
        request.once("aborted", abort);
        response.once("close", abort);
        response.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no"
        });
        response.flushHeaders?.();
        let subscription;
        let heartbeat;
        let writeQueue = Promise.resolve();
        const queuedChanges = [];
        const queuedBoards = /* @__PURE__ */ new Map();
        const queuedTimeline = [];
        let snapshotSent = false;
        const write = (event, sequence, data) => {
          if (controller.signal.aborted || response.destroyed || response.writableEnded) return Promise.resolve();
          const frame = `${sequence === void 0 ? "" : `id: ${sequence}
`}event: ${event}
data: ${JSON.stringify(data)}

`;
          const next = writeQueue.then(async () => {
            if (controller.signal.aborted || response.destroyed || response.writableEnded) return;
            if (!response.write(frame)) {
              await once(response, "drain", { signal: controller.signal }).catch(() => void 0);
            }
          });
          writeQueue = next.catch(() => void 0);
          return writeQueue;
        };
        const publish = (change) => {
          if (!snapshotSent) {
            queuedChanges.push(change);
            return;
          }
          void write("update", change.sequence, change);
        };
        const offOpc = opc.subscribe((sessionId, board, firstBatch) => {
          if (!snapshotSent) {
            queuedBoards.set(sessionId, { sessionId, ...board, firstBatch: firstBatch || queuedBoards.get(sessionId)?.firstBatch === true });
            return;
          }
          void write("opc", void 0, { sessionId, ...board, firstBatch });
        });
        const offActivity = activity.subscribe((updates) => {
          if (snapshotSent) void write("agent-activity", void 0, updates);
        });
        const offTimeline = activity.subscribeTimeline((events) => {
          if (!snapshotSent) queuedTimeline.push(...events);
          else void write("agent-timeline", void 0, events);
        });
        try {
          subscription = await engine.subscribe(publish);
          if (controller.signal.aborted) return;
          const snapshot = { sequence: subscription.sequence, runs: subscription.runs };
          await write("snapshot", snapshot.sequence, snapshot);
          const boards = await opc.recentBoards();
          await write("opc-snapshot", void 0, boards);
          await write("agent-timeline-snapshot", void 0, activity.timelineSnapshot());
          snapshotSent = true;
          void write("agent-activity", void 0, activity.snapshot());
          if (queuedTimeline.length) void write("agent-timeline", void 0, queuedTimeline.splice(0));
          for (const board of queuedBoards.values()) void write("opc", void 0, board);
          queuedBoards.clear();
          for (const change of queuedChanges.splice(0)) publish(change);
          heartbeat = setInterval(() => {
            if (!controller.signal.aborted && !response.destroyed && !response.writableEnded) response.write(": heartbeat\n\n");
          }, 2e4);
          if (!controller.signal.aborted) {
            await new Promise((resolve) => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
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
          request.off("aborted", abort);
          response.off("close", abort);
          if (!response.destroyed && !response.writableEnded) response.end();
        }
      }
    });
    return () => {
      unregister();
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  });
}
export {
  registerLocalPage,
  registerWorkflowEventStream
};
