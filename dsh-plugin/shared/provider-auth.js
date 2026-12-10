const providerLoginIssues = {
  "openai-codex": "codexMissing",
  anthropic: "anthropicMissing"
};
const loginFailureCodes = {
  codexMissing: "ACEFLOW_CODEX_AUTH",
  anthropicMissing: "ACEFLOW_ANTHROPIC_AUTH"
};
function providerLoginIssue(provider) {
  if (provider === "openai-codex" || provider === "anthropic") return providerLoginIssues[provider];
}
export {
  loginFailureCodes,
  providerLoginIssue,
  providerLoginIssues
};
