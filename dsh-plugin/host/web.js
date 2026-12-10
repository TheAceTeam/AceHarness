import { once } from "node:events";
import { errorMessage, MAX_BODY } from "../shared/types.js";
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
      const origin = server.getOrigin();
      if (request.method !== "POST" || request.headers.origin !== origin || request.headers.host !== new URL(origin).host || request.headers["sec-fetch-site"] !== "same-origin" || !request.headers["content-type"]?.startsWith("application/json")) {
        respond(403, { error: "\u8BF7\u4ECE\u672C\u673A DSH \u9875\u9762\u8BBF\u95EE AceFlow" });
        return;
      }
      const rejection = ctx.connection.requestRejection(request);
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
        const origin = server.getOrigin();
        if (request.method !== "GET" || request.headers.origin !== void 0 && request.headers.origin !== origin || request.headers.host !== new URL(origin).host || request.headers["sec-fetch-site"] !== "same-origin" || !request.headers.accept?.includes("text/event-stream")) {
          response.writeHead(403, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: "\u8BF7\u4ECE\u672C\u673A DSH \u9875\u9762\u8BBF\u95EE AceFlow" }));
          return;
        }
        const rejection = ctx.connection.requestRejection(request);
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
        try {
          subscription = await engine.subscribe(publish);
          if (controller.signal.aborted) return;
          const snapshot = { sequence: subscription.sequence, runs: subscription.runs };
          await write("snapshot", snapshot.sequence, snapshot);
          const boards = await opc.recentBoards();
          await write("opc-snapshot", void 0, boards);
          snapshotSent = true;
          void write("agent-activity", void 0, activity.snapshot());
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
