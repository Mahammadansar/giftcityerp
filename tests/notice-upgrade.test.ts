// A database made before WhatsApp test messages: a notices table that needs an order and a stage.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import { afterAll, describe, expect, it } from "vitest"
import { upgradeNotices } from "../server/data/notice-upgrade.ts"

const NEW = fs.readFileSync(path.join(import.meta.dirname, "..", "server/data/schema.sql"), "utf8").replaceAll("\r\n", "\n")
// The layout as it was before: no kind, an order and a stage that are always required.
const BEFORE = NEW.replace(/\n  -- A stage notice is about an order\.[^\n]*\n  kind [^\n]*\n  order_id TEXT,\n  stage TEXT,/, "\n  order_id TEXT NOT NULL,\n  stage TEXT NOT NULL,").replace("  CHECK (kind = 'test' OR (order_id IS NOT NULL AND stage IS NOT NULL)),\n", "")

const dirs: string[] = []
const opened: Database.Database[] = []
afterAll(() => {
  for (const database of opened) database.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

const notice = (id: string, seq: number, status: string, extra = "") =>
  `INSERT INTO notifications (tenant_id, id, seq, created_at, order_id, stage, user_id, body, status, attempts, next_at, sent_at, error) VALUES ('a','${id}',${seq},'2026-12-01T10:00:00.000Z','GC-1','design','u-1','Acme: Order GC-1 is now at Design.','${status}',${extra || "0,'2026-12-01T10:00:00.000Z','',''"})`

function before() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giftcity-notices-"))
  dirs.push(dir)
  const database = new Database(path.join(dir, "giftcity.sqlite"))
  opened.push(database)
  database.pragma("foreign_keys = ON")
  database.exec(BEFORE)
  database.exec(`
    INSERT INTO tenants VALUES ('a','Acme','acme','sample','active',0,'2026-01-01');
    INSERT INTO roles VALUES ('a','designer','Designer','staff');
    INSERT INTO users (tenant_id, id, name, email, password_hash, role, title) VALUES ('a','u-1','Dana','dana@acme.test','x','designer','');
    INSERT INTO customers VALUES ('a','c-1','Co','','','','','',  'u-1',1);
    INSERT INTO orders (tenant_id, id, customer_id, salesperson_id, created_at, delivery_date, stage, discount_fils, vat_rate_bp, instructions, address, artwork_status, artwork_note, production_team, qc_design, qc_quantity, qc_logo, qc_print, qc_damage, qc_packaging, qc_approved_by)
      VALUES ('a','GC-1','c-1','u-1','2026-12-01','2026-12-20','design',0,0,'','','awaiting','','Unassigned',0,0,0,0,0,0,'');
    ${notice("n-1", 1, "queued")};
    ${notice("n-2", 2, "sent", "1,'2026-12-01T10:00:00.000Z','2026-12-01T10:01:00.000Z',''")};
    ${notice("n-3", 3, "failed", "4,'2026-12-01T10:00:00.000Z','','This number is not on WhatsApp.'")};
  `)
  return { database, backups: path.join(dir, "backups") }
}

const columns = (database: Database.Database) => (database.pragma("table_info(notifications)") as { name: string }[]).map((column) => column.name)
const rows = (database: Database.Database) => database.prepare("SELECT * FROM notifications ORDER BY seq").all() as Record<string, unknown>[]

describe("letting a notice be a test message", () => {
  it("starts from a layout with no kind and a required order", () => {
    expect(columns(before().database)).not.toContain("kind")
  })

  it("saves a copy first, and keeps every notice exactly as it was, as a stage notice", () => {
    const { database, backups } = before()
    const was = rows(database)
    const result = upgradeNotices(database, NEW, backups)!
    expect(path.dirname(result.backup)).toBe(backups)
    const saved = new Database(result.backup, { readonly: true })
    expect(columns(saved)).not.toContain("kind")
    expect((saved.prepare("SELECT COUNT(*) AS n FROM notifications").get() as { n: number }).n).toBe(3)
    saved.close()

    const now = rows(database)
    expect(now).toHaveLength(3)
    expect(now.map((row) => row.kind)).toEqual(["stage", "stage", "stage"])
    expect(now.map(({ kind: _kind, ...rest }) => rest)).toEqual(was)
    const indexes = (database.pragma("index_list(notifications)") as { name: string }[]).map((index) => index.name)
    expect(indexes).toEqual(expect.arrayContaining(["ix_notifications_queue", "ix_notifications_seq"]))
    expect(database.pragma("foreign_key_check")).toEqual([])
  })

  it("then takes a test message with no order, and still refuses a stage notice with none", () => {
    const { database, backups } = before()
    upgradeNotices(database, NEW, backups)
    const add = (kind: string, orderId: string | null) =>
      database.prepare("INSERT INTO notifications (tenant_id, id, seq, created_at, kind, order_id, stage, user_id, body, status, next_at) VALUES ('a', ?, 10, 'now', ?, ?, ?, 'u-1', 'b', 'queued', 'now')").run(`n-${kind}-${orderId}`, kind, orderId, orderId ? "design" : null)
    expect(() => add("test", null)).not.toThrow()
    expect(() => add("stage", null)).toThrow()
    expect(() => database.prepare("UPDATE notifications SET status = 'lost'").run()).toThrow()
  })

  it("does nothing the second time, and nothing on a database with no notices table", () => {
    const { database, backups } = before()
    expect(upgradeNotices(database, NEW, backups)).not.toBeNull()
    const files = fs.readdirSync(backups).length
    expect(upgradeNotices(database, NEW, backups)).toBeNull()
    expect(fs.readdirSync(backups)).toHaveLength(files)
    expect(upgradeNotices(new Database(":memory:"), NEW, path.join(backups, "none"))).toBeNull()
  })
})
