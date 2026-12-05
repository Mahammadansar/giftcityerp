// Where WhatsApp stage notices are stored: per company, upgraded into older databases, and kept apart.
import Database from "better-sqlite3"
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { TENANT_TABLES, tenantData } from "../server/data/tenant.ts"
import { upgrade } from "../server/upgrade.ts"
import { seed, sql } from "./server.ts"

const columns = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

describe("WhatsApp tables", () => {
  beforeAll(seed)

  it("belong to a company, like every other business table", () => {
    for (const table of ["whatsapp_links", "whatsapp_auth", "notification_rules", "notifications"]) {
      expect(TENANT_TABLES).toContain(table)
      expect(columns(sql, table)).toContain("tenant_id")
    }
  })

  it("give users a phone number and a record of their agreement", () => {
    expect(columns(sql, "users")).toEqual(expect.arrayContaining(["phone", "whatsapp_consent_at", "whatsapp_consent_by"]))
  })

  it("are added to an older users table without touching its rows", () => {
    const old = new Database(":memory:")
    old.exec("CREATE TABLE users (tenant_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL)")
    old.exec("INSERT INTO users VALUES ('t', 'u-1', 'Aisha')")
    upgrade(old)
    expect(old.prepare("SELECT id, name, phone, whatsapp_consent_at, whatsapp_consent_by FROM users").all()).toEqual([
      { id: "u-1", name: "Aisha", phone: "", whatsapp_consent_at: "", whatsapp_consent_by: "" },
    ])
    upgrade(old)
    expect(columns(old, "users").filter((name) => name === "phone")).toHaveLength(1)
    old.close()
  })

  it("give users a record of turning messages off themselves", () => {
    expect(columns(sql, "users")).toContain("whatsapp_withdrawn_at")
  })

  it("add the withdrawal record to the previous users table, keeping every number and agreement", () => {
    const old = new Database(":memory:")
    old.exec(`CREATE TABLE users (tenant_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '', whatsapp_consent_at TEXT NOT NULL DEFAULT '', whatsapp_consent_by TEXT NOT NULL DEFAULT '')`)
    old.exec("INSERT INTO users VALUES ('t', 'u-1', 'Aisha', '+97455512345', '2026-11-01T08:00:00.000Z', 'Yousef'), ('t', 'u-2', 'Omar', '', '', '')")
    upgrade(old)
    upgrade(old)
    expect(old.prepare("SELECT id, name, phone, whatsapp_consent_at, whatsapp_consent_by, whatsapp_withdrawn_at FROM users ORDER BY id").all()).toEqual([
      { id: "u-1", name: "Aisha", phone: "+97455512345", whatsapp_consent_at: "2026-11-01T08:00:00.000Z", whatsapp_consent_by: "Yousef", whatsapp_withdrawn_at: null },
      { id: "u-2", name: "Omar", phone: "", whatsapp_consent_at: "", whatsapp_consent_by: "", whatsapp_withdrawn_at: null },
    ])
    expect(columns(old, "users").filter((name) => name === "whatsapp_withdrawn_at")).toHaveLength(1)
    old.close()
  })

  it("keep the link and its session when the sample is restored, and reset the rules and queue", async () => {
    const data = tenantData("giftcity")
    await data.upsert("whatsapp_links", { status: "connected", number_hint: "•••• 4567" }, [])
    await data.insert("whatsapp_auth", { key: "creds", value: "sealed" })
    await data.insert("notification_rules", { stage: "design", target_kind: "role", target_id: "designer", enabled: 0 })
    await restoreSample("giftcity")
    expect(await data.one("whatsapp_links")).toMatchObject({ status: "connected" })
    expect(await data.find("whatsapp_auth")).toHaveLength(1)
    expect(await data.find("notification_rules")).toEqual([])
  })
})
