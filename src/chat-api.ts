import OpenAI from "openai";
import { z } from "zod";
import { Capacity, chatConfig, meter, reserve } from "./auth.js";
import type { Conversation, Turn } from "./conversations.js";
import type { Journal as Store } from "./journal.js";

export type ChatLine = { role: "assistant" | "user"; content: string };
export async function apiChat(db: Store, c: Conversation, t: Turn, signal: AbortSignal) {
  const provider = c.provider;
  if (provider !== "chatgpt" && provider !== "claude" && provider !== "chief")
    throw Error("Wrong provider");
  const { key, model } = chatConfig(provider);
  const messages: ChatLine[] = [...(c.history ?? [])];
  for (const turn of db.all("turn"))
    if (turn.conversation === c.id && turn.state === "done" && turn.answer)
      messages.push(
        { role: "user", content: turn.text },
        { role: "assistant", content: turn.answer },
      );
  // Keep a bounded, coherent suffix, without splitting an individual message.
  let size = t.text.length,
    start = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    size += messages[i].content.length;
    if (size > 48000) break;
    if (messages[i].role === "user") start = i;
  }
  const input: ChatLine[] = [...messages.slice(start), { role: "user", content: t.text }];
  const { date: today, receipt } = reserve(db, provider, model, input, 3000);
  const opts = {
    apiKey: key,
    maxRetries: 0,
    timeout: 90000,
    fetchOptions: { redirect: "manual" as const },
  };
  try {
    let answer: string;
    if (provider !== "claude") {
      const client = new OpenAI({ ...opts, baseURL: "https://api.openai.com/v1" });
      const response = await client.responses.create(
        {
          model,
          store: false,
          instructions:
            provider === "chief"
              ? "You are Relay, the owner’s Chief of Staff. Help prioritize, reason and draft plans. This conversation has no tools or live access to the Mac. Never claim to have performed an action."
              : undefined,
          input,
          max_output_tokens: 3000,
        },
        { signal },
      );
      if (response.usage)
        meter(
          db,
          model,
          response.usage.input_tokens,
          response.usage.output_tokens,
          provider,
          today,
          receipt,
        );
      if (response.status !== "completed") throw Error("Incomplete");
      answer = response.output_text;
    } else {
      // Only Messages is needed. Do not load a second SDK or its webhook dependencies.
      const request = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model, max_tokens: 3000, messages: input }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(opts.timeout)]),
      });
      if (!request.ok)
        throw Object.assign(Error("Claude API unavailable"), { status: request.status });
      const response = z
        .object({
          usage: z.object({
            input_tokens: z.number().int().nonnegative(),
            output_tokens: z.number().int().nonnegative(),
          }),
          stop_reason: z.string().nullable(),
          content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
        })
        .parse(await request.json());
      const u = response.usage;
      if (u) meter(db, model, u.input_tokens, u.output_tokens, provider, today, receipt);
      if (response.stop_reason !== "end_turn" && response.stop_reason !== "stop_sequence")
        throw Error("Incomplete");
      answer = response.content
        .flatMap((b) => (b.type === "text" && b.text ? [b.text] : []))
        .join("\n");
    }
    if (!answer.trim()) throw Error("No text");
    return { answer, trimmed: start > 0, model };
  } catch (e) {
    if ((e as { status?: number }).status === 429)
      throw new Capacity("API rate or credit limit reached");
    throw Error("API result unavailable");
  }
}
