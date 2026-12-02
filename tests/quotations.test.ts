// Quotations: who can open them, writing and editing them, statuses, expiry, VAT, and turning one into an order.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import { beforeEach, describe, expect, it } from "vitest"
import { upgradeQuotations } from "../server/data/quotation-upgrade.ts"
import { addNewPermissions } from "../server/data/roles.ts"
import { restoreSample } from "../server/data/samples.ts"
import { tenantData } from "../server/data/tenant.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessRoles, QuotationsView, QuotationView, QuoteOptions } from "../src/shared/api.ts"
import { orderId, seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const year = new Date().getFullYear()
const qt = (n: number) => `QT-${year}-${String(n).padStart(5, "0")}`
const lines = [{ productId: "prd-mug", qty: 100, unitPrice: 20 }, { productId: "prd-pen", qty: 50, unitPrice: 10 }]
// 2,000 + 500 = 2,500 gross.
const draft = { customerId: "c-qa", items: lines, discount: 100, notes: "Winter gifts" }
const view = async (agent: Agent, id: string) => (await agent.get(`/api/quotations/${id}`).expect(200)).body as QuotationView
const list = async (agent: Agent, query = "") => (await agent.get(`/api/quotations${query}`).expect(200)).body as QuotationsView
const ids = (body: QuotationsView) => body.quotations.map((entry) => entry.id).sort()
const create = async (agent: Agent, body: object = draft) => (await agent.post("/api/quotations").send(body).expect(201)).body as QuotationView
const status = (agent: Agent, id: string, to: string) => agent.post(`/api/quotations/${id}/status`).send({ status: to })
const move = async (agent: Agent, id: string, ...steps: string[]) => {
  for (const to of steps) await status(agent, id, to).expect(200)
}
const past = (id: string) => sql.prepare("UPDATE quotations SET valid_until = '2020-01-01' WHERE tenant_id = 'giftcity' AND id = ?").run(id)
const setVat = (agent: Agent, rate: number) => agent.patch("/api/settings").send({ vatRate: rate }).expect(200)
const stored = (id: string) => sql.prepare("SELECT status, vat_rate_bp, order_id FROM quotations WHERE tenant_id = 'giftcity' AND id = ?").get(id)
const fortnight = (today: string) => {
  const day = new Date(`${today}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 14)
  return day.toISOString().slice(0, 10)
}

let ceo: Agent
let manager: Agent
let exec: Agent
beforeEach(async () => {
  await seed()
  await restoreSample("pearl")
  ceo = await signInAs("ceo")
  manager = await signInAs("sales_manager")
  exec = await signInAs("sales_executive")
})

describe("who can open quotations", () => {
  it("shows everyone's to the owner and the sales manager", async () => {
    for (const agent of [ceo, manager]) expect(ids(await list(agent))).toEqual([qt(87), qt(88), qt(89), qt(90)])
  })

  it("shows a sales executive only their own", async () => {
    const body = await list(exec)
    expect(ids(body)).toEqual([qt(89), qt(90)])
    expect(body).toMatchObject({ canAdd: true, manageAll: false, owners: [] })
    await exec.get(`/api/quotations/${qt(88)}`).expect(404)
  })

  it.each(["accountant", "designer", "production_staff", "delivery", "store_manager", "customer", "production_manager"] as const)("keeps %s out", async (role) => {
    const agent = await signInAs(role)
    await agent.get("/api/quotations").expect(403)
    await agent.get(`/api/quotations/${qt(90)}`).expect(403)
    await agent.get("/api/quotations/options").expect(403)
    await agent.post("/api/quotations").send(draft).expect(403)
    await agent.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(403)
  })
})

describe("the list", () => {
  it("searches by number, customer, owner, notes and product", async () => {
    expect(ids(await list(ceo, "?q=commercial"))).toEqual([qt(89)])
    expect(ids(await list(ceo, `?q=${qt(88)}`))).toEqual([qt(88)])
    expect(ids(await list(ceo, "?q=hamad"))).toEqual([qt(89), qt(90)])
    expect(ids(await list(ceo, "?q=notebook+discount"))).toEqual([qt(89)])
    expect(ids(await list(ceo, "?q=crystal"))).toEqual([qt(88)])
  })

  it("filters by status, customer and owner", async () => {
    expect(ids(await list(ceo, "?status=approved"))).toEqual([qt(90)])
    expect(ids(await list(ceo, "?status=converted"))).toEqual([qt(87)])
    expect(ids(await list(ceo, "?customer=c-qe"))).toEqual([qt(87), qt(88)])
    expect(ids(await list(ceo, "?owner=u-exec"))).toEqual([qt(89), qt(90)])
    expect((await list(ceo)).customers.map((customer) => customer.id)).toEqual(["c-bal", "c-cb", "c-qe"])
    await ceo.get("/api/quotations?status=void").expect(400)
  })

  it("offers owners to someone who manages all quotations, and no one else", async () => {
    expect((await list(manager)).owners.map((owner) => owner.id)).toEqual(expect.arrayContaining(["u-sales", "u-exec"]))
    expect((await list(exec)).owners).toEqual([])
  })

  it("works out expired from the validity date and files it under that filter", async () => {
    past(qt(89))
    const body = await list(ceo, "?status=expired")
    expect(body.quotations.map((entry) => [entry.id, entry.status, entry.state])).toEqual([[qt(89), "sent", "expired"]])
    expect(ids(await list(ceo, "?status=sent"))).toEqual([])
    // A converted quotation never expires, whatever its date.
    past(qt(87))
    expect((await list(ceo, "?status=converted")).quotations[0]).toMatchObject({ id: qt(87), state: "converted" })
  })
})

describe("writing a quotation", () => {
  it("takes lines from the catalog, keeps the changed price, and numbers it per company", async () => {
    const made = await create(manager)
    expect(made.quote).toMatchObject({ id: qt(91), company: "Qatar Airways Corporate", status: "draft", state: "draft", salespersonId: "u-sales", orderId: "", discount: 100, notes: "Winter gifts" })
    expect(made.items).toMatchObject([
      { productId: "prd-mug", name: "Ceramic mug", category: "Drinkware", technique: "Pad printing", qty: 100, unitPrice: 20, unitCost: 8, total: 2000 },
      { productId: "prd-pen", name: "Metal pen", qty: 50, unitPrice: 10, unitCost: 4, total: 500 },
    ])
    expect(made.money).toMatchObject({ gross: 2500, discount: 100, net: 2400, vat: 0, total: 2400, cost: 1000, profit: 1400 })
    expect(made.activity.map((entry) => entry.message)).toEqual([`Drafted quotation ${qt(91)} for Qatar Airways Corporate.`])
    // Another company numbers its own.
    const pearl = await signIn("dana@pearlprints.example")
    const options = (await pearl.get("/api/quotations/options").expect(200)).body as QuoteOptions
    const first = (await pearl.post("/api/quotations").send({ customerId: "c-abc", items: [{ productId: options.catalog[0]!.productId, qty: 1, unitPrice: 1 }] }).expect(201)).body as QuotationView
    expect(first.quote.id).toBe(qt(1))
  })

  it("defaults the validity to two weeks and the owner to the writer", async () => {
    const made = await create(exec, { customerId: "c-abc", items: lines })
    const options = (await exec.get("/api/quotations/options").expect(200)).body as QuoteOptions
    expect(made.quote).toMatchObject({ salespersonId: "u-exec", validUntil: fortnight(options.today) })
  })

  it("puts a sales executive's quotation on their own book, and gives the owner choice to those who manage all", async () => {
    expect((await create(exec, { ...draft, customerId: "c-abc", salespersonId: "u-sales" })).quote.salespersonId).toBe("u-exec")
    expect((await create(manager, { ...draft, salespersonId: "u-exec" })).quote.salespersonId).toBe("u-exec")
    const refused = await manager.post("/api/quotations").send({ ...draft, salespersonId: "u-acc" }).expect(400)
    expect(refused.body.error).toMatch(/salesperson/)
  })

  it("refuses what cannot be quoted", async () => {
    const bad = async (body: object, message: RegExp) => {
      const response = await manager.post("/api/quotations").send({ ...draft, ...body }).expect(400)
      expect(response.body.error).toMatch(message)
    }
    await bad({ items: [{ productId: "prd-nope", qty: 1, unitPrice: 1 }] }, /catalog/)
    await bad({ items: [] }, /list/i)
    await bad({ items: [{ productId: "prd-mug", qty: 0, unitPrice: 1 }] }, /quantity/i)
    await bad({ items: [{ productId: "prd-mug", qty: 1.5, unitPrice: 1 }] }, /quantity/i)
    await bad({ items: [{ productId: "prd-mug", qty: 1, unitPrice: -1 }] }, /price/i)
    await bad({ discount: 2501 }, /discount/i)
    await bad({ validUntil: "2020-01-01" }, /past/)
    await bad({ validUntil: "next week" }, /date/i)
    await bad({ customerId: "" }, /customer/i)
    await bad({ customerId: "nobody" }, /customer/i)
    // The cost is the product's. A quotation cannot set its own.
    await bad({ items: [{ productId: "prd-mug", qty: 1, unitPrice: 1, unitCost: 0 }] }, /unitCost/)
    await bad({ status: "approved" }, /status/)
  })

  it("will not quote a customer on another salesperson's book, or a switched off one", async () => {
    const refused = await exec.post("/api/quotations").send(draft).expect(400)
    expect(refused.body.error).toContain("another salesperson's book")
    await ceo.patch("/api/customers/c-qa").send({ active: false }).expect(200)
    expect((await manager.post("/api/quotations").send(draft).expect(400)).body.error).toContain("switched off")
    const options = (await manager.get("/api/quotations/options").expect(200)).body as QuoteOptions
    expect(options.customers.map((customer) => customer.id)).not.toContain("c-qa")
  })

  it("offers the catalog with prices and whether it holds material", async () => {
    const options = (await manager.get("/api/quotations/options").expect(200)).body as QuoteOptions
    expect(options.catalog.find((item) => item.productId === "prd-mug")).toMatchObject({ name: "Ceramic mug", unitPrice: 18, unitCost: 8, reserves: true })
    expect(options.catalog.find((item) => item.productId === "prd-award")).toMatchObject({ reserves: false })
  })
})

describe("cost and profit", () => {
  async function signInWith(name: string, permissions: Record<string, string>) {
    const created = await ceo.post("/api/access/roles").send({ name, permissions }).expect(201)
    const role = (created.body as AccessRoles).roles.find((entry) => entry.name === name)!
    const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
    await ceo.post("/api/access/users").send({ name, email, role: role.id, password: DEMO_PASSWORD }).expect(201)
    return signIn(email)
  }

  it("are shown only to someone with cost.view", async () => {
    const writer = await signInWith("Quote writer", { "office.access": "all", "customers.view": "all", "quotations.view": "all", "quotations.manage": "all", "prices.view": "all" })
    const made = await create(writer)
    expect(made.money).not.toHaveProperty("cost")
    expect(made.money).not.toHaveProperty("profit")
    expect(made.items.every((item) => !("unitCost" in item))).toBe(true)
    expect(((await writer.get("/api/quotations/options").expect(200)).body as QuoteOptions).catalog[0]).not.toHaveProperty("unitCost")
    expect((await view(ceo, made.quote.id)).money).toMatchObject({ cost: 1000, profit: 1400 })
  })

  it("and a role without prices.view cannot open quotations at all", async () => {
    const reader = await signInWith("No prices", { "office.access": "all", "quotations.view": "all" })
    await reader.get("/api/quotations").expect(403)
  })
})

describe("the quotation page", () => {
  it("shows lines, totals, the linked order, and the moves this person can make", async () => {
    const page = await view(ceo, qt(87))
    expect(page.quote).toMatchObject({ status: "converted", orderId: orderId(118), lines: 1 })
    expect(page.order).toMatchObject({ id: orderId(118), cancelled: false })
    expect(page.money).toMatchObject({ gross: 7200, net: 7200, vat: 0, total: 7200 })
    expect(page).toMatchObject({ moves: [], canEdit: false, canConvert: false })
    expect(await view(manager, qt(88))).toMatchObject({ moves: ["sent", "rejected"], canEdit: true, validityOnly: false, canConvert: false })
    expect(await view(exec, qt(90))).toMatchObject({ moves: ["rejected"], canEdit: true, validityOnly: true, canConvert: true })
  })
})

describe("statuses", () => {
  it("follows only the allowed moves", async () => {
    const id = qt(88)
    await status(manager, id, "approved").expect(400)
    await status(manager, id, "converted").expect(400)
    await status(manager, id, "expired").expect(400)
    await move(manager, id, "sent", "approved")
    expect((await status(manager, id, "sent").expect(400)).body.error).toBe("A approved quotation cannot become sent.")
    expect((await status(manager, id, "draft").expect(400)).body.error).toContain("cannot become draft")
    await move(manager, id, "rejected", "draft", "sent", "draft")
    expect(stored(id)).toMatchObject({ status: "draft" })
  })

  it("leaves a converted quotation alone", async () => {
    for (const to of ["draft", "sent", "approved", "rejected"]) expect((await status(ceo, qt(87), to).expect(400)).body.error).toBe("This quotation is already an order.")
  })

  it("records every move, and does nothing when asked for the status it already has", async () => {
    const id = qt(88)
    await move(manager, id, "sent")
    const again = (await status(manager, id, "sent").expect(200)).body as QuotationView
    expect(again.activity.map((entry) => entry.message)).toEqual([`Quotation ${id} marked sent.`])
  })

  it("keeps a sales executive to their own, and others to a 404", async () => {
    await status(exec, qt(88), "sent").expect(404)
    await status(exec, qt(89), "approved").expect(200)
    await status(exec, qt(87), "rejected").expect(404)
  })
})

describe("expiry", () => {
  it("stops an expired quotation being sent, approved or converted, but not rejected or taken back", async () => {
    past(qt(88))
    expect((await status(manager, qt(88), "sent").expect(400)).body.error).toContain("expired on")
    past(qt(89))
    expect((await status(manager, qt(89), "approved").expect(400)).body.error).toContain("Extend its validity")
    past(qt(90))
    expect((await exec.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(400)).body.error).toContain("Extend its validity before converting")
    expect((await view(exec, qt(90))).canConvert).toBe(false)
    expect((await view(exec, qt(90))).moves).toEqual(["rejected"])
    await status(exec, qt(89), "draft").expect(200)
    await status(exec, qt(90), "rejected").expect(200)
  })

  it("is ended by extending the validity, even once sent", async () => {
    past(qt(89))
    const page = (await exec.patch(`/api/quotations/${qt(89)}`).send({ validUntil: "2099-01-01" }).expect(200)).body as QuotationView
    expect(page.quote).toMatchObject({ state: "sent", validUntil: "2099-01-01" })
    expect(page.activity[0]!.message).toBe(`Changed validity on quotation ${qt(89)}.`)
    expect((await exec.patch(`/api/quotations/${qt(89)}`).send({ validUntil: "2020-01-01" }).expect(400)).body.error).toMatch(/past/)
  })
})

describe("editing", () => {
  it("changes a draft's lines, discount, notes and customer", async () => {
    const made = await create(manager)
    const body = { items: [{ productId: "prd-award", qty: 10, unitPrice: 170 }], discount: 0, notes: "Awards", customerId: "c-qe" }
    const page = (await manager.patch(`/api/quotations/${made.quote.id}`).send(body).expect(200)).body as QuotationView
    expect(page.quote).toMatchObject({ company: "QatarEnergy", discount: 0, notes: "Awards" })
    expect(page.money.total).toBe(1700)
    expect(page.activity[0]!.message).toBe(`Changed customer, lines, discount, notes on quotation ${made.quote.id}.`)
  })

  it("does nothing, and says nothing, when nothing changed", async () => {
    const made = await create(manager)
    const same = (await manager.patch(`/api/quotations/${made.quote.id}`).send({ notes: "Winter gifts", discount: 100, items: lines }).expect(200)).body as QuotationView
    expect(same.activity).toHaveLength(1)
    await manager.patch(`/api/quotations/${made.quote.id}`).send({}).expect(400)
  })

  it("changes only the validity once sent, and nothing once rejected or converted", async () => {
    const refused = await manager.patch(`/api/quotations/${qt(89)}`).send({ notes: "New" }).expect(400)
    expect(refused.body.error).toContain("back to draft")
    await manager.patch(`/api/quotations/${qt(89)}`).send({ items: lines }).expect(400)
    await manager.patch(`/api/quotations/${qt(89)}`).send({ validUntil: "2099-02-02" }).expect(200)
    await move(manager, qt(88), "rejected")
    expect((await manager.patch(`/api/quotations/${qt(88)}`).send({ validUntil: "2099-02-02" }).expect(400)).body.error).toContain("Reopen")
    expect((await manager.patch(`/api/quotations/${qt(87)}`).send({ notes: "x" }).expect(400)).body.error).toContain("already an order")
  })

  it("keeps the salesperson as it is for a sales executive, and moves it for someone who manages all", async () => {
    const made = await create(exec, { customerId: "c-abc", items: lines })
    expect((await exec.patch(`/api/quotations/${made.quote.id}`).send({ salespersonId: "u-sales" }).expect(400)).body.error).toMatch(/all quotations/)
    const moved = (await manager.patch(`/api/quotations/${made.quote.id}`).send({ salespersonId: "u-sales" }).expect(200)).body as QuotationView
    expect(moved.quote.salespersonId).toBe("u-sales")
    await exec.get(`/api/quotations/${made.quote.id}`).expect(404)
  })

  it("keeps a sales executive to their own quotations", async () => {
    await exec.patch(`/api/quotations/${qt(88)}`).send({ notes: "x" }).expect(404)
    await exec.patch("/api/quotations/nobody").send({ notes: "x" }).expect(404)
  })
})

describe("VAT", () => {
  it("is taken from the company when the quotation is made", async () => {
    await setVat(ceo, 5)
    const made = await create(manager)
    expect(made.quote.vatRate).toBe(5)
    expect(made.money).toMatchObject({ net: 2400, vat: 120, total: 2520 })
    expect(stored(made.quote.id)).toMatchObject({ vat_rate_bp: 500 })
  })

  it("is taken again each time the draft is edited, and never once sent", async () => {
    const made = await create(manager)
    expect(made.quote.vatRate).toBe(0)
    await setVat(ceo, 5)
    expect((await view(manager, made.quote.id)).quote.vatRate).toBe(0)
    expect(((await manager.patch(`/api/quotations/${made.quote.id}`).send({ notes: "Edited" }).expect(200)).body as QuotationView).quote.vatRate).toBe(5)
    await move(manager, made.quote.id, "sent")
    await setVat(ceo, 7)
    // Extending the validity of a sent quotation leaves the rate alone, and so does everything after.
    expect(((await manager.patch(`/api/quotations/${made.quote.id}`).send({ validUntil: "2099-01-01" }).expect(200)).body as QuotationView).quote.vatRate).toBe(5)
    await move(manager, made.quote.id, "approved")
    expect((await view(manager, made.quote.id)).quote.vatRate).toBe(5)
  })

  it("is the rate the order is made with, so the totals agree", async () => {
    await setVat(ceo, 5)
    const made = await create(manager)
    await move(manager, made.quote.id, "sent", "approved")
    await setVat(ceo, 15)
    const converted = (await manager.post(`/api/quotations/${made.quote.id}/convert`).send({}).expect(200)).body as QuotationView
    const order = (await manager.get(`/api/orders/${converted.quote.orderId}`).expect(200)).body.order
    expect(order.vatRate).toBe(5)
    expect(order.money.total).toBe(converted.money.total)
    expect(order.money.total).toBe(2520)
  })
})

describe("turning a quotation into an order", () => {
  it("starts the order at Design, holds its materials, and links both ways", async () => {
    const page = (await exec.post(`/api/quotations/${qt(90)}/convert`).send({ deliveryDate: "2031-03-03" }).expect(200)).body as QuotationView
    const id = page.quote.orderId
    expect(id).toMatch(/^GC-\d{4}-\d{5}$/)
    expect(page.quote).toMatchObject({ status: "converted", state: "converted" })
    expect(page.order).toMatchObject({ id, stage: "design" })
    expect(page).toMatchObject({ moves: [], canEdit: false, canConvert: false })
    const order = (await exec.get(`/api/orders/${id}`).expect(200)).body.order
    expect(order).toMatchObject({ stage: "design", quotationId: qt(90), customerId: "c-bal", salespersonId: "u-exec", deliveryDate: "2031-03-03", instructions: "National Day staff gifts. Ready to convert." })
    expect(order.money.total).toBe(5600)
    expect(order.items.every((item: { stage: string }) => item.stage === "design")).toBe(true)
    expect(sql.prepare("SELECT stock_id, qty, status FROM stock_reservations WHERE order_id = ? ORDER BY stock_id").all(id)).toEqual([{ stock_id: "stk-mug", qty: 200, status: "held" }, { stock_id: "stk-pen", qty: 200, status: "held" }])
    expect(page.activity.map((entry) => entry.message)[0]).toBe(`Converted into order ${id}.`)
    expect(stored(qt(90))).toMatchObject({ status: "converted", order_id: id })
  })

  it("defaults the delivery to two weeks from today, and not in the past", async () => {
    const page = (await exec.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(200)).body as QuotationView
    const order = (await exec.get(`/api/orders/${page.quote.orderId}`).expect(200)).body.order
    const options = (await exec.get("/api/quotations/options").expect(200)).body as QuoteOptions
    expect(order.deliveryDate).toBe(fortnight(options.today))
    await manager.post(`/api/quotations/${qt(89)}/convert`).send({ deliveryDate: "2020-01-01" }).expect(400)
  })

  it("can be done only once", async () => {
    await exec.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(200)
    const again = await exec.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(400)
    expect(again.body.error).toBe("This quotation is already an order.")
    expect(sql.prepare("SELECT COUNT(*) AS n FROM orders WHERE tenant_id = 'giftcity' AND quotation_id = ?").get(qt(90))).toEqual({ n: 1 })
    // The earlier route gives the same answer.
    expect((await ceo.post(`/api/orders/from-quotation/${qt(90)}`).expect(400)).body.error).toBe("This quotation is already an order.")
  })

  it("is refused by the database too, for a second order on one quotation", () => {
    const first = sql.prepare("SELECT customer_id, salesperson_id FROM orders WHERE tenant_id = 'giftcity' AND quotation_id = ?").get(qt(87)) as { customer_id: string; salesperson_id: string }
    const insert = `INSERT INTO orders (tenant_id, id, customer_id, salesperson_id, created_at, delivery_date, stage, discount_fils, vat_rate_bp, instructions, address, artwork_status, artwork_note, production_team,
      qc_design, qc_quantity, qc_logo, qc_print, qc_damage, qc_packaging, qc_approved_by, quotation_id) VALUES ('giftcity', 'ORD-X', ?, ?, '2026-01-01', '2026-01-02', 'design', 0, 0, '', '', 'awaiting', '', 'Atelier', 0, 0, 0, 0, 0, 0, '', ?)`
    expect(() => sql.prepare(insert).run(first.customer_id, first.salesperson_id, qt(87))).toThrow(/UNIQUE/)
  })

  it("needs an approved quotation, on the person's book, for an active customer", async () => {
    expect((await manager.post(`/api/quotations/${qt(88)}/convert`).send({}).expect(400)).body.error).toContain("Approve the quotation")
    expect((await manager.post(`/api/quotations/${qt(89)}/convert`).send({}).expect(400)).body.error).toContain("Approve the quotation")
    await exec.post(`/api/quotations/${qt(88)}/convert`).send({}).expect(404)
    await ceo.patch("/api/customers/c-bal").send({ active: false }).expect(200)
    expect((await exec.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(400)).body.error).toContain("switched off")
    expect(stored(qt(90))).toMatchObject({ status: "approved", order_id: null })
  })

  it("is not possible on a quotation that is rejected", async () => {
    await move(exec, qt(90), "rejected")
    expect((await exec.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(400)).body.error).toContain("Approve the quotation")
  })
})

describe("the other company", () => {
  it("cannot see or change this company's quotations", async () => {
    const pearl = await signIn("dana@pearlprints.example")
    expect((await list(pearl)).quotations).toEqual([])
    await pearl.get(`/api/quotations/${qt(90)}`).expect(404)
    await pearl.patch(`/api/quotations/${qt(90)}`).send({ notes: "x" }).expect(404)
    await pearl.post(`/api/quotations/${qt(90)}/status`).send({ status: "rejected" }).expect(404)
    await pearl.post(`/api/quotations/${qt(90)}/convert`).send({}).expect(404)
    expect(stored(qt(90))).toMatchObject({ status: "approved" })
  })
})

describe("a database made before quotations could be rejected", () => {
  const schema = fs.readFileSync(path.join(import.meta.dirname, "..", "server", "data", "schema.sql"), "utf8")
  const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "quote-upgrade-"))

  /** A copy of the sample books with the quotation tables put back the way they were. */
  function oldDatabase(vatBp: number) {
    const file = path.join(folder(), "old.sqlite")
    sql.prepare("VACUUM INTO ?").run(file)
    const database = new Database(file)
    database.pragma("foreign_keys = OFF")
    // As the real upgrade does, so a table renamed here keeps the name other tables point at.
    database.pragma("legacy_alter_table = ON")
    database.exec(`
      UPDATE tenant_settings SET data = json_set(data, '$.vatRate', ${vatBp / 100}) WHERE tenant_id = 'giftcity';
      UPDATE orders SET vat_rate_bp = ${vatBp} WHERE tenant_id = 'giftcity' AND id = '${orderId(118)}';
      DROP INDEX ux_orders_quotation;
      DROP INDEX ix_quotations_customer;
      ALTER TABLE quotations RENAME TO new_quotations;
      ALTER TABLE quotation_items RENAME TO new_quotation_items;
      CREATE TABLE quotations (tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, customer_id TEXT NOT NULL, salesperson_id TEXT NOT NULL, created_at TEXT NOT NULL, valid_until TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('draft','sent','approved','converted')), discount_fils BIGINT NOT NULL, notes TEXT NOT NULL, order_id TEXT, PRIMARY KEY (tenant_id, id));
      CREATE TABLE quotation_items (tenant_id TEXT NOT NULL, quotation_id TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, qty INTEGER NOT NULL, unit_price_fils BIGINT NOT NULL,
        unit_cost_fils BIGINT NOT NULL, technique TEXT NOT NULL, product_id TEXT, PRIMARY KEY (tenant_id, quotation_id, position));
      INSERT INTO quotations SELECT tenant_id, id, customer_id, salesperson_id, created_at, valid_until, status, discount_fils, notes, order_id FROM new_quotations;
      INSERT INTO quotation_items SELECT tenant_id, quotation_id, position, name, category, qty, unit_price_fils, unit_cost_fils, technique, product_id FROM new_quotation_items;
      DROP TABLE new_quotation_items;
      DROP TABLE new_quotations;
    `)
    database.pragma("legacy_alter_table = OFF")
    database.pragma("foreign_keys = ON")
    return database
  }

  const snapshot = (database: Database.Database) => ({
    quotes: database.prepare("SELECT id, status, customer_id, salesperson_id, created_at, valid_until, discount_fils, notes, order_id FROM quotations ORDER BY tenant_id, id").all(),
    items: database.prepare("SELECT * FROM quotation_items ORDER BY tenant_id, quotation_id, position").all(),
    orders: database.prepare("SELECT id, quotation_id, vat_rate_bp, discount_fils, stage FROM orders ORDER BY tenant_id, id").all(),
    counts: ["orders", "order_items", "customers", "users", "payments", "stock_reservations"].map((table) => (database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n),
  })

  it("keeps every row, freezes the VAT rate, and saves a backup first", () => {
    const old = oldDatabase(500)
    const before = snapshot(old)
    expect(before.quotes).toHaveLength(4)
    const done = upgradeQuotations(old, schema, folder())
    expect(done?.backup).toMatch(/before-quotations/)
    expect(fs.existsSync(done!.backup)).toBe(true)
    expect(snapshot(old)).toEqual(before)
    // The converted quotation takes its order's rate, the open ones the company's.
    expect(old.prepare("SELECT id, status, vat_rate_bp FROM quotations WHERE tenant_id = 'giftcity' ORDER BY id").all()).toEqual([
      { id: qt(87), status: "converted", vat_rate_bp: 500 },
      { id: qt(88), status: "draft", vat_rate_bp: 500 },
      { id: qt(89), status: "sent", vat_rate_bp: 500 },
      { id: qt(90), status: "approved", vat_rate_bp: 500 },
    ])
    expect(old.pragma("foreign_key_check")).toEqual([])
    // Rejected is allowed now, and a second run does nothing.
    old.exec(`UPDATE quotations SET status = 'rejected' WHERE tenant_id = 'giftcity' AND id = '${qt(88)}'`)
    expect(upgradeQuotations(old, schema, folder())).toBeNull()
    expect(old.pragma("integrity_check", { simple: true })).toBe("ok")
  })

  it("gives a company with no VAT a rate of nothing", () => {
    const old = oldDatabase(0)
    upgradeQuotations(old, schema, folder())
    expect(old.prepare("SELECT DISTINCT vat_rate_bp FROM quotations").all()).toEqual([{ vat_rate_bp: 0 }])
  })

  it("stops, changing nothing, when a quotation already has two orders", () => {
    const old = oldDatabase(0)
    old.exec(`UPDATE orders SET quotation_id = '${qt(87)}' WHERE tenant_id = 'giftcity' AND id = '${orderId(101)}'`)
    const before = snapshot(old)
    const dir = folder()
    expect(() => upgradeQuotations(old, schema, dir)).toThrow(/more than one order/)
    expect(() => upgradeQuotations(old, schema, dir)).toThrow(new RegExp(qt(87)))
    expect(snapshot(old)).toEqual(before)
    expect(fs.readdirSync(dir)).toEqual([])
    expect((old.pragma("table_info(quotations)") as { name: string }[]).map((column) => column.name)).not.toContain("vat_rate_bp")
  })
})

describe("a company that started before quotations.view existed", () => {
  it("is offered it for its template roles once, and a custom role has to be given it", async () => {
    await ceo.post("/api/access/roles").send({ name: "Deal desk", permissions: { "office.access": "all", "prices.view": "all", "orders.view": "all" } }).expect(201)
    const grants = () => sql.prepare("SELECT role_id, scope FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'quotations.view' ORDER BY role_id").all() as { role_id: string; scope: string }[]
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'quotations.view'").run()
    sql.prepare("DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key = 'quotations.view'").run()
    await addNewPermissions(tenantData("giftcity"))
    expect(grants()).toEqual([{ role_id: "admin", scope: "all" }, { role_id: "ceo", scope: "all" }, { role_id: "sales_executive", scope: "own" }, { role_id: "sales_manager", scope: "all" }])
    // Run again, after a choice was made: nothing is offered twice. The custom role was never offered it.
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'quotations.view' AND role_id = 'sales_manager'").run()
    await addNewPermissions(tenantData("giftcity"))
    expect(grants().map((row) => row.role_id)).toEqual(["admin", "ceo", "sales_executive"])
  })
})
