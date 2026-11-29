import { beforeAll, describe, expect, it } from "vitest"
import { DEMO_USERS } from "../src/data/demo.ts"
import { shiftDate, todayISO } from "../src/domain.ts"
import type { BalanceRow, PaymentsView } from "../src/shared/api.ts"
import { canOpenPayments } from "../src/shared/permissions.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

const roles = [...new Set(DEMO_USERS.map((user) => user.role))]

/** Worked out in SQL, apart from the app's own rules. The sample orders carry no VAT. */
function owedInDatabase() {
  const row = sql
    .prepare(
      `SELECT SUM(MAX(0,
         (SELECT SUM(qty * unit_price_fils) FROM order_items WHERE order_id = o.id)
         - o.discount_fils
         - (SELECT COALESCE(SUM(amount_fils), 0) FROM payments WHERE order_id = o.id))) AS fils
       FROM orders o`,
    )
    .get() as { fils: number }
  return row.fils / 100
}

async function overview() {
  const accountant = await signInAs("accountant")
  const response = await accountant.get("/api/payments").expect(200)
  return response.body as PaymentsView
}

const rowFor = (view: PaymentsView, id: string): BalanceRow | undefined => view.orders.find((row) => row.id === id)

beforeAll(seed)

describe("who can open the payments page", () => {
  it("is the owner, admin, sales manager, and accountant", () => {
    expect(roles.filter(canOpenPayments).sort()).toEqual(["accountant", "admin", "ceo", "sales_manager"])
  })

  it.each(roles.filter(canOpenPayments))("%s sees it, without cost or profit", async (role) => {
    const user = await signInAs(role)
    const response = await user.get("/api/payments").expect(200)
    expect(response.text).not.toMatch(/"(unitCost|cost|profit)"\s*:/)
  })

  it.each(roles.filter((role) => !canOpenPayments(role)))("%s is refused", async (role) => {
    const user = await signInAs(role)
    const response = await user.get("/api/payments").expect(403)
    expect(response.body).toEqual({ error: "Your role cannot open the payments page." })
  })
})

describe("the overview", () => {
  it("lists every order with its balance", async () => {
    const view = await overview()
    expect(view.orders).toHaveLength((sql.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n)
    expect(rowFor(view, orderId(125))).toEqual({ id: orderId(125), company: "ABC Trading Company", total: 15000, paid: 10000, pending: 5000, payStatus: "partial" })
  })

  it("adds up what is outstanding", async () => {
    const view = await overview()
    expect(view.outstanding).toBeGreaterThan(0)
    expect(view.outstanding).toBe(owedInDatabase())
  })

  it("shows the latest receipts, newest first", async () => {
    const { receipts } = await overview()
    expect(receipts).toHaveLength(12)
    expect(receipts.map((receipt) => receipt.date)).toEqual(receipts.map((receipt) => receipt.date).toSorted().reverse())
    expect(receipts.every((receipt) => receipt.company)).toBe(true)
  })

  it("follows a newly recorded payment", async () => {
    const before = await overview()
    const accountant = await signInAs("accountant")
    await accountant.post(`/api/orders/${orderId(125)}/payments`).send({ amount: 1000.25, method: "Cheque", note: "Cheque 41" }).expect(201)
    const after = await overview()
    expect(after.outstanding).toBe(Math.round((before.outstanding - 1000.25) * 100) / 100)
    expect(rowFor(after, orderId(125))).toMatchObject({ paid: 11000.25, pending: 3999.75 })
    expect(after.receipts[0]).toMatchObject({ orderId: orderId(125), amount: 1000.25, method: "Cheque", note: "Cheque 41", date: todayISO(), recordedBy: "Mariam Hassan", company: "ABC Trading Company" })
  })
})

describe("exact payments", () => {
  /** QAR 100.10 plus 5% VAT is 105.105, which is billed as 105.11. */
  async function vatOrder() {
    const sales = await signInAs("sales_manager")
    const created = await sales
      .post("/api/orders")
      .send({ customerId: "c-abc", deliveryDate: "2030-01-15", vatRate: 5, items: [{ name: "Metal pen", qty: 1, unitPrice: 100.1, unitCost: 4 }] })
      .expect(201)
    expect(created.body.order.money).toMatchObject({ net: 100.1, vat: 5.01, total: 105.11, pending: 105.11 })
    return { sales, url: `/api/orders/${created.body.order.id}`, id: created.body.order.id as string }
  }

  it("refuses one fils too many and leaves nothing behind", async () => {
    const { sales, url, id } = await vatOrder()
    const response = await sales.post(`${url}/payments`).send({ amount: 105.12, method: "Cash" }).expect(400)
    expect(response.body).toEqual({ error: "The pending balance is QAR 105.11." })
    expect(sql.prepare("SELECT COUNT(*) AS n FROM payments WHERE order_id = ?").get(id)).toEqual({ n: 0 })
  })

  it("stays partly paid until the last fils arrives", async () => {
    const { sales, url, id } = await vatOrder()
    const part = await sales.post(`${url}/payments`).send({ amount: 105.1, method: "Cash" }).expect(201)
    expect(part.body.order).toMatchObject({ payStatus: "partial", money: { pending: 0.01 } })
    const full = await sales.post(`${url}/payments`).send({ amount: 0.01, method: "Cash" }).expect(201)
    expect(full.body.order).toMatchObject({ payStatus: "paid", money: { paid: 105.11, pending: 0 } })
    expect(rowFor(await overview(), id)).toMatchObject({ payStatus: "paid", pending: 0 })
  })

  it("will not cut the total below what is already collected", async () => {
    const { sales, url } = await vatOrder()
    await sales.post(`${url}/payments`).send({ amount: 105.11, method: "Cash" }).expect(201)
    const response = await sales.patch(url).send({ discount: 0.01 }).expect(400)
    expect(response.body.error).toBe("QAR 105.11 is already collected, so the total cannot drop below that.")
  })
})

describe("payment dates", () => {
  const url = () => `/api/orders/${orderId(128)}/payments`

  it("refuses a date in the future", async () => {
    const accountant = await signInAs("accountant")
    const response = await accountant.post(url()).send({ amount: 1, method: "Cash", date: shiftDate(1) }).expect(400)
    expect(response.body).toEqual({ error: "The payment date cannot be in the future." })
  })

  it.each([
    ["today", todayISO()],
    ["an earlier day", shiftDate(-30)],
  ])("accepts %s", async (_label, date) => {
    const accountant = await signInAs("accountant")
    const response = await accountant.post(url()).send({ amount: 1, method: "Cash", date }).expect(201)
    expect(response.body.order.payments.map((payment: { date: string }) => payment.date)).toContain(date)
  })
})
