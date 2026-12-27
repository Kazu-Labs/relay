// Standalone Relay plugin. Read one JSON request and emit one JSON response.
import { readFileSync } from "node:fs";

const { version, prompt } = JSON.parse(readFileSync(0, "utf8"));
if (version !== 1 || typeof prompt !== "string") throw Error("Invalid request");
const words = prompt.match(/\S+/gu)?.length ?? 0;
console.log(JSON.stringify({ text: `${words} words · ${Array.from(prompt).length} characters` }));
