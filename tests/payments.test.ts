import { beforeAll, describe, expect, it } from "vitest"
import { DEMO_USERS } from "../src/data/demo.ts"
import { shiftDate, todayISO } from "../src/domain.ts"
import type { BalanceRow, PaymentsView } from "../src/shared/api.ts"
import { canOpenPayments, canRecordPayment } from "../src/shared/permissions.ts"
import { orderId, seed, signIn, signInAs, sql } from "./server.ts"

const roles = [...new Set(DEMO_USERS.map((user) => user.role))]

/** Worked out in SQL, apart from the app's own rules. The sample orders carry no VAT. */
function balancesInDatabase() {
  return sql
    .prepare(
      `SELECT id, pending / 100.0 AS pending FROM (
         SELECT o.id, o.created_at,
           (SELECT SUM(qty * unit_price_fils) FROM order_items WHERE order_id = o.id)
           - o.discount_fils
           - (SELECT COALESCE(SUM(amount_fils), 0) FROM payments WHERE order_id = o.id AND voided_at = '') AS pending
         FROM orders o)
       WHERE pending > 0 ORDER BY created_at, id`,
    )
    .all() as { id: string; pending: number }[]
}

function receivedInDatabase(datePattern: string) {
  const row = sql.prepare("SELECT COALESCE(SUM(amount_fils), 0) / 100.0 AS total FROM payments WHERE voided_at = '' AND date LIKE ?").get(datePattern) as { total: number }
  return row.total
}

async function overview() {
  const accountant = await signInAs("accountant")
  const response = await accountant.get("/api/payments").expect(200)
  return response.body as PaymentsView
}

const rowFor = (view: PaymentsView, id: string): BalanceRow | undefined => view.owing.find((row) => row.id === id)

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
  it("lists who owes money, oldest order first", async () => {
    const view = await overview()
    expect(view.owing.map(({ id, pending }) => ({ id, pending }))).toEqual(balancesInDatabase())
    expect(rowFor(view, orderId(125))).toEqual({ id: orderId(125), customerId: "c-abc", company: "ABC Trading Company", createdAt: shiftDate(-5), total: 15000, paid: 10000, pending: 5000 })
    expect(rowFor(view, orderId(101))).toBeUndefined() // paid in full
  })

  it("works out the four totals", async () => {
    const view = await overview()
    const balances = balancesInDatabase()
    expect(view.today).toBe(todayISO())
    expect(view.ordersWithBalance).toBe(balances.length)
    expect(view.outstanding).toBe(balances.reduce((sum, row) => sum + row.pending, 0))
    expect(view.collectedToday).toBeGreaterThan(0)
    expect(view.collectedToday).toBe(receivedInDatabase(todayISO()))
    expect(view.collectedThisMonth).toBe(receivedInDatabase(`${todayISO().slice(0, 7)}-%`))
  })

  it("lists every payment, newest first, with its customer", async () => {
    const { payments } = await overview()
    expect(payments).toHaveLength((sql.prepare("SELECT COUNT(*) AS n FROM payments").get() as { n: number }).n)
    expect(payments.map((payment) => payment.date)).toEqual(payments.map((payment) => payment.date).toSorted().reverse())
    expect(payments.every((payment) => payment.company && payment.customerId)).toBe(true)
  })

  it("follows a newly recorded payment", async () => {
    const before = await overview()
    const accountant = await signInAs("accountant")
    await accountant.post(`/api/orders/${orderId(125)}/payments`).send({ amount: 1000.25, method: "Cheque", note: "Cheque 41" }).expect(201)
    const after = await overview()
    expect(after.outstanding).toBe(Math.round((before.outstanding - 1000.25) * 100) / 100)
    expect(after.collectedToday).toBe(Math.round((before.collectedToday + 1000.25) * 100) / 100)
    expect(rowFor(after, orderId(125))).toMatchObject({ paid: 11000.25, pending: 3999.75 })
    expect(after.payments[0]).toMatchObject({ orderId: orderId(125), amount: 1000.25, method: "Cheque", note: "Cheque 41", date: todayISO(), recordedBy: "Mariam Hassan", company: "ABC Trading Company" })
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
    expect(rowFor(await overview(), id)).toBeUndefined()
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

describe("pay status as payments are added and voided", () => {
  /** A new QAR 200 order. */
  async function newOrder() {
    const manager = await signInAs("sales_manager")
    const { body } = await manager
      .post("/api/orders")
      .send({ customerId: "c-abc", deliveryDate: "2030-01-15", items: [{ name: "Metal pen", qty: 2, unitPrice: 100, unitCost: 4 }] })
      .expect(201)
    const url = `/api/orders/${body.order.id}`
    const accountant = await signInAs("accountant")
    const pay = (amount: number) => accountant.post(`${url}/payments`).send({ amount, method: "Cash" })
    const current = async () => (await accountant.get(url).expect(200)).body.order
    return { id: body.order.id as string, url, accountant, pay, current }
  }

  it("goes from unpaid to partial to paid", async () => {
    const { id, pay, current } = await newOrder()
    expect(await current()).toMatchObject({ payStatus: "unpaid", money: { total: 200, paid: 0, pending: 200 } })
    for (const [amount, payStatus, paid, pending] of [[50, "partial", 50, 150], [100, "partial", 150, 50], [50, "paid", 200, 0]] as const) {
      const { body } = await pay(amount).expect(201)
      expect(body.order).toMatchObject({ payStatus, money: { paid, pending } })
    }
    expect(rowFor(await overview(), id)).toBeUndefined()
  })

  it("rejects more than the pending balance, also once nothing is owed", async () => {
    const { pay, current } = await newOrder()
    await pay(150).expect(201)
    const over = await pay(50.01).expect(400)
    expect(over.body).toEqual({ error: "The pending balance is QAR 50." })
    expect((await current()).money).toMatchObject({ paid: 150, pending: 50 })
    await pay(50).expect(201)
    const extra = await pay(0.01).expect(400)
    expect(extra.body).toEqual({ error: "The pending balance is QAR 0." })
    expect((await current()).payments).toHaveLength(2)
  })

  it("steps the status back as payments are voided", async () => {
    const { id, url, accountant, pay, current } = await newOrder()
    const first = (await pay(120).expect(201)).body.order.payments[0].id
    const second = (await pay(80).expect(201)).body.order.payments[0].id
    expect((await current()).payStatus).toBe("paid")

    for (const [paymentId, payStatus, paid, pending] of [[second, "partial", 120, 80], [first, "unpaid", 0, 200]] as const) {
      await accountant.post(`${url}/payments/${paymentId}/void`).send({ reason: "Wrong order" }).expect(200)
      expect(await current()).toMatchObject({ payStatus, money: { paid, pending } })
      expect(rowFor(await overview(), id)).toMatchObject({ paid, pending })
    }
  })
})

describe("who can record a payment", () => {
  const body = { amount: 1, method: "Cash" }
  const count = () => (sql.prepare("SELECT COUNT(*) AS n FROM payments").get() as { n: number }).n
  const url = (n: number) => `/api/orders/${orderId(n)}/payments`

  it("is the owner, admin, sales, and accountant", () => {
    expect(roles.filter(canRecordPayment).sort()).toEqual(["accountant", "admin", "ceo", "sales_executive", "sales_manager"])
  })

  it.each(roles.filter((role) => !canRecordPayment(role)))("%s is refused", async (role) => {
    const user = await signInAs(role)
    const before = count()
    const response = await user.post(url(125)).send(body).expect(403)
    expect(response.body).toEqual({ error: "Your role cannot record payments." })
    expect(count()).toBe(before)
  })

  it("lets a sales executive record on their own order only", async () => {
    const executive = await signInAs("sales_executive")
    const before = count()
    const response = await executive.post(url(122)).send(body).expect(404) // another person's order
    expect(response.body).toEqual({ error: "Order not found." })
    expect(count()).toBe(before)
    await executive.post(url(125)).send(body).expect(201)
    expect(count()).toBe(before + 1)
  })

  it.each([
    ["faisal@abctrading.qa", 125, 122],
    ["sara@katara.net", 122, 125],
  ])("lets %s record nothing, on their own order or another", async (email, own, other) => {
    const customer = await signIn(email)
    const before = count()
    await customer.post(url(own)).send(body).expect(403)
    await customer.post(url(other)).send(body).expect(404)
    expect(count()).toBe(before)
  })
})

describe("summary numbers", () => {
  beforeAll(seed)

  it("match the sample company, added up by hand", async () => {
    expect(await overview()).toMatchObject({
      collectedToday: 14000, // 2,000 on order 121 and 12,000 on order 128
      outstanding: 31050,
      ordersWithBalance: 9,
    })
  })

  it("counts a payment in the month it is dated, until it is voided", async () => {
    const firstOfMonth = `${todayISO().slice(0, 7)}-01`
    const lastMonth = shiftDate(-1, firstOfMonth)
    const todayShare = firstOfMonth === todayISO() ? 10 : 0
    const accountant = await signInAs("accountant")
    const start = await overview()
    const record = (amount: number, date: string) => accountant.post(`/api/orders/${orderId(128)}/payments`).send({ amount, method: "Cash", date }).expect(201)
    const payments = (await record(10, firstOfMonth)).body.order.payments as { id: string; amount: number }[]
    await record(20, lastMonth)

    const after = await overview()
    expect(after.collectedThisMonth).toBe(start.collectedThisMonth + 10)
    expect(after.collectedToday).toBe(start.collectedToday + todayShare)
    expect(after.outstanding).toBe(start.outstanding - 30)

    const id = payments.find((payment) => payment.amount === 10)!.id
    await accountant.post(`/api/orders/${orderId(128)}/payments/${id}/void`).send({ reason: "Entered twice" }).expect(200)
    const voided = await overview()
    expect(voided.collectedThisMonth).toBe(start.collectedThisMonth)
    expect(voided.collectedToday).toBe(start.collectedToday)
    expect(voided.outstanding).toBe(start.outstanding - 20)
  })

  it("drops an order from the count once it is paid", async () => {
    const accountant = await signInAs("accountant")
    const start = await overview()
    const row = rowFor(start, orderId(126))!
    await accountant.post(`/api/orders/${orderId(126)}/payments`).send({ amount: row.pending, method: "Card" }).expect(201)
    const after = await overview()
    expect(after.ordersWithBalance).toBe(start.ordersWithBalance - 1)
    expect(after.outstanding).toBe(start.outstanding - row.pending)
  })
})
