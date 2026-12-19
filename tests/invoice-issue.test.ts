// The invoice of an order: given its number the first time it is opened, then the same for good.
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import type { InvoiceView, OrderDetailView, OrderSummary } from "../src/shared/api.ts"
import { seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>
const year = String(new Date().getFullYear())
const number = (n: number, short = false) => `INV-${short ? year.slice(2) : year}-${String(n).padStart(5, "0")}`
const open = (agent: Agent, id: string) => agent.post(`/api/orders/${id}/invoice`)
const stored = (id: string, tenant = "giftcity") => sql.prepare("SELECT invoice_no, invoice_date FROM orders WHERE tenant_id = ? AND id = ?").get(tenant, id) as { invoice_no: string; invoice_date: string }
const counter = (kind = "INV", tenant = "giftcity") => (sql.prepare("SELECT value FROM counters WHERE tenant_id = ? AND kind = ? AND year = ?").get(tenant, kind, Number(year)) as { value: number } | undefined)?.value

let ceo: Agent
let free: OrderSummary[] = []
/** The one open order each of the two customers with a login has, kept apart from the others. */
let abc: OrderSummary
let kat: OrderSummary
/** Orders nobody has opened an invoice for yet, one for each test that needs its own. */
const next = () => free.shift()!
/** A new order with no payment, which can still be cancelled. */
const fresh = async () =>
  ((await ceo.post("/api/orders").send({ customerId: "c-abc", deliveryDate: `${Number(year) + 1}-01-15`, items: [{ name: "Mug", category: "Drinkware", technique: "Pad printing", qty: 3, unitPrice: 12, unitCost: 4 }] }).expect(201)).body.order as OrderDetailView)

beforeAll(async () => {
  await seed()
  ceo = await signInAs("ceo")
  const all = ((await ceo.get("/api/orders").expect(200)).body.orders as OrderSummary[]).filter((order) => !order.cancelledAt)
  abc = all.find((order) => order.customer?.id === "c-abc")!
  kat = all.find((order) => order.customer?.id === "c-kat")!
  free = all.filter((order) => order !== abc && order !== kat)
})

describe("the number of an invoice", () => {
  it("is given on the first opening, and is the same every time after", async () => {
    const order = next()
    expect(stored(order.id)).toEqual({ invoice_no: "", invoice_date: "" })
    const first = (await open(ceo, order.id).expect(200)).body.invoice as InvoiceView
    expect(first.number).toBe(number(1))
    expect(first.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(stored(order.id)).toEqual({ invoice_no: first.number, invoice_date: first.date })
    const again = (await open(ceo, order.id).expect(200)).body.invoice as InvoiceView
    expect(again.number).toBe(first.number)
    expect(again.date).toBe(first.date)
    expect(counter()).toBe(1)
  })

  it("is written once in the order's activity", async () => {
    const order = next()
    const issued = (await open(ceo, order.id).expect(200)).body.invoice as InvoiceView
    await open(ceo, order.id).expect(200)
    const detail = (await ceo.get(`/api/orders/${order.id}`).expect(200)).body.order as OrderDetailView
    expect(detail.activity.filter((entry) => entry.message.startsWith("Invoice "))).toEqual([expect.objectContaining({ message: `Invoice ${issued.number} issued`, actor: "Layla Al-Thani" })])
  })

  it("is one number when two people open the same invoice at the same moment", async () => {
    const order = next()
    const before = counter()!
    const [a, b] = await Promise.all([open(ceo, order.id), open(await signInAs("admin"), order.id)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.invoice.number).toBe(b.body.invoice.number)
    expect(counter()).toBe(before + 1)
    const detail = (await ceo.get(`/api/orders/${order.id}`).expect(200)).body.order as OrderDetailView
    expect(detail.activity.filter((entry) => entry.message.startsWith("Invoice "))).toHaveLength(1)
  })

  it("is two different numbers for two orders opened at the same moment, with none left out", async () => {
    const [one, two] = [next(), next()]
    const before = counter()!
    const [a, b] = await Promise.all([open(ceo, one.id), open(ceo, two.id)])
    const numbers = [a.body.invoice.number, b.body.invoice.number].toSorted()
    expect(numbers).toEqual([number(before + 1), number(before + 2)])
    expect(counter()).toBe(before + 2)
  })

  it("stays with the order when the order is cancelled, and is not given to another", async () => {
    const order = await fresh()
    const issued = (await open(ceo, order.id).expect(200)).body.invoice as InvoiceView
    await ceo.post(`/api/orders/${order.id}/cancel`).send({ reason: "Customer left" }).expect(200)
    expect(stored(order.id).invoice_no).toBe(issued.number)
    const refused = await open(ceo, order.id).expect(409)
    expect(refused.body.error).toMatch(/cancelled/)
    const following = (await open(ceo, next().id).expect(200)).body.invoice as InvoiceView
    const serial = (n: string) => Number(n.split("-")[2])
    expect(serial(following.number)).toBe(serial(issued.number) + 1)
  })

  it("is never given to an order that was cancelled before it had one", async () => {
    const order = await fresh()
    await ceo.post(`/api/orders/${order.id}/cancel`).send({ reason: "Duplicate" }).expect(200)
    const before = counter()
    await open(ceo, order.id).expect(409)
    expect(stored(order.id).invoice_no).toBe("")
    expect(counter()).toBe(before)
  })

  it("is counted separately for each company", async () => {
    await restoreSample("pearl")
    const owner = await signIn("dana@pearlprints.example")
    const mine = ((await owner.get("/api/orders").expect(200)).body.orders as OrderSummary[]).find((order) => !order.cancelledAt)!
    const gift = counter()!
    expect(gift).toBeGreaterThan(1)
    const issued = (await open(owner, mine.id).expect(200)).body.invoice as InvoiceView
    expect(issued.number).toBe(number(1))
    expect(counter("INV", "pearl")).toBe(1)
    expect(counter()).toBe(gift)
  })
})

describe("who can open an invoice", () => {
  it("refuses the roles that do not see prices", async () => {
    for (const role of ["designer", "production_staff", "delivery"] as const) {
      const response = await open(await signInAs(role), next().id)
      expect(response.status, role).toBe(403)
      expect(response.body.error).toMatch(/cannot open invoices/)
    }
  })

  it("refuses someone who is not signed in", async () => {
    const { default: request } = await import("supertest")
    const { app } = await import("./server.ts")
    await request(app).post(`/api/orders/${next().id}/invoice`).expect(401)
  })

  it("gives a customer the invoice of their own order, and treats another customer's as missing", async () => {
    const faisal = await signIn("faisal@abctrading.qa")
    const [mine, theirs] = [abc, kat]
    const invoice = (await open(faisal, mine.id).expect(200)).body.invoice as InvoiceView
    expect(invoice.party).toBe(mine.customer!.company)
    const response = await open(faisal, theirs.id).expect(404)
    expect(response.body.error).toBe("Order not found.")
    expect(stored(theirs.id).invoice_no).toBe("")
  })

  it("says an order that does not exist is not found", async () => {
    await open(ceo, "GC-1999-99999").expect(404)
  })
})

describe("the figures on an invoice", () => {
  const draft = (over: Record<string, unknown>) => ({
    customerId: "c-abc",
    deliveryDate: `${Number(year) + 1}-01-15`,
    items: [
      { name: "Mug", category: "Drinkware", technique: "Pad printing", qty: 7, unitPrice: 12.35, unitCost: 4 },
      { name: "Pen", category: "Writing", technique: "Engraving", qty: 13, unitPrice: 3.1, unitCost: 1 },
    ],
    ...over,
  })

  for (const [label, extra] of [
    ["no discount and no VAT", { vatRate: 0 }],
    ["a discount and no VAT", { vatRate: 0, discount: 10.5 }],
    ["VAT and no discount", { vatRate: 5 }],
    ["a discount and VAT", { vatRate: 5, discount: 10.5 }],
    ["a VAT rate with two decimals that rounds", { vatRate: 7.35, discount: 0.01 }],
  ] as const) {
    it(`equals the order's total with ${label}`, async () => {
      const created = (await ceo.post("/api/orders").send(draft(extra)).expect(201)).body.order as OrderDetailView
      const invoice = (await open(ceo, created.id).expect(200)).body.invoice as InvoiceView
      const order = (await ceo.get(`/api/orders/${created.id}`).expect(200)).body.order as OrderDetailView
      expect(invoice.money.total).toBe(order.money!.total)
      expect(invoice.money.vat).toBe(order.money!.vat)
      expect(invoice.money.gross).toBe(order.money!.gross)
      expect(invoice.money.discount).toBe(order.money!.discount)
      // The lines are the order's lines, and they add up to the same total in whole fils.
      const fils = (value: number) => Math.round(value * 100)
      const gross = invoice.lines.reduce((sum, line) => sum + line.qty * fils(line.unitPrice), 0)
      expect(gross).toBe(fils(invoice.money.gross))
      const net = Math.max(0, gross - fils(invoice.money.discount))
      expect(net + fils(invoice.money.vat)).toBe(fils(invoice.money.total))
      expect(invoice.vatRate).toBe(order.vatRate)
      if (!extra.vatRate) expect(invoice.money.vat).toBe(0)
    })
  }
})

describe("the year in a number", () => {
  it("is two digits once the company asks for it, for the invoice number and the Ref line", async () => {
    const quoted = free.find((order) => order.quotationId) ?? null
    const order = quoted ?? next()
    if (quoted) free.splice(free.indexOf(quoted), 1)
    const before = counter()!
    await ceo.patch("/api/settings").send({ shortYear: true }).expect(200)
    const invoice = (await open(ceo, order.id).expect(200)).body.invoice as InvoiceView
    expect(invoice.number).toBe(number(before + 1, true))
    expect(invoice.reference).toBe((order.quotationId || order.id).replace(/-\d{4}-/, `-${year.slice(2)}-`))
    expect(counter()).toBe(before + 1)
    await ceo.patch("/api/settings").send({ shortYear: false }).expect(200)
    // A number already given does not change with the setting.
    expect(((await open(ceo, order.id).expect(200)).body.invoice as InvoiceView).number).toBe(invoice.number)
  })

  it("is a setting only a company manager can change, and only to true or false", async () => {
    await ceo.patch("/api/settings").send({ shortYear: "yes" }).expect(400)
    await (await signInAs("sales_manager")).patch("/api/settings").send({ shortYear: true }).expect(403)
  })
})
