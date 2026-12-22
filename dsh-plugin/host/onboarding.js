import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { cliLogin } from "./provider-auth.js";
import { listNativeModels } from "./native-agent.js";
const entries = [
  { id: "codex", name: "Codex", command: "codex", bundle: "@deepseek-ai/dsh-subagent-codex", provider: "openai-codex" },
  { id: "claude-code", name: "Claude Code", command: "claude", bundle: "@deepseek-ai/dsh-subagent-claude-code", provider: "anthropic" }
];
async function localCommandExists(command) {
  const windows = process.platform === "win32";
  const suffixes = windows ? [".exe", ".cmd", ".bat", ".com"] : [""];
  const paths = (process.env.PATH ?? "").split(delimiter).map((path) => path.replace(/^"|"$/g, "")).filter((path) => isAbsolute(path));
  for (const path of paths) {
    for (const suffix of suffixes) {
      try {
        await access(join(path, command + suffix), windows ? constants.R_OK : constants.X_OK);
        return true;
      } catch {
      }
    }
  }
  return false;
}
function entryState(bundle) {
  if (!bundle?.official) return "unavailable";
  if (bundle.error) return "error";
  if (bundle.availability === "missing") return bundle.installTarget ? "missing" : "unavailable";
  return bundle.enabled ? "enabled" : "disabled";
}
function createOnboarding(options) {
  let change;
  async function inspect(signal) {
    const manager = options.manager();
    const [bundles, commands] = await Promise.all([
      manager?.listBundles() ?? [],
      Promise.all(entries.map((entry) => (options.commandExists ?? localCommandExists)(entry.command)))
    ]);
    const providers = options.llm.listProviders();
    const byName = new Map(bundles.map((bundle) => [bundle.name, bundle]));
    return Promise.all(entries.map(async ({ id, name, bundle, provider, command }, index) => ({
      id,
      name,
      bundle,
      provider,
      cli: commands[index],
      cliLogin: commands[index] ? await cliLogin(command, signal) : void 0,
      providerIssue: await options.providerIssue(provider),
      plugin: entryState(byName.get(bundle)),
      installedVersion: byName.get(bundle)?.version,
      targetVersion: byName.get(bundle)?.installTarget?.version,
      providerName: providers.find((item) => item.id === provider)?.name
    })));
  }
  async function install(selected, signal) {
    const manager = options.manager();
    if (!manager) throw new Error("\u5F53\u524D DSH \u672A\u63D0\u4F9B\u63D2\u4EF6\u7BA1\u7406\u670D\u52A1");
    const results = [];
    for (const entry of selected) {
      signal.throwIfAborted();
      try {
        const bundle = (await manager.listBundles()).find(({ name }) => name === entry.bundle);
        signal.throwIfAborted();
        const state = entryState(bundle);
        if (state === "enabled") {
          results.push({ id: entry.id, status: "enabled" });
          continue;
        }
        const target = bundle?.installTarget;
        let result;
        if (state === "missing" && target) {
          result = await manager.installBundle(target.spec, {
            enabled: true,
            saveExact: true,
            expected: { name: entry.bundle, version: target.version }
          });
        } else if (state === "disabled") {
          result = await manager.setBundleEnabled(entry.bundle, true);
        } else {
          results.push({ id: entry.id, status: "error", detail: bundle?.error?.code ?? "\u5B98\u65B9\u63D2\u4EF6\u5B89\u88C5\u76EE\u6807\u4E0D\u53EF\u7528" });
          continue;
        }
        const status = result.pendingBuilds?.length ? "approval" : result.application === "applied" ? "enabled" : result.application === "restart-required" ? "restart" : "error";
        results.push({ id: entry.id, status, detail: result.error?.code });
      } catch (error) {
        signal.throwIfAborted();
        results.push({ id: entry.id, status: "error", detail: error instanceof Error ? error.message : "\u5B89\u88C5\u5931\u8D25" });
      }
    }
    return results;
  }
  async function dispatch(action, raw, signal) {
    signal.throwIfAborted();
    if (action === "needsSetup") {
      const bundles = await options.manager()?.listBundles({ names: entries.map((entry) => entry.bundle) });
      return entries.some(({ bundle }) => {
        const state = entryState(bundles?.find((item) => item.name === bundle));
        return state === "missing" || state === "disabled" || state === "error";
      });
    }
    if (action === "inspect") return inspect(signal);
    if (action === "providerStatus" && raw && typeof raw === "object" && "provider" in raw && typeof raw.provider === "string") {
      return { issue: await options.providerIssue(raw.provider) };
    }
    if (!raw || typeof raw !== "object") throw new Error("\u5F15\u5BFC\u64CD\u4F5C\u7F3A\u5C11\u53C2\u6570");
    if (action === "models" && "provider" in raw) {
      const selected = entries.find((entry) => entry.provider === raw.provider);
      if (!selected || !options.llm.listProviders().some(({ id }) => id === selected.provider)) {
        throw new Error("\u8BF7\u5148\u5728 DSH \u6A21\u578B\u8BBE\u7F6E\u4E2D\u914D\u7F6E\u8BE5\u63D0\u4F9B\u5546");
      }
      return listNativeModels(options.llm, selected.provider, signal);
    }
    if (action === "install" && "confirmed" in raw && raw.confirmed === true && "ids" in raw && Array.isArray(raw.ids)) {
      const ids = raw.ids;
      const selected = entries.filter((entry) => ids.includes(entry.id));
      if (!selected.length || selected.length !== new Set(ids).size) throw new Error("\u8BF7\u9009\u62E9\u5B98\u65B9\u5B50\u667A\u80FD\u4F53\u63D2\u4EF6");
      if (change) throw new Error("\u5B98\u65B9\u63D2\u4EF6\u6B63\u5728\u5B89\u88C5");
      change = install(selected, signal).finally(() => {
        change = void 0;
      });
      return change;
    }
    throw new Error("\u672A\u77E5\u7684\u9996\u6B21\u5F15\u5BFC\u64CD\u4F5C");
  }
  return { dispatch };
}
export {
  createOnboarding
};
