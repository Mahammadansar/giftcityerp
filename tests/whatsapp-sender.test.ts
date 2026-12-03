// Sending queued notices with the mock provider: limits, pauses, retries, the 12-hour cut-off, and checks
// made again at the moment of sending. Nothing reaches a real WhatsApp.
import { randomBytes } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { WhatsAppView } from "../src/shared/api.ts"
import { tenantData } from "../server/data/tenant.ts"
import { loadLink } from "../server/data/whatsapp.ts"
import { Hub, setWhatsAppHub } from "../server/whatsapp/hub.ts"
import { MockProvider } from "../server/whatsapp/mock.ts"
import { Sender, setWhatsAppSender } from "../server/whatsapp/sender.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

const data = tenantData("giftcity")
const AISHA = "+97455500001"
const RAVI = "+97455500002"

type Agent = Awaited<ReturnType<typeof signInAs>>
type Row = { id: string; user_id: string; status: string; attempts: number; next_at: string; error: string; sent_at: string }
const rows = () => sql.prepare("SELECT id, user_id, status, attempts, next_at, error, sent_at FROM notifications WHERE tenant_id = 'giftcity' ORDER BY seq").all() as Row[]
const setStage = (agent: Agent, id: string, stage: string) => agent.post(`/api/orders/${id}/override-stage`).send({ stage }).expect(200)

async function until(check: () => Promise<boolean> | boolean, what: string) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out waiting for ${what}.`)
}

let provider: MockProvider
let hub: Hub
let sender: Sender
let ceo: Agent

beforeEach(async () => {
  await seed()
  sql.prepare("DELETE FROM whatsapp_links").run()
  sql.prepare("DELETE FROM whatsapp_auth").run()
  const admin = await signInAs("admin")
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
  ceo = await signInAs("ceo")
})

afterEach(async () => {
  setWhatsAppSender(null)
  setWhatsAppHub(null)
  await hub.stopAll()
})

describe("sending queued notices", () => {
  it("sends the notice text to the person's number and marks it sent", async () => {
    await setStage(ceo, orderId(125), "design")
    await sender.sweep("giftcity")
    expect(provider.sent.map(({ to, text }) => ({ to, text }))).toEqual([{ to: AISHA, text: `Gift City: Order ${orderId(125)} for ABC Trading Company is now at Design.` }])
    expect(rows()[0]).toMatchObject({ status: "sent", attempts: 1, error: "" })
  })

  it("is woken by the stage change itself", async () => {
    setWhatsAppSender(sender)
    await setStage(ceo, orderId(125), "design")
    await until(() => provider.sent.length === 1, "the send")
    expect(rows()[0]!.status).toBe("sent")
  })

  it("leaves notices queued while disconnected, and sends them after reconnecting", async () => {
    await hub.stopAll()
    await setStage(ceo, orderId(125), "design")
    await sender.sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(rows()[0]!.status).toBe("queued")
    await hub.resume(data)
    await until(() => hub.connection("giftcity") !== null, "the reconnection")
    await sender.sweep("giftcity")
    expect(rows()[0]!.status).toBe("sent")
  })

  it("pauses between messages", async () => {
    sender = new Sender(hub, { gapMs: [60, 60] })
    await setStage(ceo, orderId(125), "design")
    await setStage(ceo, orderId(125), "production")
    await sender.sweep("giftcity")
    expect(provider.sent).toHaveLength(2)
    expect(provider.sent[1]!.at - provider.sent[0]!.at).toBeGreaterThanOrEqual(55)
  })

  it("stops at the hourly limit and keeps the rest queued", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/whatsapp/limits").send({ hourly: 1 }).expect(200)
    await setStage(ceo, orderId(125), "design")
    await setStage(ceo, orderId(125), "production")
    await sender.sweep("giftcity")
    expect(provider.sent).toHaveLength(1)
    expect(rows().map((row) => row.status)).toEqual(["sent", "queued"])
  })

  it("stops at the daily limit, counted from what was sent, so a restart does not reset it", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/whatsapp/limits").send({ hourly: 1, daily: 1 }).expect(200)
    await setStage(ceo, orderId(125), "design")
    // Sent yesterday afternoon: outside the hour, inside the day.
    sql.prepare("UPDATE notifications SET status = 'sent', sent_at = ? WHERE tenant_id = 'giftcity'").run(new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString())
    await setStage(ceo, orderId(125), "production")
    await new Sender(hub, { gapMs: [0, 0] }).sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(rows().map((row) => row.status)).toEqual(["sent", "queued"])
  })

  it("tries again after 1, 5, and 30 minutes, and fails after the fourth try", async () => {
    provider.failNext = 4
    provider.failMessage = "Timed Out"
    await setStage(ceo, orderId(125), "design")
    await sender.sweep("giftcity")
    let row = rows()[0]!
    expect(row).toMatchObject({ status: "queued", attempts: 1, error: "Timed Out" })
    expect(Date.parse(row.next_at) - Date.now()).toBeGreaterThan(50_000)
    for (const attempts of [2, 3, 4]) {
      sql.prepare("UPDATE notifications SET next_at = ? WHERE tenant_id = 'giftcity'").run(new Date(0).toISOString())
      await sender.sweep("giftcity")
      row = rows()[0]!
      expect(row.attempts).toBe(attempts)
      // The wait before the fourth try is 30 minutes.
      if (attempts === 3) expect(Date.parse(row.next_at) - Date.now()).toBeGreaterThan(25 * 60_000)
    }
    expect(row).toMatchObject({ status: "failed", error: "Timed Out" })
    expect(provider.sent).toEqual([])
  })

  it("drops notices older than 12 hours, even while disconnected", async () => {
    provider.drop("retry")
    await setStage(ceo, orderId(125), "design")
    sql.prepare("UPDATE notifications SET created_at = ? WHERE tenant_id = 'giftcity'").run(new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString())
    await sender.sweep("giftcity")
    expect(rows()[0]).toMatchObject({ status: "failed", error: "Not sent within 12 hours, so it was dropped." })
  })

  it("checks agreement again when sending", async () => {
    await setStage(ceo, orderId(125), "design")
    await (await signInAs("admin")).patch("/api/access/users/u-des").send({ whatsappConsent: false }).expect(200)
    await sender.sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(rows()[0]).toMatchObject({ status: "failed", error: "The person no longer has a number, agreement, or an active account." })
  })

  it("does not send to a number that is not on WhatsApp", async () => {
    provider.unregistered.add(AISHA)
    await setStage(ceo, orderId(125), "design")
    await sender.sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(rows()[0]).toMatchObject({ status: "failed", error: "This number is not on WhatsApp." })
  })
})

describe("recent notices in Access", () => {
  it("show who, a masked number, and the result, and count failures", async () => {
    provider.unregistered.add(RAVI)
    await setStage(ceo, orderId(125), "design")
    await setStage(ceo, orderId(125), "production")
    await sender.sweep("giftcity")
    const view = (await (await signInAs("admin")).get("/api/access/whatsapp").expect(200)).body as WhatsAppView
    expect(view.recent.map(({ recipient, number, status, stage }) => ({ recipient, number, status, stage }))).toEqual([
      { recipient: "Ravi Menon", number: "•••• 0002", status: "failed", stage: "production" },
      { recipient: "Aisha Khan", number: "•••• 0001", status: "sent", stage: "design" },
    ])
    expect(view.failed).toBe(1)
    expect(JSON.stringify(view)).not.toContain("55500001")
  })
})
