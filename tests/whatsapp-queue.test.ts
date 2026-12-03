// A stage change queues WhatsApp notices for the right people, in the same transaction, and is never held
// up by them. Nothing is sent here: the queue is only filled.
import { beforeEach, describe, expect, it } from "vitest"
import { tenantData } from "../server/data/tenant.ts"
import { saveLink } from "../server/data/whatsapp.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

const data = tenantData("giftcity")
const year = new Date().getFullYear()
const quote = (n: number) => `QT-${year}-${String(n).padStart(5, "0")}`

type Agent = Awaited<ReturnType<typeof signInAs>>
const queued = () => sql.prepare("SELECT order_id, stage, user_id, body, status FROM notifications WHERE tenant_id = 'giftcity' ORDER BY seq").all() as { order_id: string; stage: string; user_id: string; body: string; status: string }[]
const stageOf = async (agent: Agent, id: string) => (await agent.get(`/api/orders/${id}`).expect(200)).body.order.stage as string
const setStage = (agent: Agent, id: string, stage: string) => agent.post(`/api/orders/${id}/override-stage`).send({ stage }).expect(200)

/** Everyone in the defaults has a number and agreed, and the company's number is linked. */
async function ready() {
  await seed()
  sql.prepare("DELETE FROM whatsapp_links").run()
  const admin = await signInAs("admin")
  for (const [id, phone] of [["u-des", "+97455500001"], ["u-floor", "+97455500002"], ["u-del", "+97455500003"], ["u-exec", "+97455500004"], ["u-sales", "+97455500005"]]) {
    await admin.patch(`/api/access/users/${id}`).send({ phone, whatsappConsent: true }).expect(200)
  }
  await saveLink(data, { status: "connected" })
  return { admin, ceo: await signInAs("ceo") }
}

describe("queuing stage notices", () => {
  beforeEach(ready)

  it("tells the designers when an order reaches Design, with the order, customer, and stage", async () => {
    const ceo = await signInAs("ceo")
    await setStage(ceo, orderId(125), "design")
    expect(queued()).toEqual([
      { order_id: orderId(125), stage: "design", user_id: "u-des", body: `Gift City: Order ${orderId(125)} for ABC Trading Company is now at Design.`, status: "queued" },
    ])
  })

  it("follows each default: production staff, delivery staff, and the salesperson on delivery", async () => {
    const ceo = await signInAs("ceo")
    await setStage(ceo, orderId(125), "packing")
    await setStage(ceo, orderId(125), "production")
    await setStage(ceo, orderId(125), "ready")
    await ceo.post(`/api/orders/${orderId(125)}/deliver`).send({ driver: "Saoud", signature: "Faisal" }).expect(200)
    expect(queued().map((row) => [row.stage, row.user_id])).toEqual([
      ["production", "u-floor"],
      ["ready", "u-del"],
      ["delivered", "u-exec"],
    ])
  })

  it("tells the designers when an approved quotation becomes an order, which starts at Design", async () => {
    const manager = await signInAs("sales_manager")
    await manager.post(`/api/quotations/${quote(90)}/convert`).send({}).expect(200)
    const { id } = sql.prepare("SELECT id FROM orders WHERE tenant_id = 'giftcity' AND quotation_id = ?").get(quote(90)) as { id: string }
    expect(queued()).toEqual([expect.objectContaining({ order_id: id, stage: "design", user_id: "u-des" })])
  })

  it("queues nothing while the company has no linked number", async () => {
    await saveLink(data, { status: "not_linked" })
    await setStage(await signInAs("ceo"), orderId(125), "design")
    expect(queued()).toEqual([])
    await saveLink(data, { status: "logged_out" })
    await setStage(await signInAs("ceo"), orderId(125), "qc")
    expect(queued()).toEqual([])
  })

  it("still queues during a brief disconnection", async () => {
    await saveLink(data, { status: "connecting" })
    await setStage(await signInAs("ceo"), orderId(125), "design")
    expect(queued()).toHaveLength(1)
  })

  it("leaves out people without agreement, without a number, or disabled", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ whatsappConsent: false }).expect(200)
    await admin.patch("/api/access/users/u-del").send({ active: false }).expect(200)
    const ceo = await signInAs("ceo")
    await setStage(ceo, orderId(125), "design")
    await setStage(ceo, orderId(125), "ready")
    expect(queued()).toEqual([])
  })

  it("tells only people who may see the order", async () => {
    const admin = await signInAs("admin")
    // A rule for sales executives, who see only their own orders. Hamad sells to ABC (125), not to Katara (122).
    const view = (await admin.get("/api/access/whatsapp").expect(200)).body as { rules: { stage: string; kind: string; targetId: string; enabled: boolean }[] }
    const rules = view.rules.map(({ stage, kind, targetId, enabled }) => ({ stage, kind, targetId, enabled }))
    await admin.put("/api/access/whatsapp/rules").send({ rules: [...rules, { stage: "qc", kind: "role", targetId: "sales_executive", enabled: true }] }).expect(200)
    const ceo = await signInAs("ceo")
    await setStage(ceo, orderId(125), "qc")
    await setStage(ceo, orderId(122), "qc")
    expect(queued().map((row) => [row.order_id, row.user_id])).toEqual([[orderId(125), "u-exec"]])
  })

  it("does not announce the same stage to the same person twice within the hour", async () => {
    const ceo = await signInAs("ceo")
    await setStage(ceo, orderId(125), "design")
    await setStage(ceo, orderId(125), "qc")
    await setStage(ceo, orderId(125), "design")
    expect(queued()).toHaveLength(1)
  })

  it("never blocks the stage change when queuing fails", async () => {
    sql.exec("ALTER TABLE notifications RENAME TO notifications_away")
    try {
      const ceo = await signInAs("ceo")
      await setStage(ceo, orderId(125), "design")
      expect(await stageOf(ceo, orderId(125))).toBe("design")
    } finally {
      sql.exec("ALTER TABLE notifications_away RENAME TO notifications")
    }
    expect(queued()).toEqual([])
  })
})
