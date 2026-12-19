// "Send test message": one fixed line to one person, through the same queue and sender as a stage notice.
// The mock provider sends nothing; every message here stays in memory.
import { randomBytes } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { DEMO_USERS } from "../src/data/demo.ts"
import type { AccessUsers, AuditEntry, WhatsAppView } from "../src/shared/api.ts"
import type { User } from "../src/types.ts"
import { tenantData } from "../server/data/tenant.ts"
import { loadLink } from "../server/data/whatsapp.ts"
import { Hub, setWhatsAppHub } from "../server/whatsapp/hub.ts"
import { MockProvider } from "../server/whatsapp/mock.ts"
import { Sender } from "../server/whatsapp/sender.ts"
import { TEST_COMPANY_PER_HOUR, testBlocked, testText, testView } from "../server/whatsapp/test-message.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

const data = tenantData("giftcity")
const AISHA = "+97455500001"
const RAVI = "+97455500002"

type Agent = Awaited<ReturnType<typeof signInAs>>
type Row = { id: string; user_id: string; kind: string; order_id: string | null; stage: string | null; body: string; status: string; attempts: number; error: string; created_at: string }
const rows = () => sql.prepare("SELECT id, user_id, kind, order_id, stage, body, status, attempts, error, created_at FROM notifications WHERE tenant_id = 'giftcity' ORDER BY seq").all() as Row[]
const company = () => (sql.prepare("SELECT json_extract(data, '$.name') AS name FROM tenant_settings WHERE tenant_id = 'giftcity'").get() as { name: string }).name

let provider: MockProvider
let hub: Hub
let sender: Sender
let admin: Agent

const send = (agent: Agent, id: string) => agent.post(`/api/access/whatsapp/test/${id}`)
const person = async (id: string) => ((await (await admin.get("/api/access/users").expect(200)).body) as AccessUsers).users.find((user) => user.id === id)!
const lastTest = async (id: string) => (await person(id)).whatsappTest!.last
const until = async (check: () => Promise<boolean> | boolean, what: string) => {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out waiting for ${what}.`)
}

beforeEach(async () => {
  await seed()
  sql.prepare("DELETE FROM whatsapp_links").run()
  sql.prepare("DELETE FROM whatsapp_auth").run()
  admin = await signInAs("admin")
  await admin.patch("/api/access/users/u-des").send({ phone: AISHA, whatsappConsent: true }).expect(200)
  await admin.patch("/api/access/users/u-floor").send({ phone: RAVI, whatsappConsent: true }).expect(200)
  provider = new MockProvider({ scanAfterMs: 0 })
  hub = new Hub({ provider, secret: randomBytes(32), startGapMs: 0, retryMs: 5 })
  await hub.link(data, { id: "u-admin", name: "Yousef Al-Emadi" })
  await until(() => hub.qr("giftcity") !== "", "the QR code")
  await provider.scan()
  await until(async () => (await loadLink(data)).status === "connected", "the link")
  setWhatsAppHub(hub)
  sender = new Sender(hub, { gapMs: [0, 0] })
})

afterEach(async () => {
  setWhatsAppHub(null)
  await hub.stopAll()
})

describe("sending a test", () => {
  it("queues one fixed line, then the sender sends it to the person's number", async () => {
    const response = await send(admin, "u-des").expect(202)
    expect(response.body.test).toMatchObject({ allowed: false, last: { status: "waiting" } })
    expect(rows()).toMatchObject([{ user_id: "u-des", kind: "test", order_id: null, stage: null, status: "queued", body: testText(company()) }])
    await sender.sweep("giftcity")
    expect(provider.sent.map(({ to, text }) => ({ to, text }))).toEqual([{ to: AISHA, text: `${company()}: This is a test message from Order Desk. No action needed.` }])
    expect(rows()[0]).toMatchObject({ status: "sent", attempts: 1 })
    expect(await lastTest("u-des")).toMatchObject({ status: "sent", error: "" })
  })

  it("carries nothing but the company name: no order, price, link, customer or number", () => {
    const text = testText("Gift City")
    expect(text).toBe("Gift City: This is a test message from Order Desk. No action needed.")
    expect(text).not.toMatch(/\d|https?:|www\.|\.com|\+/)
  })

  it("is shown in Recent notices, marked as a test, with the number hidden", async () => {
    await send(admin, "u-des").expect(202)
    await sender.sweep("giftcity")
    const view = (await admin.get("/api/access/whatsapp").expect(200)).body as WhatsAppView
    expect(view.recent).toHaveLength(1)
    expect(view.recent[0]).toMatchObject({ kind: "test", orderId: "", stage: "", recipient: "Aisha Khan", number: "•••• 0001", status: "sent" })
    expect(JSON.stringify(view)).not.toContain(AISHA)
  })

  it("is logged with who sent it and to whom, the number masked", async () => {
    await send(admin, "u-des").expect(202)
    const entries = ((await admin.get("/api/access/activity").expect(200)).body as { entries: AuditEntry[] }).entries
    const entry = entries.find((row) => row.action === "Sent WhatsApp test message")!
    expect(entry).toMatchObject({ actor: "Yousef Al-Emadi", target: "Aisha Khan", newValue: "•••• 0001" })
    expect(JSON.stringify(entries)).not.toContain(AISHA)
  })

  it("is offered as the mock, so the screen can say nothing really leaves the server", async () => {
    expect((await person("u-des")).whatsappTest).toMatchObject({ allowed: true, reason: "", mock: true, last: null })
  })

  it("never counts as a failed stage notice, even when it fails", async () => {
    provider.unregistered.add(AISHA)
    await send(admin, "u-des").expect(202)
    await sender.sweep("giftcity")
    expect(await lastTest("u-des")).toEqual(expect.objectContaining({ status: "failed", error: "This number is not on WhatsApp." }))
    expect(((await admin.get("/api/access/whatsapp").expect(200)).body as WhatsAppView).failed).toBe(0)
  })

  it("shows a failure that is being retried as waiting, with the reason", async () => {
    provider.failNext = 1
    provider.failMessage = "The connection dropped."
    await send(admin, "u-des").expect(202)
    await sender.sweep("giftcity")
    expect(rows()[0]).toMatchObject({ status: "queued", attempts: 1, error: "The connection dropped." })
    expect(await lastTest("u-des")).toMatchObject({ status: "waiting", error: "The connection dropped." })
  })
})

describe("who may send one", () => {
  const owners = ["ceo", "admin"]
  const others = [...new Set(DEMO_USERS.map((user) => user.role))].filter((role) => !owners.includes(role) && role !== "customer")

  it.each(others)("refuses %s, and queues nothing", async (role) => {
    await send(await signInAs(role), "u-des").expect(403)
    expect(rows()).toEqual([])
  })

  it("refuses a customer login and someone not signed in", async () => {
    await send(await signInAs("customer"), "u-des").expect(403)
    const request = (await import("supertest")).default
    const { app } = await import("./server.ts")
    await request(app).post("/api/access/whatsapp/test/u-des").expect(401)
    expect(rows()).toEqual([])
  })

  it("lets the CEO and the admin", async () => {
    await send(await signInAs("ceo"), "u-des").expect(202)
    await send(admin, "u-floor").expect(202)
  })

  it("keeps a person to people within their own access", () => {
    const actor = { id: "x", name: "X", kind: "staff", active: true, grants: { "whatsapp.manage": "all" } } as unknown as User
    const aisha = { id: "u-des", name: "Aisha Khan", kind: "staff", active: true } as User
    const contact = { phone: AISHA, consentAt: "2026-12-01", consentBy: "Admin", withdrawnAt: "" }
    const line = { running: true, status: "connected" as const }
    const within = { id: "designer", name: "Designer", kind: "staff" as const, grants: { "artwork.edit": "all" as const } }
    const wider = { ...within, grants: { "payments.record": "all" as const } }
    expect(testBlocked(actor, aisha, wider as never, contact, line, [])).toMatchObject({ status: 403 })
    expect(testBlocked({ ...actor, grants: { "whatsapp.manage": "all", "artwork.edit": "all" } } as unknown as User, aisha, within as never, contact, line, [])).toBeNull()
    expect(testView({ ...actor, grants: {} } as unknown as User, aisha, within as never, contact, line, [], true)).toBeNull()
    expect(testView(actor, { ...aisha, kind: "customer" } as User, within as never, contact, line, [], true)).toBeNull()
  })
})

describe("who can be sent one", () => {
  it("refuses, and queues nothing, for each reason a person cannot receive", async () => {
    await admin.patch("/api/access/users/u-acc").send({ phone: "+97455500003", whatsappConsent: false }).expect(200)
    await admin.patch("/api/access/users/u-floor").send({ active: false }).expect(200)
    const cases: [string, string][] = [
      ["u-faisal", "customer login"],
      ["u-sales", "no WhatsApp number"],
      ["u-acc", "has not agreed"],
      ["u-floor", "disabled"],
    ]
    for (const [id, text] of cases) {
      const response = await send(admin, id).expect(409)
      expect(response.body.error.toLowerCase()).toContain(text.split(" ").slice(-1)[0]!.toLowerCase())
    }
    await send(admin, "no-such-user").expect(404)
    expect(rows()).toEqual([])
  })

  it("refuses while the company number is not connected", async () => {
    await hub.unlink(data, { id: "u-admin", name: "Yousef Al-Emadi" })
    expect((await send(admin, "u-des").expect(409)).body.error).toBe("The company's WhatsApp number is not linked yet.")
    expect(rows()).toEqual([])
  })

  it("refuses with WhatsApp not running on this server", async () => {
    setWhatsAppHub(null)
    expect((await send(admin, "u-des").expect(409)).body.error).toBe("WhatsApp is not running on this server.")
  })

  it("treats another company's person as a missing one", async () => {
    sql.exec(`
      INSERT INTO tenants VALUES ('other','Other Co','other','sample','active',0,'2026-01-01');
      INSERT INTO roles VALUES ('other','designer','Designer','staff');
      INSERT INTO users (tenant_id, id, name, email, password_hash, role, title, phone, whatsapp_consent_at, whatsapp_consent_by) VALUES ('other','u-elsewhere','Elsa','elsa@other.test','x','designer','','+97455509999','2026-12-01','Admin');
    `)
    await send(admin, "u-elsewhere").expect(404)
    expect(rows()).toEqual([])
    expect(provider.sent).toEqual([])
  })

  it("does not send if the person stops being reachable after it was queued", async () => {
    await send(admin, "u-des").expect(202)
    await admin.patch("/api/access/users/u-des").send({ phone: "+97455500009", whatsappConsent: false }).expect(200)
    await sender.sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(rows()[0]).toMatchObject({ status: "failed", error: "The person no longer has a number, agreement, or an active account." })
    expect(await lastTest("u-des")).toMatchObject({ status: "failed" })
  })

  it("does not send if the person turned messages off after it was queued", async () => {
    await send(admin, "u-des").expect(202)
    sql.prepare("UPDATE users SET whatsapp_consent_at = '', whatsapp_withdrawn_at = ? WHERE id = 'u-des'").run(new Date().toISOString())
    await sender.sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(rows()[0]!.status).toBe("failed")
  })
})

describe("limits", () => {
  it("allows one test to a person every few minutes, whatever happened to the last", async () => {
    await send(admin, "u-des").expect(202)
    const again = await send(admin, "u-des").expect(429)
    expect(again.body.error).toMatch(/^A test message was already sent to Aisha Khan\. Try again in [1-5] minutes\.$/)
    expect((await person("u-des")).whatsappTest).toMatchObject({ allowed: false })
    expect(rows()).toHaveLength(1)
    sql.prepare("UPDATE notifications SET created_at = ?").run(new Date(Date.now() - 6 * 60_000).toISOString())
    await send(admin, "u-des").expect(202)
    expect(rows()).toHaveLength(2)
  })

  it("allows only a few tests an hour for the whole company", async () => {
    const insert = sql.prepare("INSERT INTO notifications (tenant_id, id, seq, created_at, kind, order_id, stage, user_id, body, status, next_at) VALUES ('giftcity', ?, ?, ?, 'test', NULL, NULL, 'u-sales', 'b', 'sent', 'now')")
    for (let n = 0; n < TEST_COMPANY_PER_HOUR; n += 1) insert.run(`t-${n}`, 100 + n, new Date(Date.now() - 20 * 60_000).toISOString())
    const response = await send(admin, "u-des").expect(429)
    expect(response.body.error).toMatch(/^10 test messages have been sent this hour\. Try again in \d+ minutes\.$/)
    sql.prepare("UPDATE notifications SET created_at = ?").run(new Date(Date.now() - 61 * 60_000).toISOString())
    await send(admin, "u-des").expect(202)
  })

  it("counts toward the hourly limit, so a test can use up the room real notices need", async () => {
    await admin.patch("/api/access/whatsapp/limits").send({ hourly: 1 }).expect(200)
    await send(admin, "u-des").expect(202)
    await sender.sweep("giftcity")
    await send(admin, "u-floor").expect(202)
    await sender.sweep("giftcity")
    expect(provider.sent).toHaveLength(1)
    expect(rows().map((row) => row.status)).toEqual(["sent", "queued"])
    expect(await lastTest("u-floor")).toMatchObject({ status: "waiting" })
  })

  it("goes ahead of waiting stage notices, and still obeys the pause and limits", async () => {
    await (await signInAs("ceo")).post(`/api/orders/${orderId(125)}/override-stage`).send({ stage: "design" }).expect(200)
    expect(rows().map((row) => row.kind)).toEqual(["stage"])
    await send(admin, "u-floor").expect(202)
    await sender.sweep("giftcity")
    expect(provider.sent.map((message) => message.to)).toEqual([RAVI, AISHA])
  })

  it("is dropped after ten minutes, while a stage notice of the same age is kept", async () => {
    // The connection is down, so neither can go. Only the one someone is waiting for gives up.
    await hub.stopAll()
    await (await signInAs("ceo")).post(`/api/orders/${orderId(125)}/override-stage`).send({ stage: "design" }).expect(200)
    await send(admin, "u-floor").expect(202)
    sql.prepare("UPDATE notifications SET created_at = ?").run(new Date(Date.now() - 11 * 60_000).toISOString())
    await sender.sweep("giftcity")
    const [stage, test] = rows()
    expect(stage).toMatchObject({ kind: "stage", status: "queued" })
    expect(test).toMatchObject({ kind: "test", status: "failed", error: "Not sent within 10 minutes, so it was dropped." })
    expect(await lastTest("u-floor")).toMatchObject({ status: "failed", error: "Not sent within 10 minutes, so it was dropped." })
  })
})
