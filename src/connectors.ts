import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { imageId, runnerImage, shell } from "./sandbox.js";
import { redact, type Store } from "./store.js";
import { fingerprint } from "./workspace.js";

const providers = ["vercel", "figma", "linear", "notion", "calendar", "sentry", "posthog"] as const;
const setup = z.object({
  provider: z.enum(providers),
  resource: z.string().regex(/^[\w@-][\w.@-]{0,149}$/),
  project: z.string(),
});
type Connection = z.infer<typeof setup>;
const scopes = {
  vercel: "Recent deployment states for a project ID",
  figma: "File name, top-level pages and modification time for a file key",
  linear: "Open issues for a team key",
  notion: "Top-level text blocks for a page ID",
  calendar: "Next events on a calendar ID, including primary",
  sentry: "Unresolved errors in an organization slug",
  posthog: "Recent insights for a US Cloud project ID",
};
const credential = (provider: string) => `RELAY_${provider.toUpperCase()}_TOKEN`;
function tokenFor(provider: string) {
  const token = process.env[credential(provider)]?.trim();
  if (
    !token ||
    [
      "RELAY_OPENAI_API_KEY",
      "RELAY_ANTHROPIC_API_KEY",
      "RELAY_GITHUB_TOKEN",
      "RELAY_CLOUD_TOKEN",
      "RELAY_CHATGPT_API_KEY",
      "RELAY_CLAUDE_CHAT_API_KEY",
      "RELAY_GEMINI_API_KEY",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "SLACK_BOT_TOKEN",
      "SLACK_APP_TOKEN",
      ...providers.filter((p) => p !== provider).map(credential),
    ].some((k) => process.env[k]?.trim() === token)
  )
    return;
  return token;
}
export function catalog(db: Store) {
  return providers.map((provider) => ({
    provider,
    permission: scopes[provider],
    variable: credential(provider),
    configured: !!tokenFor(provider),
    connections: db.all("connection").filter((c) => c.provider === provider),
  }));
}
export function bindSource(db: Store, input: unknown, remove = false) {
  const c = setup.parse(input);
  if (
    !remove &&
    (redact(c.resource) !== c.resource ||
      providers.some((p) => process.env[credential(p)] === c.resource))
  )
    throw Error("Enter a resource ID, never a token.");
  if (!db.get("project", c.project) || db.meta("halt") || db.meta("revoked"))
    throw Error("Check the project and profile.");
  const id = `${c.project}:${c.provider}`;
  return db.tx(() => {
    if (remove) {
      db.db.prepare("DELETE FROM records WHERE kind='connection' AND id=?").run(id);
    } else db.put("connection", id, c);
    db.log(remove ? "source-removed" : "source-connected", c.project, { provider: c.provider });
    return remove
      ? "Disconnected. Revoke the credential separately."
      : `Connected · send read ${c.provider} ${c.project} in Slack to retrieve a summary.`;
  });
}
export type Source = Connection;
function api(c: Connection, token: string) {
  const id = encodeURIComponent(c.resource);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  let url = "",
    body: string | undefined;
  switch (c.provider) {
    case "vercel":
      url = `https://api.vercel.com/v6/deployments?projectId=${id}&limit=5`;
      break;
    case "figma":
      url = `https://api.figma.com/v1/files/${id}?depth=1`;
      delete headers.Authorization;
      headers["X-Figma-Token"] = token;
      break;
    case "linear":
      url = "https://api.linear.app/graphql";
      headers.Authorization = token;
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({
        query:
          'query Relay($team: String!){issues(first: 5,filter:{team:{key:{eq:$team}},state:{type:{nin:["completed","canceled"]}}}){nodes{identifier title state{name}}}}',
        variables: { team: c.resource },
      });
      break;
    case "notion":
      url = `https://api.notion.com/v1/blocks/${id}/children?page_size=10`;
      headers["Notion-Version"] = "2025-09-03";
      break;
    case "calendar":
      url = `https://www.googleapis.com/calendar/v3/calendars/${id}/events?singleEvents=true&orderBy=startTime&maxResults=5&timeMin=${encodeURIComponent(new Date().toISOString())}`;
      break;
    case "sentry":
      url = `https://sentry.io/api/0/organizations/${id}/issues/?query=is%3Aunresolved&limit=5`;
      break;
    case "posthog":
      url = `https://us.posthog.com/api/projects/${id}/insights/?limit=5`;
      break;
  }
  return { url, body, headers };
}
const str = z.string().nullish();
function extract(p: Connection["provider"], payload: unknown) {
  switch (p) {
    case "vercel":
      return z
        .object({ deployments: z.array(z.object({ name: str, state: str, readyState: str })) })
        .parse(payload)
        .deployments.map((d) => [d.name, d.state ?? d.readyState]);
    case "figma": {
      const d = z
        .object({
          name: str,
          lastModified: str,
          document: z.object({ children: z.array(z.object({ name: str })) }),
        })
        .parse(payload);
      return [[d.name, d.lastModified], ...d.document.children.map((x) => [x.name])];
    }
    case "linear":
      return z
        .object({
          data: z.object({
            issues: z.object({
              nodes: z.array(
                z.object({ identifier: str, title: str, state: z.object({ name: str }) }),
              ),
            }),
          }),
        })
        .parse(payload)
        .data.issues.nodes.map((i) => [i.identifier, i.title, i.state.name]);
    case "notion":
      return z
        .object({ results: z.array(z.object({ type: z.string() }).passthrough()) })
        .parse(payload)
        .results.map((r) => [
          r.type,
          z
            .object({ rich_text: z.array(z.object({ plain_text: str })) })
            .safeParse(r[r.type])
            .data?.rich_text.map((x) => x.plain_text)
            .join(""),
        ]);
    case "calendar":
      return z
        .object({
          items: z.array(z.object({ summary: str, start: z.object({ dateTime: str, date: str }) })),
        })
        .parse(payload)
        .items.map((x) => [x.start.dateTime ?? x.start.date, x.summary]);
    case "sentry":
      return z
        .array(z.object({ shortId: str, title: str, count: str }))
        .parse(payload)
        .map((x) => [x.shortId, x.title, x.count]);
    case "posthog":
      return z
        .object({
          results: z.array(z.object({ name: str, last_modified_at: str, description: str })),
        })
        .parse(payload)
        .results.map((x) => [x.name, x.description, x.last_modified_at]);
  }
}
export async function readSource(db: Store, text: string, request = fetch) {
  const [, provider, project] = /^read ([a-z]+) ([a-z0-9-]+)$/.exec(text) ?? [];
  const id = `${project}:${provider}`;
  const c = setup.safeParse(db.get("connection", id)).data;
  if (
    !c ||
    c.project !== project ||
    c.provider !== provider ||
    db.get("project", c.project)?.paused !== false ||
    db.meta("halt") ||
    db.meta("revoked")
  )
    return "Choose an active connection under Setup. Send read PROVIDER PROJECT.";
  const token = tokenFor(c.provider);
  if (!token) return `Configure ${credential(c.provider)} locally and restart Relay.`;
  const { url, body, headers } = api(c, token);
  const response = await request(url, {
    method: body ? "POST" : "GET",
    body,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok || !response.body) throw Error("Provider unavailable.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 1000000) throw Error("Response too large.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const result = extract(c.provider, JSON.parse(Buffer.concat(chunks).toString()))
    .slice(0, 6)
    .map((line) =>
      line
        .filter(Boolean)
        .join(" · ")
        .replaceAll(token, "[redacted]")
        .replace(/\s+/g, " ")
        .slice(0, 300),
    )
    .join("\n");
  if (
    JSON.stringify(db.get("connection", id)) !== JSON.stringify(c) ||
    db.get("project", project)?.paused !== false ||
    db.meta("revoked") ||
    db.meta("halt")
  )
    throw Error("Connection changed.");
  return `${provider} · ${project} · read only\n${redact(result.replaceAll(token, "[redacted]")) || "No items."}`;
}

const pluginName = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export function installPlugin(db: Store, name: string, path: string, confirm?: string) {
  pluginName.parse(name);
  const file = lstatSync(path);
  if (!file.isFile() || !path.endsWith(".mjs") || file.size > 100000)
    throw Error("Choose a standalone .mjs file under 100 KB.");
  const source = readFileSync(path, "utf8");
  const hash = fingerprint(source);
  if (!confirm)
    return `${name} · ${file.size} bytes · offline Docker · receives only your prompt through stdin. No network or repository access. Review the file, then repeat with --confirm ${hash}`;
  if (hash !== confirm || db.meta("revoked") || db.meta("halt"))
    throw Error("File changed or profile locked.");
  return db.tx(() => {
    db.put("plugin", name, { name, hash, source });
    db.log("plugin-installed", name, { hash });
    return `Installed ${name}. Send ask sandbox ${name} | your question.`;
  });
}
export function removePlugin(db: Store, name: string) {
  pluginName.parse(name);
  db.tx(() => {
    db.db.prepare("DELETE FROM records WHERE kind='plugin' AND id=?").run(name);
    db.log("plugin-removed", name);
  });
}
export async function runPlugin(db: Store, name: string, prompt: string) {
  const plugin = db.get("plugin", pluginName.parse(name));
  if (!plugin || fingerprint(plugin.source) !== plugin.hash) throw Error("Reinstall this plugin.");
  const dir = mkdtempSync(join(tmpdir(), "relay-module-"));
  try {
    writeFileSync(join(dir, "plugin.mjs"), plugin.source);
    writeFileSync(join(dir, "input.json"), JSON.stringify({ version: 1, prompt }));
    const result = await shell(
      await imageId(runnerImage),
      dir,
      false,
      "node /work/plugin.mjs < /work/input.json",
      AbortSignal.timeout(30000),
    );
    if (result.code || db.get("plugin", name)?.hash !== plugin.hash)
      throw Error("Plugin unavailable.");
    return z.object({ text: z.string().max(12000) }).parse(JSON.parse(result.output)).text;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
