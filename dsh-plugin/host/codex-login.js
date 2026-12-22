import { randomUUID } from "node:crypto";
function createCodexLogin(issue) {
  let service;
  let current;
  let timer;
  function reset() {
    clearTimeout(timer);
    current?.controller.abort();
    current = void 0;
  }
  async function run(auth, attempt) {
    const { signal } = attempt.controller;
    try {
      const result = await auth.begin({
        key: "llm-pi-ai/openai-codex",
        method: "oauth",
        signal,
        interaction: {
          notify({ url }) {
            if (!url) return;
            const link = new URL(url);
            if (link.origin === "https://auth.openai.com" && link.pathname === "/oauth/authorize") attempt.url = link.href;
            else attempt.controller.abort();
          },
          async prompt(prompt) {
            if (prompt.kind === "select" && prompt.options?.some((option) => option.id === "browser")) return "browser";
            if (prompt.kind !== "text") throw new Error("Unsupported prompt");
            const stop = prompt.signal ? AbortSignal.any([signal, prompt.signal]) : signal;
            stop.throwIfAborted();
            return new Promise((_, reject) => {
              stop.addEventListener("abort", () => reject(stop.reason), { once: true });
            });
          }
        }
      });
      attempt.status = result.status === "authorized" && !await issue("openai-codex") ? "authorized" : "failed";
    } catch {
      attempt.status = "failed";
    } finally {
      delete attempt.url;
    }
  }
  return {
    bind(auth) {
      service = auth;
      return () => {
        reset();
        service = void 0;
      };
    },
    async dispatch(action, input) {
      if (action === "start") {
        if (!service) return { status: "failed" };
        if (current?.status === "pending") return { status: "busy" };
        reset();
        current = { id: randomUUID(), controller: new AbortController(), status: "pending" };
        timer = setTimeout(reset, 3e5);
        void run(service, current);
      } else if (!current || current.id !== input?.id) {
        return { status: "failed" };
      } else if (action === "cancel") {
        reset();
        return { status: "cancelled" };
      } else if (action !== "poll") return { status: "failed" };
      const { id, status, url } = current;
      return { id, status, url };
    }
  };
}
export {
  createCodexLogin
};
