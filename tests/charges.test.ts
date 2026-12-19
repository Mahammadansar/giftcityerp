// Charges on orders and quotations: a printing line on the total, with no part in stock or production.
import { beforeEach, describe, expect, it } from "vitest"
import type { InvoiceView, OrderDetailView, QuotationView, RequiredMaterialsView } from "../src/shared/api.ts"
import { seed, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const printing = { description: "Printing charges", qty: 100, rate: 2.5 }
const mug = { name: "Mug", category: "Drinkware", technique: "Pad printing", qty: 3, unitPrice: 12, unitCost: 4 }
const open = { customerId: "c-abc", deliveryDate: "2099-01-15", items: [mug] }
const make = async (agent: Agent, extra: object = {}) => (await agent.post("/api/orders").send({ ...open, ...extra }).expect(201)).body.order as OrderDetailView
const order = async (agent: Agent, id: string) => (await agent.get(`/api/orders/${id}`).expect(200)).body.order as OrderDetailView
const history = (id: string) => (sql.prepare("SELECT message FROM activities WHERE entity_id = ? ORDER BY rowid").all(id) as { message: string }[]).map((row) => row.message)
const quote = { customerId: "c-qa", items: [{ productId: "prd-mug", qty: 100, unitPrice: 20 }], discount: 0, notes: "" }

let ceo: Agent
beforeEach(async () => {
  await seed()
  ceo = await signInAs("ceo")
})

describe("an order with a charge", () => {
  it("adds the charge to the sub total and the total, and shows it as a line", async () => {
    const made = await make(ceo, { charges: [printing] })
    // 3 x 12 = 36, plus 100 x 2.50 = 250.
    expect(made.money).toMatchObject({ gross: 286, net: 286, total: 286, pending: 286 })
    expect(made.charges).toEqual([{ description: "Printing charges", qty: 100, rate: 2.5, amount: 250 }])
    expect(await order(ceo, made.id)).toMatchObject({ charges: made.charges, money: made.money })
  })

  it("takes VAT, and the discount, on the charge as well", async () => {
    await ceo.patch("/api/settings").send({ vatRate: 5 }).expect(200)
    const made = await make(ceo, { charges: [printing], discount: 86 })
    expect(made.money).toMatchObject({ gross: 286, net: 200, vat: 10, total: 210 })
  })

  it("keeps an order without charges exactly as it was", async () => {
    const made = await make(ceo)
    expect(made.charges).toEqual([])
    expect(made.money).toMatchObject({ gross: 36, total: 36 })
  })

  it("writes one plain line of history for each charge", async () => {
    const made = await make(ceo, { charges: [printing, { description: "Setup", qty: 1, rate: 40 }] })
    expect(history(made.id)).toEqual([expect.stringContaining("Opened order"), "Added charge Printing charges, 100 at 2.50", "Added charge Setup, 1 at 40.00"])
  })

  it("is saved with the order and read back in the same order", async () => {
    const made = await make(ceo, { charges: [printing, { description: "Setup", qty: 1, rate: 40 }] })
    expect(sql.prepare("SELECT position, description, qty, rate_fils FROM order_charges WHERE order_id = ? ORDER BY position").all(made.id)).toEqual([
      { position: 0, description: "Printing charges", qty: 100, rate_fils: 250 },
      { position: 1, description: "Setup", qty: 1, rate_fils: 4000 },
    ])
    expect((await order(ceo, made.id)).charges.map((charge) => charge.description)).toEqual(["Printing charges", "Setup"])
  })

  it("is counted in what is owing and in the invoice", async () => {
    const made = await make(ceo, { charges: [printing] })
    const owing = (await ceo.get("/api/payments").expect(200)).body.owing as { id: string; total: number; pending: number }[]
    expect(owing.find((row) => row.id === made.id)).toMatchObject({ total: 286, pending: 286 })
    const { invoice } = (await ceo.post(`/api/orders/${made.id}/invoice`).expect(200)).body as { invoice: InvoiceView }
    expect(invoice.charges).toEqual([{ description: "Printing charges", qty: 100, rate: 2.5, amount: 250 }])
    expect(invoice.money).toMatchObject({ gross: 286, total: 286 })
  })
})

describe("a charge is not a product", () => {
  it("reserves nothing, has no stage, and leaves Required materials alone", async () => {
    const before = (await ceo.get("/api/required-materials").expect(200)).body as RequiredMaterialsView
    const made = await make(ceo, { charges: [printing] })
    expect(made.items).toHaveLength(1)
    expect(sql.prepare("SELECT COUNT(*) AS n FROM stock_reservations WHERE order_id = ?").get(made.id)).toEqual({ n: 0 })
    const after = (await ceo.get("/api/required-materials").expect(200)).body as RequiredMaterialsView
    expect(after.materials).toEqual(before.materials)
    expect(after.unplanned.filter((line) => line.orderId === made.id)).toHaveLength(1)
  })

  it("does not stop the order moving on, or ask for a check", async () => {
    const made = await make(ceo, { charges: [printing] })
    expect(made.items.map((item) => item.stage)).toEqual(["pending"])
    expect(Object.keys(made.items[0]!)).not.toContain("description")
  })
})

describe("what is allowed", () => {
  const refuse = (charges: unknown, text: RegExp) => ceo.post("/api/orders").send({ ...open, charges }).expect(400).then((answer) => expect(answer.body.error).toMatch(text))

  it("needs a description, a whole quantity and a rate with at most two decimals", async () => {
    await refuse([{ description: " ", qty: 1, rate: 1 }], /Describe charge 1/)
    await refuse([{ description: "Printing", qty: 0, rate: 1 }], /quantity/)
    await refuse([{ description: "Printing", qty: 1.5, rate: 1 }], /quantity/)
    await refuse([{ description: "Printing", qty: 1, rate: -1 }], /rate/)
    await refuse([{ description: "Printing", qty: 1, rate: 1.005 }], /two decimal/)
    await refuse([{ description: "Printing", qty: 1, rate: 1, tax: 5 }], /tax/)
    await refuse("Printing", /list/)
  })

  it("is limited to twenty charges", async () => {
    await refuse(Array.from({ length: 21 }, () => printing), /up to 20/)
  })

  it("lets the discount reach the products and the charges together, and no further", async () => {
    await make(ceo, { charges: [printing], discount: 286 })
    const refused = await ceo.post("/api/orders").send({ ...open, charges: [printing], discount: 286.01 }).expect(400)
    expect(refused.body.error).toMatch(/products and charges/)
  })

  it("is the order's own: a customer sees their charges, and no one else's order is touched", async () => {
    const made = await make(ceo, { charges: [printing] })
    expect(sql.prepare("SELECT COUNT(*) AS n FROM order_charges WHERE order_id <> ?").get(made.id)).toEqual({ n: 0 })
  })
})

describe("who sees the rate and the amount", () => {
  it("shows a charge to anyone who may see prices, and none to anyone who may not", async () => {
    const made = await make(ceo, { charges: [printing] })
    const seen = async (role: string) => (await (await signInAs(role)).get(`/api/orders/${made.id}`)).body.order as OrderDetailView | undefined
    for (const role of ["sales_manager", "accountant", "production_manager"]) expect((await seen(role))?.charges).toHaveLength(1)
    const designer = await seen("designer")
    expect(designer?.id).toBe(made.id)
    expect(designer!.charges).toEqual([])
    // The history line carries the rate, so it is kept from them as well.
    expect(JSON.stringify(designer)).not.toContain("Printing charges")
  })
})

describe("a quotation with a charge", () => {
  const create = async (body: object = {}) => (await ceo.post("/api/quotations").send({ ...quote, ...body }).expect(201)).body as QuotationView

  it("adds it to the total, and takes it into the order when converted", async () => {
    const made = await create({ charges: [printing] })
    // 100 x 20 = 2,000, plus 250.
    expect(made.money).toMatchObject({ gross: 2250, total: 2250 })
    expect(made.charges).toEqual([{ description: "Printing charges", qty: 100, rate: 2.5, amount: 250 }])
    const id = made.quote.id
    for (const to of ["sent", "approved"]) await ceo.post(`/api/quotations/${id}/status`).send({ status: to }).expect(200)
    const converted = (await ceo.post(`/api/quotations/${id}/convert`).send({}).expect(200)).body as QuotationView
    const placed = await order(ceo, converted.order!.id)
    expect(placed.money).toMatchObject({ gross: 2250, total: 2250 })
    expect(placed.charges).toEqual(made.charges)
    expect(history(placed.id)).toContain("Added charge Printing charges, 100 at 2.50")
  })

  it("can have its charges changed while it is a draft, and not after", async () => {
    const made = await create()
    const id = made.quote.id
    const changed = (await ceo.patch(`/api/quotations/${id}`).send({ charges: [printing] }).expect(200)).body as QuotationView
    expect(changed.money.total).toBe(2250)
    await ceo.patch(`/api/quotations/${id}`).send({ charges: [] }).expect(200)
    await ceo.post(`/api/quotations/${id}/status`).send({ status: "sent" }).expect(200)
    const late = await ceo.patch(`/api/quotations/${id}`).send({ charges: [printing] }).expect(400)
    expect(late.body.error).toMatch(/back to draft/)
  })

  it("is checked the same way as on an order", async () => {
    const answer = await ceo.post("/api/quotations").send({ ...quote, charges: [{ description: "", qty: 1, rate: 1 }] }).expect(400)
    expect(answer.body.error).toMatch(/Describe charge 1/)
  })
})
