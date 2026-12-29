import { join } from "node:path";

// The pilot starts with a private profile even when an existing shell exports API keys.
export function pilotEnvironment(home, env) {
  const clean = {};
  for (const key of [
    "PATH",
    "USER",
    "LOGNAME",
    "LANG",
    "TMPDIR",
    "HTTPS_PROXY",
    "NODE_EXTRA_CA_CERTS",
  ])
    if (env[key]) clean[key] = env[key];
  return {
    ...clean,
    HOME: home,
    RELAY_HOME: join(home, ".relay-pilot"),
    RELAY_PILOT: "1",
    RELAY_MODE: "awake",
    RELAY_CODEX_MODE: "subscription",
    RELAY_CLAUDE_MODE: "subscription",
    RELAY_DAILY_USD: "0",
    RELAY_CHAT_APIS: "off",
    RELAY_KEYCHAIN: "0",
    RELAY_OPENAI_API_KEY: "",
    RELAY_ANTHROPIC_API_KEY: "",
    RELAY_CHATGPT_API_KEY: "",
    RELAY_CLAUDE_CHAT_API_KEY: "",
    RELAY_GEMINI_API_KEY: "",
  };
}
