// Materials follow orders: held when an order opens, used on delivery, released on cancel.
import { beforeEach, describe, expect, it } from "vitest"
import type { OrderDetailView, OrderOptions, PaymentsView } from "../src/shared/api.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const shelf = (id: string) => (sql.prepare("SELECT on_hand FROM stock_items WHERE id = ?").get(id) as { on_hand: number }).on_hand
const held = (id: string) =>
  (sql.prepare("SELECT COALESCE(SUM(qty), 0) AS n FROM stock_reservations WHERE stock_id = ? AND status = 'held'").get(id) as { n: number }).n
const reservations = (order: string) => sql.prepare("SELECT stock_id, qty, status FROM stock_reservations WHERE order_id = ? ORDER BY stock_id").all(order)
const moves = (order: string) => sql.prepare("SELECT stock_id, kind, qty FROM stock_moves WHERE order_id = ? ORDER BY seq, stock_id").all(order)
const read = async (agent: Agent, id: string) => (await agent.get(`/api/orders/${id}`).expect(200)).body.order as OrderDetailView

const open = async (agent: Agent, items: object[]) =>
  (await agent.post("/api/orders").send({ customerId: "c-abc", deliveryDate: "2030-01-15", items }).expect(201)).body.order as OrderDetailView

const mugLine = { productId: "prd-mug", name: "Ceramic mug", qty: 40, unitPrice: 18, unitCost: 8 }

let ceo: Agent
beforeEach(async () => {
  await seed()
  ceo = await signInAs("ceo")
})

describe("the sample story", () => {
  it("is one shortage of 150 mugs, on the ABC order", async () => {
    const { body } = await ceo.get("/api/orders").expect(200)
    const short = (body.orders as OrderDetailView[]).flatMap((order) => order.items.filter((item) => item.shortage).map((item) => [order.id, item.name, item.shortage]))
    expect(short).toEqual([[orderId(125), "Ceramic mug", "Short 150 pcs of Ceramic mug blank."]])
    expect([shelf("stk-mug"), held("stk-mug")]).toEqual([800, 950])
    expect((await ceo.get("/api/stock").expect(200)).body.materials.filter((item: { onHand: number; reserved: number }) => item.onHand < item.reserved)).toHaveLength(1)
  })
})

describe("opening an order", () => {
  it("holds what the bill of materials calls for, and logs it", async () => {
    const order = await open(ceo, [mugLine])
    expect(reservations(order.id)).toEqual([{ stock_id: "stk-mug", qty: 40, status: "held" }])
    expect([shelf("stk-mug"), held("stk-mug")]).toEqual([800, 990])
    expect(order.activity.map((entry) => entry.message)).toEqual([`Opened order ${order.id} for ABC Trading Company.`, `Reserved 40 pcs Ceramic mug blank for ${order.id}.`])
    // Accepted although stock is short.
    expect(order.items[0]!.shortage).toBe("Short 40 pcs of Ceramic mug blank.")
  })

  it("multiplies by the quantity each product takes, across several materials", async () => {
    sql.prepare("INSERT INTO product_materials VALUES ('giftcity', 'prd-hamper', 'stk-box', 2)").run()
    sql.prepare("INSERT INTO product_materials VALUES ('giftcity', 'prd-hamper', 'stk-pen', 3)").run()
    const order = await open(ceo, [{ productId: "prd-hamper", name: "Date hamper", qty: 5, unitPrice: 120, unitCost: 55 }])
    expect(reservations(order.id)).toEqual([{ stock_id: "stk-box", qty: 10, status: "held" }, { stock_id: "stk-pen", qty: 15, status: "held" }])
  })

  it("holds nothing for a typed product, even one with a catalog name", async () => {
    const order = await open(ceo, [{ name: "Ceramic mug", qty: 40, unitPrice: 18, unitCost: 8 }])
    expect(reservations(order.id)).toEqual([])
    expect(held("stk-mug")).toBe(950)
  })

  it("refuses a product that is not the company's", async () => {
    const response = await ceo.post("/api/orders").send({ customerId: "c-abc", deliveryDate: "2030-01-15", items: [{ ...mugLine, productId: "prd-missing" }] }).expect(400)
    expect(response.body.error).toBe("Choose a product from the catalog, or type the product's name.")
  })

  it("tells the order form which products reserve material", async () => {
    const { catalog } = (await ceo.get("/api/orders/options").expect(200)).body as OrderOptions
    expect(catalog.find((item) => item.name === "Ceramic mug")).toMatchObject({ productId: "prd-mug", reserves: true })
    expect(catalog.find((item) => item.name === "Power bank")).toMatchObject({ reserves: false })
  })

  it("holds materials for an order made from a quotation", async () => {
    const quote = `QT-${new Date().getFullYear()}-00090`
    const response = await ceo.post(`/api/orders/from-quotation/${quote}`).expect(201)
    expect(reservations(response.body.order.id)).toEqual([{ stock_id: "stk-mug", qty: 200, status: "held" }, { stock_id: "stk-pen", qty: 200, status: "held" }])
    // The order is worth exactly what the quotation was: this figure is the same before the quotations module.
    expect(response.body.order.money.total).toBe(5600)
  })
})

describe("delivery uses the material, whichever way the order gets there", () => {
  const used = (id: string, qty: number) => [{ stock_id: id, qty, status: "used" }]

  it("by the next-step button", async () => {
    const id = orderId(127)
    const before = shelf("stk-note")
    await ceo.patch(`/api/orders/${id}`).send({ delivery: { driver: "Saoud", proofNote: "Reception" } }).expect(200)
    await ceo.post(`/api/orders/${id}/advance`).send({ from: "out_for_delivery" }).expect(200)
    expect(reservations(id)).toEqual(used("stk-note", 150))
    expect(shelf("stk-note")).toBe(before - 150)
    expect(moves(id)).toEqual([{ stock_id: "stk-note", kind: "used", qty: 150 }])
  })

  it("by confirming delivery", async () => {
    const id = orderId(121)
    const before = [shelf("stk-note"), held("stk-note")]
    const { body } = await ceo.post(`/api/orders/${id}/deliver`).send({ driver: "Saoud", signature: "Omar" }).expect(200)
    expect([shelf("stk-note"), held("stk-note")]).toEqual([before[0]! - 250, before[1]! - 250])
    expect(body.order.activity.map((entry: { message: string }) => entry.message)).toContain(`Used 250 pcs Notebook cover on ${id}.`)
  })

  it("by an owner override, and leaving Delivered puts it back", async () => {
    const id = orderId(129)
    const before = [shelf("stk-pen"), shelf("stk-mug"), held("stk-pen"), held("stk-mug")]
    await ceo.post(`/api/orders/${id}/override-stage`).send({ stage: "delivered" }).expect(200)
    expect([shelf("stk-pen"), shelf("stk-mug"), held("stk-pen"), held("stk-mug")]).toEqual([before[0]! - 400, before[1]! - 150, before[2]! - 400, before[3]! - 150])

    await ceo.post(`/api/orders/${id}/override-stage`).send({ stage: "materials" }).expect(200)
    expect([shelf("stk-pen"), shelf("stk-mug"), held("stk-pen"), held("stk-mug")]).toEqual(before)
    expect(moves(id).map((move) => (move as { kind: string }).kind)).toEqual(["used", "used", "returned", "returned"])

    // Delivering again uses it once, not twice.
    await ceo.post(`/api/orders/${id}/override-stage`).send({ stage: "delivered" }).expect(200)
    expect(shelf("stk-pen")).toBe(before[0]! - 400)
  })

  it("changes nothing for an order delivered before it ever held material", async () => {
    const id = orderId(112)
    const before = shelf("stk-pen")
    await ceo.post(`/api/orders/${id}/override-stage`).send({ stage: "packing" }).expect(200)
    expect([shelf("stk-pen"), reservations(id)]).toEqual([before, []])
  })
})

describe("cancelling an order", () => {
  const cancel = (agent: Agent, id: string, reason = "Customer withdrew") => agent.post(`/api/orders/${id}/cancel`).send({ reason })
  // Order 129 has no payment in the sample. Order 125 has two.
  const unpaid = () => orderId(129)

  beforeEach(async () => {
    sql.prepare("DELETE FROM payments WHERE order_id = ?").run(unpaid())
  })

  it("releases the material without touching the shelf", async () => {
    const before = [shelf("stk-pen"), held("stk-pen")]
    const { body } = await cancel(ceo, unpaid()).expect(200)
    expect([shelf("stk-pen"), held("stk-pen")]).toEqual([before[0], before[1]! - 400])
    expect(reservations(unpaid()).map((row) => (row as { status: string }).status)).toEqual(["released", "released"])
    expect(body.order).toMatchObject({ cancelledBy: "Layla Al-Thani", cancelReason: "Customer withdrew", blocker: "This order is cancelled." })
    expect(body.order).not.toHaveProperty("payStatus")
    expect(body.order.money.pending).toBe(0)
    expect(body.order.activity.slice(0, 2).map((entry: { message: string }) => entry.message)).toEqual([
      `Cancelled ${unpaid()}. Reason: Customer withdrew`,
      `Released 400 pcs Metal pen barrel and 150 pcs Ceramic mug blank held for ${unpaid()}.`,
    ])
  })

  it.each(["ceo", "admin", "sales_manager"])("is allowed to the %s", async (role) => {
    await cancel(await signInAs(role), unpaid()).expect(200)
  })

  it.each(["sales_executive", "accountant", "production_manager", "store_manager", "customer"])("is refused to the %s", async (role) => {
    // Orders outside a person's reach look missing. The rest are refused.
    const response = await cancel(await signInAs(role), unpaid())
    expect([403, 404]).toContain(response.status)
    expect(reservations(unpaid()).map((row) => (row as { status: string }).status)).toEqual(["held", "held"])
  })

  it("needs a reason, and an order that is not delivered", async () => {
    expect((await cancel(ceo, unpaid(), " ").expect(400)).body.error).toBe("Give a reason for cancelling this order.")
    expect((await cancel(ceo, orderId(130)).expect(400)).body.error).toBe("A delivered order cannot be cancelled.")
  })

  it("is refused while a payment stands, and allowed once it is void", async () => {
    const id = orderId(125)
    expect((await cancel(ceo, id).expect(400)).body.error).toBe("This order has payments, so it cannot be cancelled.")
    for (const payment of (await read(ceo, id)).payments) {
      await ceo.post(`/api/orders/${id}/payments/${payment.id}/void`).send({ reason: "Entered on the wrong order" }).expect(200)
    }
    await cancel(ceo, id).expect(200)
  })

  it("is final: nothing else can change the order", async () => {
    await cancel(ceo, unpaid()).expect(200)
    const url = `/api/orders/${unpaid()}`
    const attempts = [
      ceo.post(`${url}/advance`),
      ceo.post(`${url}/override-stage`).send({ stage: "delivered" }),
      ceo.post(`${url}/payments`).send({ amount: 1, method: "Cash" }),
      ceo.post(`${url}/deliver`).send({ driver: "X", signature: "X" }),
      ceo.patch(url).send({ instructions: "Changed" }),
      ceo.patch(url).send({ artworkNote: "Changed" }),
      cancel(ceo, unpaid()),
    ]
    for (const attempt of attempts) {
      const response = await attempt
      expect([400, 409], response.text).toContain(response.status)
      expect(response.body.error).toMatch(/cancelled|balance/)
    }
    expect(reservations(unpaid()).map((row) => (row as { status: string }).status)).toEqual(["released", "released"])
  })

  it("leaves dues, late orders, and stage filters", async () => {
    const id = orderId(123)
    sql.prepare("DELETE FROM payments WHERE order_id = ?").run(id)
    const dues = async () => (await ceo.get("/api/payments").expect(200)).body as PaymentsView
    expect((await dues()).owing.map((row) => row.id)).toContain(id)
    await cancel(ceo, id).expect(200)
    expect((await dues()).owing.map((row) => row.id)).not.toContain(id)
    for (const filter of ["stage=qc", "payment=unpaid"]) {
      const { body } = await ceo.get(`/api/orders?${filter}`).expect(200)
      expect(body.orders.map((order: { id: string }) => order.id), filter).not.toContain(id)
    }
    // It stays on record.
    const listed = (await ceo.get("/api/orders").expect(200)).body.orders as OrderDetailView[]
    expect(listed.find((order) => order.id === id)!.cancelledAt).toBeTruthy()
  })

  it("shows the customer that it is cancelled, but not why or by whom", async () => {
    sql.prepare("DELETE FROM payments WHERE order_id = ?").run(orderId(125))
    await cancel(ceo, orderId(125), "Credit hold").expect(200)
    const response = await (await signInAs("customer")).get(`/api/orders/${orderId(125)}`).expect(200)
    expect(response.body.order.cancelledAt).toBeTruthy()
    expect(response.text).not.toMatch(/Credit hold|Layla|cancelledBy|cancelReason|shortage":"Short/)
  })
})
