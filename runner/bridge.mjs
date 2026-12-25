// Stdio MCP facade. Only the parent owns Docker, policy, paths and command lifecycle.
import { createConnection } from "node:net";
import { createInterface } from "node:readline";

const send = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
const requests = createInterface({ input: process.stdin });
for await (const line of requests) {
  const { id, method, params } = JSON.parse(line);
  if (id == null) continue;
  if (method === "initialize")
    send(id, {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "relay", version: "1.0.0" },
    });
  else if (method === "ping") send(id, {});
  else if (method === "tools/list")
    send(id, {
      tools: [
        {
          name: "shell",
          description:
            "Execute a shell command in the isolated project and return exit code and output. Project files persist.",
          inputSchema: {
            type: "object",
            properties: { command: { type: "string" } },
            required: ["command"],
            additionalProperties: false,
          },
        },
      ],
    });
  else if (method === "tools/call" && params?.name === "shell") {
    try {
      const socket = createConnection(process.argv[2]);
      socket.setEncoding("utf8");
      socket.write(`${JSON.stringify(params.arguments)}\n`);
      let text = "";
      for await (const chunk of socket) text += chunk;
      if (!text) throw Error("Disconnected");
      send(id, { content: [{ type: "text", text }] });
    } catch {
      send(id, { isError: true, content: [{ type: "text", text: "Relay terminal unavailable." }] });
    }
  } else
    console.log(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "Unsupported request" },
      }),
    );
}
