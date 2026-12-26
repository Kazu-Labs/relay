import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { type Owner, redact, type Store, uid } from "./store.js";

const run = promisify(execFile);
type AudioEvent = {
  channel: string;
  channel_type?: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  thread_ts?: string;
  files?: unknown[];
};
export function audioSource(db: Store, team: string, e: AudioEvent) {
  const o = db.meta<Owner>("owner");
  if (
    !o ||
    db.meta("revoked") ||
    db.meta("halt") ||
    process.env.RELAY_VOICE !== "1" ||
    e.subtype !== "file_share" ||
    e.thread_ts ||
    e.bot_id ||
    e.channel_type !== "im" ||
    team !== o.team ||
    o.user !== e.user ||
    o.channel !== e.channel ||
    e.files?.length !== 1
  )
    return;
  const f = e.files[0] as {
    mimetype?: string;
    url_private_download?: string;
    size?: number;
    user?: string;
  };
  if (
    f.user !== o.user ||
    !f.mimetype?.startsWith("audio/") ||
    !f.size ||
    f.size > 12000000 ||
    !f.url_private_download
  )
    return;
  try {
    const url = new URL(f.url_private_download);
    if (
      url.origin === "https://files.slack.com" &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith("/files-pri/")
    )
      return url;
  } catch {}
}
export async function transcribe(url: URL) {
  const model = process.env.RELAY_WHISPER_MODEL;
  if (
    !model ||
    !isAbsolute(model) ||
    url.origin !== "https://files.slack.com" ||
    !process.env.SLACK_BOT_TOKEN
  )
    throw Error("Local voice setup incomplete");
  const response = await fetch(url, {
    redirect: "error",
    headers: { Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || !response.body) throw Error("Cannot fetch audio.");
  const buffers: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 12000000) throw Error("Clip too large.");
    buffers.push(chunk);
  }
  const path = mkdtempSync(join(tmpdir(), "relay-voice-"));
  const opts = {
    cwd: path,
    timeout: 90000,
    maxBuffer: 200000,
    env: { PATH: process.env.PATH, HOME: path },
  };
  try {
    writeFileSync(join(path, "clip"), Buffer.concat(buffers), { mode: 0o600 });
    await run(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,mp3,ogg,wav,matroska,webm,aac",
        "-i",
        "clip",
        "-t",
        "120",
        "-vn",
        "-ar",
        "16000",
        "-ac",
        "1",
        "voice.wav",
      ],
      opts,
    );
    const { stdout } = await run(
      "whisper-cli",
      ["-m", model, "-f", "voice.wav", "-nt", "-np"],
      opts,
    );
    return redact(stdout.trim()).slice(0, 1600);
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
}
export async function voice(
  db: Store,
  team: string,
  id: string,
  e: AudioEvent,
  decode = transcribe,
) {
  const url = audioSource(db, team, e);
  if (!url) return false;
  const epoch = db.meta("halt-epoch");
  if (
    !db.tx(() => {
      if (db.meta(`voice-event:${id}`)) return false;
      db.put("meta", `voice-event:${id}`, true);
      return true;
    })
  )
    return true;
  try {
    const text = await decode(url);
    db.tx(() => {
      if (db.meta("halt-epoch") !== epoch || db.meta("halt")) return;
      if (!text || text.includes("[redacted]")) {
        db.notify("Check transcription locally and send a non-sensitive prompt.");
        return;
      }
      const code = uid().replaceAll("-", "").slice(0, 12);
      db.put("meta", `voice:${code}`, { text, expires: Date.now() + 300000 });
      db.notify(
        `Voice transcript · first two minutes, up to 1600 characters\n${text}\nNo action taken. Send “voice codex ${code}” or “voice claude-code ${code}” within five minutes for a new subscription chat. For project work send the reviewed text yourself.`,
      );
    });
  } catch {
    db.notify(
      "Voice transcription failed. Check files:read, local ffmpeg, whisper-cli and RELAY_WHISPER_MODEL.",
    );
  }
  return true;
}
