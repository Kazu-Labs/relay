import { randomUUID } from "node:crypto";
export type Agent = "codex" | "claude";
export type Project = {
  id: string;
  name: string;
  aliases: string[];
  path: string;
  branch: string;
  agent: Agent;
  goal: string;
  standards?: string;
  priority: number;
  paused: boolean;
  writes: boolean;
  execution?: import("./sandbox.js").Execution;
  manager: boolean;
  seconds: number;
  usd: number;
  rules: { text: string; source: string; at: number }[];
  created: number;
  updated: number;
};
export type State =
  | "approval"
  | "queued"
  | "running"
  | "stopping"
  | "paused"
  | "canceled"
  | "capacity"
  | "recovery"
  | "failed"
  | "input"
  | "review"
  | "accepted";
export type Evidence = {
  check: string;
  detail?: string;
  artifact?: string;
  before?: string;
  video?: string;
  verdict: "passed" | "failed" | "unverified" | "waived by owner";
};
export type Task = {
  id: string;
  project: string;
  agent: Agent;
  state: State;
  revision: number;
  epoch: number;
  replyThread?: string;
  brief: string[];
  criteria: string[];
  write: boolean;
  reviewer?: Agent;
  reviewOf?: { id: string; revision: number; hash: string; base?: string };
  reviewedBy?: string;
  outcome?: string;
  automation?: string;
  executor?: "sandbox";
  dir: string;
  base?: string;
  draftBase?: string;
  session?: string;
  mode?: string;
  turn?: string;
  command?: string;
  stop?: "paused" | "canceled";
  before?: State;
  question?: string;
  report?: string;
  files: string[];
  evidence: Evidence[];
  cost?: number;
  evaluationCost?: number;
  fingerprint?: string;
  elapsed: number;
  corrections: number;
  created: number;
  updated: number;
};
export type Owner = { team: string; user: string; channel: string };
export type Ref = { id: string; revision: number; epoch: number };
export type Message = {
  ts?: string;
  id: string;
  text: string;
  thread?: string;
  ref?: Ref;
  received: number;
};
export type Notice = {
  choice?: { command: string; label: string };
  digest?: string;
  recap?: string;
  projectCard?: string;
  launch?: {
    project: string;
    updated: number;
    head: string;
    agent: Agent;
    scope: "inspect" | "write" | "team";
    approval?: boolean;
    prompt: string;
    recipient: string;
    expires: number;
    epoch?: string;
    closed?: string;
    receipt?: "waiting" | "posted" | "unknown";
  };
  taskDraft?: { project: string; prompt: string; expires: number; epoch?: string };
  projects?: string[];
  taskChoices?: string[];
  restoreCode?: string;
  confirmCode?: string;
  releaseTask?: string;
  hub?: number;
  choices?: string[];
  id: string;
  text: string;
  ref?: Ref;
  thread?: string;
  conversation?: string;
  remote?: boolean;
  remoteChat?: string;
  remoteDevice?: string;
  answerStart?: boolean;
  due: number;
  attempts: number;
  status: "pending" | "sending" | "sent" | "unknown" | "canceled";
  ts?: string;
  upload?: string;
  retired?: boolean;
  routine?: boolean;
  batch?: string;
};
export type Decision = Ref & {
  project: string;
  session?: string;
  expires: number;
  options: string[];
  closed?: number;
  ts?: string;
};
export type Command = {
  id: string;
  task: string;
  revision: number;
  session?: string;
  status: "pending" | "dispatching" | "ack" | "done" | "unknown" | "void";
};
type Tables = {
  connection: import("./connectors.js").Source;
  plugin: { name: string; hash: string; source: string };
  outcome: import("./outcomes.js").Outcome;
  memory: import("./memory.js").Memory;
  schedule: import("./flows.js").Schedule;
  checkpoint: import("./checkpoints.js").Checkpoint;
  conversation: import("./conversations.js").Conversation;
  turn: import("./conversations.js").Turn;
  mail: import("./mailbox.js").Mail;

  project: Project;
  task: Task;
  inbox: Message;
  notice: Notice;
  decision: Decision;
  command: Command;
  meta: unknown;
};
export const uid = () => randomUUID();
export const ref = (t: Task): Ref => ({ id: t.id, revision: t.revision, epoch: t.epoch });
export const key = (r: Ref) => [r.id, r.revision, r.epoch].join(":");
export const redact = (s: string) =>
  s.replace(
    /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----|AIza[\w-]{32,}|\d{7,12}:[a-zA-Z0-9_-]{30,}|(?:xox[baprs]-|xapp-|sk-|gh[pousr]_|github_pat_)[\w-]{8,}|(?:password|secret|token|api[_-]?key)\s*[:=]\s*\S+|Bearer\s+\S+/gi,
    "[redacted]",
  );
export const errorText = (e: unknown) =>
  redact(e instanceof Error ? e.message : String(e)).slice(0, 320);

type Row = Record<string, unknown>;
export interface Sql {
  prepare(sql: string): {
    get(...args: (string | number | null)[]): Row | undefined;
    all(...args: (string | number | null)[]): Row[];
    run(...args: (string | number | null)[]): unknown;
  };
}
export abstract class Journal {
  abstract db: Sql;
  abstract tx<T>(f: () => T): T;
  get<K extends keyof Tables>(kind: K, id: string): Tables[K] | undefined {
    const row = this.db.prepare("SELECT value FROM records WHERE kind=? AND id=?").get(kind, id);
    return row ? JSON.parse(String(row.value)) : undefined;
  }
  all<K extends keyof Tables>(kind: K): Tables[K][] {
    return this.db
      .prepare("SELECT value FROM records WHERE kind=? ORDER BY rowid")
      .all(kind)
      .map((r) => JSON.parse(String(r.value)));
  }
  put<K extends keyof Tables>(kind: K, id: string, value: Tables[K]) {
    this.db
      .prepare(
        "INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value",
      )
      .run(kind, id, JSON.stringify(value));
  }
  nextMessage(): Message | undefined {
    const row = this.db
      .prepare(
        "SELECT i.value FROM records i WHERE i.kind='inbox' AND NOT EXISTS (SELECT 1 FROM records d WHERE d.kind='meta' AND d.id='done:'||i.id) ORDER BY i.rowid LIMIT 1",
      )
      .get();
    return row ? JSON.parse(String(row.value)) : undefined;
  }
  meta<T>(id: string) {
    return this.get("meta", id) as T | undefined;
  }
  log(kind: string, id: string, data: unknown = {}) {
    this.db
      .prepare("INSERT INTO events(at,kind,subject,data) VALUES(?,?,?,?)")
      .run(Date.now(), kind, id, redact(JSON.stringify(data)));
  }
  logs(id?: string) {
    return this.db
      .prepare("SELECT * FROM events WHERE (? IS NULL OR subject=?) ORDER BY seq DESC LIMIT 60")
      .all(id ?? null, id ?? null);
  }
  notify(text: string, options: Partial<Notice> = {}) {
    const id = options.id ?? uid();
    this.put("notice", id, {
      id,
      text: redact(text).slice(0, 2800),
      due: Date.now(),
      attempts: 0,
      status: "pending",
      ...options,
    });
    return id;
  }
}
