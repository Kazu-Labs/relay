import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hooks } from "./agent.js";
import type { Store } from "./store.js";

export async function bridge(db: Store, t: { id: string }, h: Hooks) {
  const cwd = join(db.root, "sessions", t.id);
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const root = mkdtempSync("/tmp/relay-mcp-");
  const path = join(root, "tool.sock");
  const connections = new Set<Socket>();
  const server = createServer((socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(110000, () => socket.destroy());
    let input = "";
    socket.setEncoding("utf8");
    const receive = async (chunk: string) => {
      input += chunk;
      if (input.length > 200000) {
        socket.destroy();
        return;
      }
      if (!input.includes("\n")) return;
      socket.off("data", receive);
      try {
        socket.end(JSON.stringify(await h.shell(JSON.parse(input))));
      } catch {
        socket.end(
          JSON.stringify({ code: 125, output: "Terminal command rejected or unavailable." }),
        );
      }
    };
    socket.on("data", receive);
  });
  server.listen(path);
  await once(server, "listening");
  return {
    cwd,
    config: JSON.stringify({
      mcpServers: {
        relay: {
          type: "stdio",
          command: process.execPath,
          args: [fileURLToPath(new URL("../runner/bridge.mjs", import.meta.url)), path],
        },
      },
    }),
    close() {
      for (const socket of connections) socket.destroy();
      server.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
