// Optional public HTTPS bridge. It has no access to client secrets or tokens.
export function slackReturn(url: URL) {
  const state = url.searchParams.get("state") || "";
  const port = Number(state.split(".")[0]);
  const code = url.searchParams.get("code") || "";
  if (
    !/^\d{4,5}\.[a-f0-9]{64}$/.test(state) ||
    port < 1024 ||
    port > 65535 ||
    !/^[\w.-]{1,1024}$/.test(code)
  )
    return new Response("Return to Relay and retry Slack setup.", { status: 400 });
  return new Response(null, {
    status: 302,
    headers: {
      Location: `http://127.0.0.1:${port}/slack/finish?${new URLSearchParams({ state, code })}`,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}
