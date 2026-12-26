import { randomBytes } from "node:crypto";
import { z } from "zod";
import { slackAccount } from "./onboarding.js";

const config = z.object({
  client: z
    .string()
    .regex(/^\d+\.\d+$/)
    .max(100),
  secret: z.string().regex(/^[\w-]{12,200}$/),
  app: z
    .string()
    .regex(/^xapp-\d+-A[A-Z0-9]+-[\w-]+$/)
    .max(500),
  redirect: z
    .url()
    .max(500)
    .refine((s) => {
      try {
        const u = new URL(s);
        return (
          u.protocol === "https:" &&
          !u.username &&
          !u.password &&
          u.pathname === "/slack/oauth/return" &&
          !u.search &&
          !u.hash
        );
      } catch {
        return false;
      }
    }),
});
export function oauthConfigured() {
  return config.safeParse(credentials({})).success;
}
function credentials(input: unknown) {
  const fields = z
    .object({
      client: z.string().optional(),
      secret: z.string().optional(),
      app: z.string().optional(),
      redirect: z.string().optional(),
    })
    .parse(input);
  return {
    client: fields.client || process.env.RELAY_SLACK_CLIENT_ID,
    secret: fields.secret || process.env.RELAY_SLACK_CLIENT_SECRET,
    app: fields.app || process.env.SLACK_APP_TOKEN,
    redirect: fields.redirect || process.env.RELAY_SLACK_REDIRECT_URI,
  };
}
// Only the dashboard that initiated this installation can redeem the nonce.
export class SlackInstall {
  private pending?: z.infer<typeof config> & { state: string; expires: number };
  private busy = false;
  begin(input: unknown, port: number) {
    if (this.busy) throw Error("Slack verification in progress.");
    const c = config.parse(credentials(input));
    const state = `${port}.${randomBytes(32).toString("hex")}`;
    this.pending = { ...c, state, expires: Date.now() + 600000 };
    return (
      "https://slack.com/oauth/v2/authorize?" +
      new URLSearchParams({
        client_id: c.client,
        scope: "chat:write,im:history",
        redirect_uri: c.redirect,
        state,
      })
    );
  }
  async finish(params: URLSearchParams, request = fetch) {
    const p = this.pending;
    if (!p || p.state !== params.get("state") || p.expires <= Date.now())
      throw Error("Invalid Slack return.");
    this.pending = undefined;
    this.busy = true;
    try {
      const code = z
        .string()
        .regex(/^[\w.-]{1,1024}$/)
        .parse(params.get("code"));
      const r = await request("https://slack.com/api/oauth.v2.access", {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Basic ${Buffer.from(`${p.client}:${p.secret}`).toString("base64")}`,
        },
        body: new URLSearchParams({ code, redirect_uri: p.redirect }),
        signal: AbortSignal.timeout(12000),
      });
      const result = await r.json();
      if (
        !r.ok ||
        !result.ok ||
        result.app_id !== p.app.split("-")[2] ||
        result.refresh_token ||
        !["chat:write", "im:history"].every((s) => result.scope?.split(",").includes(s))
      )
        throw Error();
      return await slackAccount(
        { SLACK_APP_TOKEN: p.app, SLACK_BOT_TOKEN: result.access_token },
        request,
      );
    } catch {
      throw Error("Slack installation failed. Verify the app, scopes and redirect URL.");
    } finally {
      this.busy = false;
    }
  }
}
