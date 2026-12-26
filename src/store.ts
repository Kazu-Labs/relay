import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Journal, type Message, type Owner, redact } from "./journal.js";
import { haltCommand, safetyControl } from "./safety.js";

export * from "./journal.js";
export class Store extends Journal {
  db: DatabaseSync;
  constructor(
    readonly root: string,
    readonly loginRoot = root,
  ) {
    super();
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.root = realpathSync(root);
    this.db = new DatabaseSync(join(this.root, "relay.sqlite"));
    this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
    if (this.db.prepare("PRAGMA user_version").get()?.user_version === 0)
      this.db.exec(`
 BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,value TEXT NOT NULL CHECK(json_valid(value)),PRIMARY KEY(kind,id));
 CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,at INTEGER,kind TEXT,subject TEXT,data TEXT);
 PRAGMA user_version=1; COMMIT;`);
    this.db.exec(
      "CREATE INDEX IF NOT EXISTS outstanding_turns ON records(kind) WHERE kind='turn' AND json_extract(value,'$.state') NOT IN ('done','discarded')",
    );
  }
  tx<T>(f: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = f();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  pair() {
    if (this.meta("revoked")) throw Error("Profile revoked");
    if (this.meta("owner")) throw Error("Already paired");
    const code = randomBytes(8).toString("hex");
    this.put("meta", "pair", { hash: digest(code), expires: Date.now() + 600000 });
    return code;
  }
  receive(sender: Owner, m: Message) {
    return this.tx(() => {
      if (this.meta("revoked")) return false;
      let owner = this.meta<Owner>("owner");
      if (!owner) {
        const p = this.meta<{ hash: string; expires: number }>("pair");
        if (!p || p.expires < Date.now() || digest(m.text.trim()) !== p.hash) return false;
        owner = sender;
        this.put("meta", "owner", owner);
        this.put("meta", "pair", null);
        this.put("meta", `done:${m.id}`, true);
        this.notify(
          "Paired. Open Home or send “home” to start a chat, choose a project or review work.",
        );
        return true;
      }
      if (
        sender.channel !== owner.channel ||
        sender.user !== owner.user ||
        sender.team !== owner.team
      )
        return false;
      if (this.meta(`done:${m.id}`) || this.get("inbox", m.id)) return false;
      if (haltCommand.test(m.text.trim()) || this.meta("halt")) {
        safetyControl(this, m);
        this.put("meta", `done:${m.id}`, true);
        return true;
      }
      this.put("inbox", m.id, { ...m, text: redact(m.text).slice(0, 8001) });
      return true;
    });
  }
}
function digest(s: string) {
  return createHash("sha256").update(s).digest("hex");
}
