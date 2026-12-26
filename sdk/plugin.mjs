// One local request per invocation. No workspace access is required by the protocol.
export async function definePlugin(handler) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 30000) throw Error("Oversized request");
  }
  const request = JSON.parse(raw);
  if (
    request.version !== 1 ||
    typeof request.prompt !== "string" ||
    !request.prompt ||
    request.prompt.length > 4000
  )
    throw Error("Expected Relay protocol v1");
  const text = await handler(request.prompt);
  if (typeof text !== "string" || !text.trim() || text.length > 12000)
    throw Error("Return 1–12000 characters");
  process.stdout.write(JSON.stringify({ version: 1, text }));
}
