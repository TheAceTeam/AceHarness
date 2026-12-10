import { execFile } from "node:child_process";
import { loginFailureCodes, providerLoginIssue } from "../shared/provider-auth.js";
const messages = {
  codexMissing: "Sign in to ChatGPT for OpenAI Codex in DSH Settings \u2192 Models.",
  anthropicMissing: "Configure Anthropic credentials in DSH Settings \u2192 Models."
};
function createProviderAuth(services) {
  async function issue(provider) {
    const missing = providerLoginIssue(provider);
    if (!missing) return;
    const credentials = services.credentials();
    if (!credentials) return;
    const config = services.settings()?.describe({ redactSecrets: true }).find(({ ns }) => ns === "llm-pi-ai")?.value;
    const profile = config?.providers?.[provider];
    if (profile?.apiKeyEnv) return (await credentials.describe(profile.apiKeyEnv)).configured ? void 0 : missing;
    if ((await credentials.describeRecord("llm-pi-ai/" + provider)).configured) return;
    if (provider === "anthropic") {
      if (profile?.baseURL && profile.baseURL !== "https://api.anthropic.com") return;
      const refs = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_SERVICE_ACCOUNT_ID"];
      if ((await Promise.all(refs.map((ref) => credentials.describe(ref)))).some(({ configured }) => configured)) return;
    }
    return missing;
  }
  async function inspect(provider) {
    try {
      return await issue(provider);
    } catch {
      return void 0;
    }
  }
  return {
    issue: inspect,
    async check(provider) {
      const missing = await inspect(provider);
      if (missing) throw new Error(messages[missing]);
    },
    async *stream(provider, signal, next) {
      const login = providerLoginIssue(provider);
      for await (const chunk of next()) {
        const failure = chunk.type === "finish" && chunk.reason?.kind === "error" ? chunk.reason.failure : void 0;
        if (login && !signal?.aborted && failure && (failure.status === 401 || failure.code === "AUTH" || failure.code === "MISSING_CREDENTIAL" || failure.code === "INVALID_CREDENTIAL" || failure.message === `Provider is not configured: ${provider}`)) {
          yield { ...chunk, reason: { kind: "error", failure: {
            code: loginFailureCodes[login],
            message: messages[login],
            ...failure.status === void 0 ? {} : { status: failure.status }
          } } };
          continue;
        }
        yield chunk;
      }
    }
  };
}
function cliLogin(command, signal) {
  if (process.platform === "win32") return Promise.resolve("unknown");
  const args = command === "codex" ? ["login", "status"] : ["auth", "status", "--json"];
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 3e3, maxBuffer: 32768, signal }, (error, stdout, stderr) => {
      if (command === "claude") {
        try {
          const { loggedIn } = JSON.parse(stdout);
          if (typeof loggedIn === "boolean") {
            resolve(loggedIn ? "ready" : "missing");
            return;
          }
        } catch {
        }
      } else {
        if (/not logged in/i.test(stdout + stderr)) {
          resolve("missing");
          return;
        }
        if (!error) {
          resolve("ready");
          return;
        }
      }
      resolve("unknown");
    });
  });
}
function authToolIssue(name, signal) {
  if (name === "subagent_codex") {
    return cliLogin("codex", signal).then((status) => status === "missing" ? "Codex CLI is signed out. Run codex login in a terminal and retry." : void 0);
  }
  if (name === "subagent_claude_code") {
    return cliLogin("claude", signal).then((status) => status === "missing" ? "Claude Code is signed out. Run claude auth login in a terminal and retry." : void 0);
  }
}
export {
  authToolIssue,
  cliLogin,
  createProviderAuth
};
