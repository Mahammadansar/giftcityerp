import Database from "better-sqlite3"
import { beforeAll, describe, expect, it } from "vitest"
import { upgrade } from "../server/upgrade.ts"
import { DEMO_USERS } from "../src/data/demo.ts"
import { payState, pendingOf, todayISO, totalReceived } from "../src/domain.ts"
import type { PaymentsView } from "../src/shared/api.ts"
import { canVoidPayment } from "../src/shared/permissions.ts"
import type { Payment } from "../src/types.ts"
import { books, order, payment } from "./factories.ts"
import { orderId, seed, signIn, signInAs, sql } from "./server.ts"

const roles = [...new Set(DEMO_USERS.map((user) => user.role))]
const REASON = "Bounced cheque, wrong account"
/** GC-…-00125 is Faisal's company, sold by the sales executive, so every role can reach it or is refused for its role. */
const ORDER = orderId(125)
const ADVANCE = `PAY-${ORDER}`

const url = (order: string, id: string) => `/api/orders/${order}/payments/${id}/void`
const stored = (id: string) => sql.prepare("SELECT amount_fils, voided_at, voided_by, void_reason FROM payments WHERE id = ?").get(id)
const UNTOUCHED = { amount_fils: 1_000_000, voided_at: "", voided_by: "", void_reason: "" }

async function overview() {
  const accountant = await signInAs("accountant")
  return (await accountant.get("/api/payments").expect(200)).body as PaymentsView
}

beforeAll(seed)

describe("a voided payment in the rules", () => {
  const voided = payment(150, { id: "P-void", voidedAt: "2030-01-03T00:00:00Z" })
  const target = order() // total 100

  it("counts for nothing", () => {
    const db = books({ orders: [target], payments: [voided] })
    expect(totalReceived([voided, payment(40)])).toBe(40)
    expect(payState(db, target)).toBe("unpaid")
    expect(pendingOf(db, target)).toBe(100)
  })
})

describe("who can void", () => {
  it("is the owner, admin, and accountant", () => {
    expect(roles.filter(canVoidPayment).sort()).toEqual(["accountant", "admin", "ceo"])
  })

  it.each(roles.filter((role) => !canVoidPayment(role)))("%s is refused", async (role) => {
    const user = await signInAs(role)
    const response = await user.post(url(ORDER, ADVANCE)).send({ reason: REASON }).expect(403)
    expect(response.body).toEqual({ error: "Your role cannot void payments." })
    expect(stored(ADVANCE)).toEqual(UNTOUCHED)
  })

  it("hides another company's order from a customer", async () => {
    const sara = await signIn("sara@katara.net")
    await sara.post(url(ORDER, ADVANCE)).send({ reason: REASON }).expect(404)
  })
})

describe("what a void needs", () => {
  it.each([{}, { reason: "" }, { reason: "   " }])("a reason, not %o", async (body) => {
    const accountant = await signInAs("accountant")
    const response = await accountant.post(url(ORDER, ADVANCE)).send(body).expect(400)
    expect(response.body).toEqual({ error: "Give a reason for voiding this payment." })
    expect(stored(ADVANCE)).toEqual(UNTOUCHED)
  })

  it.each([
    ["an unknown payment", ORDER, "PAY-none"],
    ["another order's payment", orderId(122), ADVANCE],
  ])("a payment on that order, not %s", async (_label, order, id) => {
    const accountant = await signInAs("accountant")
    const response = await accountant.post(url(order, id)).send({ reason: REASON }).expect(404)
    expect(response.body).toEqual({ error: "Payment not found." })
    expect(stored(ADVANCE)).toEqual(UNTOUCHED)
  })
})

describe("voiding", () => {
  let before: PaymentsView

  beforeAll(async () => {
    seed()
    before = await overview()
    const accountant = await signInAs("accountant")
    await accountant.post(url(ORDER, ADVANCE)).send({ reason: `  ${REASON}  ` }).expect(200)
  })

  it("keeps the record and says who voided it and why", () => {
    expect(stored(ADVANCE)).toMatchObject({ amount_fils: 1_000_000, voided_by: "Mariam Hassan", void_reason: REASON })
    expect((stored(ADVANCE) as { voided_at: string }).voided_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it("puts the money back on the balance", async () => {
    const after = await overview()
    expect(after.outstanding).toBe(before.outstanding + 10000)
    expect(after.owing.find((row) => row.id === ORDER)).toMatchObject({ paid: 0, pending: 15000 })
    expect(after.payments.find((row) => row.id === ADVANCE)).toMatchObject({ amount: 10000, voidReason: REASON })
    const accountant = await signInAs("accountant")
    const { body } = await accountant.get(`/api/orders/${ORDER}`).expect(200)
    expect(body.order).toMatchObject({ payStatus: "unpaid", money: { paid: 0, pending: 15000 } })
  })

  it("cannot happen twice", async () => {
    const admin = await signInAs("admin")
    const response = await admin.post(url(ORDER, ADVANCE)).send({ reason: "Again" }).expect(400)
    expect(response.body).toEqual({ error: "This payment is already void." })
    expect(stored(ADVANCE)).toMatchObject({ voided_by: "Mariam Hassan", void_reason: REASON })
  })

  it("is logged, and the log entry is hidden from roles that see no money", async () => {
    const ceo = await signInAs("ceo")
    const { body } = await ceo.get(`/api/orders/${ORDER}`).expect(200)
    expect(body.order.activity[0]).toMatchObject({ actor: "Mariam Hassan", message: expect.stringContaining(`Reason: ${REASON}`) })
    for (const role of ["designer", "production_staff", "delivery"] as const) {
      const user = await signInAs(role)
      const response = await user.get(`/api/orders/${ORDER}`).expect(200)
      expect(response.text).not.toContain(REASON)
      expect(response.body.order.payments).toEqual([])
    }
  })

  it("shows the customer the void, without the reason or staff names", async () => {
    const faisal = await signIn("faisal@abctrading.qa")
    const response = await faisal.get(`/api/orders/${ORDER}`).expect(200)
    const [seen] = response.body.order.payments as Payment[]
    expect(seen).toMatchObject({ id: ADVANCE, amount: 10000, recordedBy: "" })
    expect(seen!.voidedAt).toBeTruthy()
    expect(seen).not.toHaveProperty("voidReason")
    expect(seen).not.toHaveProperty("voidedBy")
    expect(response.text).not.toContain(REASON)
    expect(response.text).not.toContain("Mariam")
    expect(response.body.order.money).toMatchObject({ paid: 0, pending: 15000 })
  })

  it("lets the amount be recorded again", async () => {
    const accountant = await signInAs("accountant")
    const { body } = await accountant.post(`/api/orders/${ORDER}/payments`).send({ amount: 15000, method: "Cash" }).expect(201)
    expect(body.order).toMatchObject({ payStatus: "paid", money: { paid: 15000, pending: 0 } })
  })

  it("takes a payment dated today out of today's total", async () => {
    const start = await overview()
    const latest = start.payments.find((row) => row.orderId === ORDER && !row.voidedAt)!
    expect(latest.date).toBe(todayISO())
    const ceo = await signInAs("ceo")
    await ceo.post(url(ORDER, latest.id)).send({ reason: "Entered twice" }).expect(200)
    const end = await overview()
    expect(end.collectedToday).toBe(start.collectedToday - 15000)
    expect(end.collectedThisMonth).toBe(start.collectedThisMonth - 15000)
  })
})

describe("upgrading an older database", () => {
  const OLD = `CREATE TABLE payments (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, amount_fils INTEGER NOT NULL, date TEXT NOT NULL, method TEXT NOT NULL, note TEXT NOT NULL, recorded_by TEXT NOT NULL)`

  it("adds the void fields, keeps every record, and can run again", () => {
    const old = new Database(":memory:")
    old.exec(OLD)
    old.prepare("INSERT INTO payments VALUES ('P1', 'T-1', 500, '2030-01-02', 'Cash', 'Advance', 'Mariam Hassan')").run()
    upgrade(old)
    upgrade(old)
    expect(old.prepare("SELECT * FROM payments").all()).toEqual([
      { id: "P1", order_id: "T-1", amount_fils: 500, date: "2030-01-02", method: "Cash", note: "Advance", recorded_by: "Mariam Hassan", voided_at: "", voided_by: "", void_reason: "" },
    ])
    old.close()
  })
})
