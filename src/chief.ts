import OpenAI from "openai";
import { zodResponsesFunction } from "openai/helpers/zod";
import { z } from "zod";
import { chatConfig, meter, reserve } from "./auth.js";
import { plannerPrompt, reviewPrompt } from "./prompts.js";
import { redact, type Store, type Task } from "./store.js";

const part = z.strictObject({
  text: z.string(),
  action: z.enum(["create", "follow", "clarify"]),
  readOnly: z.boolean(),
  criteria: z.array(z.string()),
});
export type Part = z.infer<typeof part>;
const plan = z.strictObject({ parts: z.array(part) });
const evaluation = z.strictObject({ recommendation: z.string() });
async function think<T extends z.ZodObject>(
  db: Store,
  model: string,
  name: string,
  parameters: T,
  instructions: string,
  data: unknown,
  evaluationTask?: Task,
) {
  const { key } = chatConfig("chief");
  const input = redact(JSON.stringify(data));
  const tools = [zodResponsesFunction({ name, parameters })];
  const { date, receipt } = reserve(db, "chief", model, { input, tools, instructions }, 2600);
  const client = new OpenAI({
    apiKey: key,
    fetchOptions: { redirect: "manual" },
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: 30000,
  });
  const response = await client.responses.create({
    model,
    store: false,
    instructions,
    input,
    tools,
    parallel_tool_calls: false,
    tool_choice: { type: "function", name },
    max_output_tokens: 2600,
  });
  if (response.usage) {
    const cost = meter(
      db,
      model,
      response.usage.input_tokens,
      response.usage.output_tokens,
      "chief",
      date,
      receipt,
    );
    if (evaluationTask) evaluationTask.evaluationCost = cost;
  }
  const call = response.output.find((o) => o.type === "function_call");
  if (!call || call.name !== name || response.status !== "completed")
    throw Error("No valid proposal");
  return parameters.parse(JSON.parse(call.arguments));
}
export const readOnly = (s: string) =>
  /read[ -]?only|\b(review|inspect|investigate|research|analy[sz]e|audit|diagnose|without editing|no edits?)\b|(?:don.t|do not|never|no)\b[^.]{0,40}(?:edit|change|modify|write)/i.test(
    s,
  );
export function localParts(s: string): Part[] {
  return s
    .split(
      /(?<=[.!?;])\s+(?=(?:also |for |ask |have |pause |resume |go with |use |tell |cancel |accept |prioritize ))|\n+/i,
    )
    .filter(Boolean)
    .map((text) => ({
      text,
      readOnly: readOnly(text),
      criteria: [text],
      action:
        /\b(?:ask|have|tell|assign|start|new task|investigate|review|implement|build|research|audit|create|fix|debug|test|run)\b/i.test(
          text,
        )
          ? "create"
          : "follow",
    }));
}
export const completionRequest =
  /^(?:please )?(?:remind me|let me know|notify me|ping me) when (?:(?:everything|all (?:the )?(?:tests|checks)) pass(?:es)?|(?:it(?:[’']s| is)|this(?:[’']s| is)|you(?:[’']re| are)) (?:ready|done|finished))[?.!]*$/i;
export const localCommand = (text: string) =>
  /^(?:status|usage|briefing|help|diff|details|pause|resume|cancel|accept|approve|reject|waive|reassign|rule|rules|goal|prioritize|focus|retry|artifact)\b|\b(?:spent|usage|quota|close to (?:its |the )?limit|needs (?:me|my)|working on|accomplish|stuck|least confident|what should i prioritize|current goal|what rules|looks good|focus on)\b/i.test(
    text.trim(),
  );
export async function propose(db: Store, text: string, demo: boolean) {
  const parts = localParts(text);
  if (
    demo ||
    completionRequest.test(text.trim()) ||
    /^(?:get |ask for )?(?:a )?second opinion[?.!]*$/i.test(text.trim()) ||
    !process.env.RELAY_OPENAI_API_KEY ||
    parts.every((p) => localCommand(p.text))
  )
    return parts;
  const projects = db.all("project").map((p) => [p.name, ...p.aliases]);
  const tasks = db
    .all("task")
    .filter((t) => !["canceled", "accepted"].includes(t.state))
    .slice(-20)
    .map((t) => [t.id, t.project, t.state]);
  const model = process.env.RELAY_MODEL || "gpt-4.1-mini";
  const output = await think(
    db,
    (parts.length > 1 || text.length > 300
      ? process.env.RELAY_PLANNING_MODEL
      : process.env.RELAY_ROUTINE_MODEL) || model,
    "route",
    plan,
    plannerPrompt,
    { text, projects, tasks },
  );
  if (output.parts.length > 8 || output.parts.map((p) => p.text).join("") !== text)
    throw Error("Unfaithful split");
  // A proposed split must not turn quoted instructions or negation into authority.
  let offset = 0;
  for (const p of output.parts) {
    if (!p.text.trim() || (offset && !/[.!?;\n]\s*$/.test(text.slice(0, offset))))
      throw Error("Unsafe split");
    offset += p.text.length;
  }
  return output.parts;
}
export async function evaluate(db: Store, t: Task, summary: string) {
  if (!process.env.RELAY_OPENAI_API_KEY) return "";
  const r = await think(
    db,
    process.env.RELAY_EVALUATION_MODEL || process.env.RELAY_MODEL || "gpt-4.1-mini",
    "evaluate",
    evaluation,
    reviewPrompt,
    {
      brief: t.brief.slice(-3),
      criteria: t.criteria,
      summary: summary.slice(0, 2500),
      files: t.files,
      evidence: t.evidence.map(({ check, verdict }) => ({ check, verdict })),
    },
    t,
  );
  return redact(r.recommendation).slice(0, 500);
}
