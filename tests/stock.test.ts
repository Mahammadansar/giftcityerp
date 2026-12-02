// The stock page: materials, products and their bills of materials, suppliers, and purchases.
import { beforeEach, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessRoles, StockView } from "../src/shared/api.ts"
import { orderId, seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const year = new Date().getFullYear()
const PO = (n: number) => `PO-${year}-${String(n).padStart(5, "0")}`
const COST = /"(unitCost|cost|profit|purchasePrice|total)"\s*:/

const view = async (agent: Agent) => (await agent.get("/api/stock").expect(200)).body as StockView
const material = (stock: StockView, id: string) => stock.materials!.find((row) => row.id === id)!
const purchase = (stock: StockView, id: string) => stock.purchases!.find((row) => row.id === id)!
const expenses = (id: string) => sql.prepare("SELECT amount_fils, supplier_id, category FROM expenses WHERE purchase_id = ? ORDER BY rowid").all(id)
const logged = (entity: string) => (sql.prepare("SELECT message FROM activities WHERE entity_id = ? ORDER BY seq").all(entity) as { message: string }[]).map((row) => row.message)
const rows = (table: string) => sql.prepare(`SELECT * FROM ${table} WHERE tenant_id = 'giftcity' ORDER BY 1, 2, 3`).all()

let store: Agent
let ceo: Agent
beforeEach(async () => {
  await seed()
  store = await signInAs("store_manager")
  ceo = await signInAs("ceo")
})

/** Someone with a new role holding exactly these permissions. */
async function person(name: string, permissions: Record<string, string>) {
  const created = await ceo.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = (created.body as AccessRoles).roles.find((entry) => entry.name === name)!
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await ceo.post("/api/access/users").send({ name, email, role: role.id, password: DEMO_PASSWORD }).expect(201)
  return signIn(email)
}

describe("who can open and change stock", () => {
  it("shows the store everything, with costs", async () => {
    const stock = await view(store)
    expect(stock.materials).toHaveLength(5)
    expect(material(stock, "stk-mug")).toMatchObject({ onHand: 800, reserved: 950, purchasePrice: 8 })
    expect(purchase(stock, PO(14))).toMatchObject({ status: "sent", total: 1600, supplier: "Doha Print Supplies" })
    expect(stock.products).toHaveLength(10)
    expect(stock.products[0]).toMatchObject({ name: "Ceramic mug", unitCost: 8, materials: [{ stockId: "stk-mug", qty: 1, material: "Ceramic mug blank", unit: "pcs" }] })
  })

  it.each(["sales_executive", "sales_manager", "production_manager", "designer", "production_staff", "delivery", "customer"])("is closed to the %s", async (role) => {
    const response = await (await signInAs(role)).get("/api/stock").expect(403)
    expect(response.body).toEqual({ error: "Your role cannot open stock." })
  })

  it("lets the accountant look but change nothing", async () => {
    const accountant = await signInAs("accountant")
    expect((await view(accountant)).materials).toHaveLength(5)
    const before = ["stock_items", "products", "suppliers", "purchases"].map(rows)
    const attempts = [
      accountant.post("/api/stock/materials").send({ sku: "X", name: "X", unit: "pcs" }),
      accountant.post("/api/stock/materials/stk-mug/count").send({ counted: 1, from: 800 }),
      accountant.post("/api/stock/materials/stk-mug/damage").send({ qty: 1 }),
      accountant.put("/api/stock/products/prd-mug/materials").send({ materials: [] }),
      accountant.post("/api/stock/products").send({ name: "X", qty: 1 }),
      accountant.post("/api/stock/suppliers").send({ name: "X" }),
      accountant.post("/api/stock/purchases").send({ supplierId: "s-print", lines: [{ stockId: "stk-mug", qty: 1, unitCost: 1 }] }),
      accountant.post(`/api/stock/purchases/${PO(14)}/receive`).send({ lines: [{ lineId: "pl-14", qty: 1, from: 0 }] }),
      accountant.post(`/api/stock/purchases/${PO(14)}/cancel`),
    ]
    for (const attempt of attempts) await attempt.expect(403)
    expect(["stock_items", "products", "suppliers", "purchases"].map(rows)).toEqual(before)
  })

  it("keeps costs from someone who may see stock but not costs", async () => {
    const counter = await person("Counter", { "stock.view": "all" })
    const response = await counter.get("/api/stock").expect(200)
    expect(response.text).not.toMatch(COST)
    expect(response.text).not.toMatch(/"unitPrice"/)
    expect(response.body.materials).toHaveLength(5)
  })

  it("shows someone who only manages products the products and nothing else", async () => {
    const editor = await person("Catalog editor", { "settings.manage": "all" })
    const response = await editor.get("/api/stock").expect(200)
    expect(Object.keys(response.body).sort()).toEqual(["products", "today"])
    expect(response.body.products.every((product: { materials: unknown[] }) => !product.materials.length)).toBe(true)
    expect(response.text).not.toMatch(COST)
  })
})

describe("materials", () => {
  const ink = { sku: "INK-BLK", name: "Black ink", unit: "ml", reorderLevel: 100, supplierId: "s-print", purchasePrice: 0.5, openingCount: 400 }

  it("are added with an opening count, which is logged as a movement", async () => {
    const { body } = await store.post("/api/stock/materials").send(ink).expect(201)
    const added = (body as StockView).materials!.find((row) => row.sku === "INK-BLK")!
    expect(added).toMatchObject({ onHand: 400, reserved: 0, damaged: 0, purchasePrice: 0.5, supplier: "Doha Print Supplies" })
    expect((body as StockView).moves![0]).toMatchObject({ stockId: added.id, kind: "count", qty: 400, material: "Black ink" })
    expect(logged(added.id)).toEqual(["Added the material Black ink (INK-BLK) with 400 ml on hand."])
    // Stored in whole minor units.
    expect(sql.prepare("SELECT purchase_price_fils AS price FROM stock_items WHERE id = ?").get(added.id)).toEqual({ price: 50 })
  })

  it("keep their codes unique, and their count when edited", async () => {
    const taken = await store.post("/api/stock/materials").send({ ...ink, sku: "blk-mug-11" }).expect(400)
    expect(taken.body.error).toBe("Another material already uses the code blk-mug-11.")
    const { sku, name, unit, reorderLevel } = ink
    await store.patch("/api/stock/materials/stk-mug").send({ sku, name, unit, reorderLevel, openingCount: 5 }).expect(400)
    const { body } = await store.patch("/api/stock/materials/stk-mug").send({ sku, name, unit, reorderLevel }).expect(200)
    expect(material(body, "stk-mug")).toMatchObject({ name: "Black ink", onHand: 800, purchasePrice: 8 })
  })

  it("keep the buying price when someone who cannot see it saves", async () => {
    const counter = await person("Storekeeper", { "stock.view": "all", "stock.edit": "all" })
    await counter.patch("/api/stock/materials/stk-mug").send({ sku: "BLK-MUG-11", name: "Mug", unit: "pcs", reorderLevel: 10, purchasePrice: 999 }).expect(200)
    expect(material(await view(store), "stk-mug").purchasePrice).toBe(8)
  })

  it("are corrected by counting", async () => {
    const { body } = await store.post("/api/stock/materials/stk-mug/count").send({ counted: 780, from: 800, note: "Shelf B" }).expect(200)
    expect(material(body, "stk-mug").onHand).toBe(780)
    expect(body.moves[0]).toMatchObject({ kind: "count", qty: -20, note: "Shelf B" })
    expect(logged("stk-mug").at(-1)).toBe("Counted 780 pcs of Ceramic mug blank. The record said 800. Shelf B")
    const stale = await store.post("/api/stock/materials/stk-mug/count").send({ counted: 900, from: 800 }).expect(409)
    expect(stale.body.error).toBe("The record now says 780 pcs. Check the count and try again.")
  })

  it("lose what is damaged, never more than is there", async () => {
    const { body } = await store.post("/api/stock/materials/stk-mug/damage").send({ qty: 5, note: "Cracked" }).expect(200)
    expect(material(body, "stk-mug")).toMatchObject({ onHand: 795, damaged: 17 })
    expect(body.moves[0]).toMatchObject({ kind: "damage", qty: 5 })
    expect((await store.post("/api/stock/materials/stk-mug/damage").send({ qty: 800 }).expect(400)).body.error).toBe("Only 795 pcs are on hand.")
    await store.post("/api/stock/materials/stk-mug/damage").send({ qty: 1.5 }).expect(400)
    await store.post("/api/stock/materials/stk-missing/damage").send({ qty: 1 }).expect(404)
  })
})

describe("products and bills of materials", () => {
  const flask = { name: "Steel flask", category: "Drinkware", technique: "Engraving", qty: 25, unitPrice: 40, unitCost: 16.25 }

  it("are added and edited by someone who manages settings", async () => {
    const { body } = await ceo.post("/api/stock/products").send(flask).expect(201)
    const added = (body as StockView).products.at(-1)!
    expect(added).toMatchObject({ ...flask, materials: [] })
    await ceo.patch(`/api/stock/products/${added.id}`).send({ ...flask, unitPrice: 45 }).expect(200)
    const options = (await ceo.get("/api/orders/options").expect(200)).body.catalog
    expect(options.at(-1)).toMatchObject({ productId: added.id, name: "Steel flask", unitPrice: 45, unitCost: 16.25 })
    expect(logged(added.id)).toEqual(["Added the product Steel flask.", "Changed the product Steel flask."])
  })

  it("are read only to the store, which keeps the bills of materials", async () => {
    await store.post("/api/stock/products").send(flask).expect(403)
    await store.patch("/api/stock/products/prd-mug").send(flask).expect(403)
    await store.put("/api/stock/products/prd-mug/materials").send({ materials: [{ stockId: "stk-mug", qty: 2 }] }).expect(200)
  })

  it("cannot share a name", async () => {
    const response = await ceo.post("/api/stock/products").send({ ...flask, name: "ceramic MUG" }).expect(400)
    expect(response.body.error).toBe("There is already a product called ceramic MUG.")
  })

  it("keep their bill of materials and their order lines when renamed", async () => {
    await ceo.patch("/api/stock/products/prd-mug").send({ ...flask, name: "Large mug" }).expect(200)
    const mug = (await view(ceo)).products.find((product) => product.id === "prd-mug")!
    expect(mug.materials).toHaveLength(1)
    expect(sql.prepare("SELECT COUNT(*) AS n FROM order_items WHERE product_id = 'prd-mug'").get()).toEqual({ n: 3 })
  })

  it("leave held material alone, and fill in open orders that held nothing", async () => {
    const folder = orderId(128)
    const held = (order: string) => sql.prepare("SELECT stock_id, qty, status FROM stock_reservations WHERE order_id = ? ORDER BY stock_id").all(order)
    expect(held(folder)).toEqual([])
    const abc = held(orderId(125))

    await store.put("/api/stock/products/prd-folder/materials").send({ materials: [{ stockId: "stk-note", qty: 2 }] }).expect(200)
    expect(held(folder)).toEqual([{ stock_id: "stk-note", qty: 400, status: "held" }])
    await store.put("/api/stock/products/prd-mug/materials").send({ materials: [{ stockId: "stk-mug", qty: 3 }] }).expect(200)
    expect(held(orderId(125))).toEqual(abc)
    // A delivered order is history.
    expect(held(orderId(112))).toEqual([])
    expect(logged(folder).at(-1)).toBe(`Reserved 400 pcs Notebook cover for ${folder}.`)

    const { body } = await ceo.post("/api/orders").send({ customerId: "c-abc", deliveryDate: "2030-01-15", items: [{ productId: "prd-mug", name: "Ceramic mug", qty: 10, unitPrice: 18, unitCost: 8 }] }).expect(201)
    expect(held(body.order.id)).toEqual([{ stock_id: "stk-mug", qty: 30, status: "held" }])
  })

  it("take only the company's own materials, once each, in whole numbers", async () => {
    const set = (materials: object[]) => store.put("/api/stock/products/prd-mug/materials").send({ materials })
    expect((await set([{ stockId: "stk-missing", qty: 1 }]).expect(400)).body.error).toBe("Choose materials from the stock list.")
    expect((await set([{ stockId: "stk-mug", qty: 1 }, { stockId: "stk-mug", qty: 2 }]).expect(400)).body.error).toBe("List each material once.")
    await set([{ stockId: "stk-mug", qty: 0.5 }]).expect(400)
    await set([]).expect(200)
  })
})

describe("suppliers", () => {
  it("are added and edited by whoever manages purchases", async () => {
    const { body } = await store.post("/api/stock/suppliers").send({ name: "Gulf Inks", phone: "+974 1" }).expect(201)
    const added = (body as StockView).suppliers!.find((row) => row.name === "Gulf Inks")!
    await store.patch(`/api/stock/suppliers/${added.id}`).send({ name: "Gulf Inks W.L.L." }).expect(200)
    expect(logged(added.id)).toEqual(["Added the supplier Gulf Inks.", "Changed the supplier Gulf Inks W.L.L.."])
    expect((await store.post("/api/stock/suppliers").send({ name: "lusail packaging" }).expect(400)).body.error).toBe("lusail packaging is already a supplier.")
  })
})

describe("purchases", () => {
  const raise = async (agent: Agent = store) => {
    const { body } = await agent.post("/api/stock/purchases").send({
      supplierId: "s-print",
      lines: [{ stockId: "stk-mug", qty: 100, unitCost: 8.25 }, { stockId: "stk-pen", qty: 50, unitCost: 4 }],
    }).expect(201)
    return (body as StockView).purchases!.find((row) => row.id === PO(15))!
  }
  const receive = (id: string, lines: { lineId: string; qty: number; from: number }[], agent: Agent = store) => agent.post(`/api/stock/purchases/${id}/receive`).send({ lines })

  it("are numbered after the last one, and move no stock until goods arrive", async () => {
    const raised = await raise()
    expect(raised).toMatchObject({ status: "sent", total: 1025, lines: [{ received: 0, qty: 100 }, { received: 0, qty: 50 }] })
    expect(material(await view(store), "stk-mug").onHand).toBe(800)
    expect(expenses(PO(15))).toEqual([])
    expect(logged(PO(15))).toEqual([`Sent ${PO(15)} to Doha Print Supplies for 100 pcs Ceramic mug blank and 50 pcs Metal pen barrel.`])
  })

  it("are received line by line and in parts, charging only for what arrives", async () => {
    const [mugs, pens] = (await raise()).lines
    let { body } = await receive(PO(15), [{ lineId: mugs!.id, qty: 40, from: 0 }]).expect(200)
    expect(purchase(body, PO(15))).toMatchObject({ status: "partly_received", lines: [{ received: 40 }, { received: 0 }] })
    expect(material(body, "stk-mug").onHand).toBe(840)
    expect(material(body, "stk-pen").onHand).toBe(900)

    await receive(PO(15), [{ lineId: mugs!.id, qty: 60, from: 40 }, { lineId: pens!.id, qty: 20, from: 0 }]).expect(200)
    ;({ body } = await receive(PO(15), [{ lineId: pens!.id, qty: 30, from: 20 }]).expect(200))
    expect(purchase(body, PO(15))).toMatchObject({ status: "received", lines: [{ received: 100 }, { received: 50 }] })
    expect([material(body, "stk-mug").onHand, material(body, "stk-pen").onHand]).toEqual([900, 950])

    // 40 × 8.25, then 60 × 8.25 + 20 × 4, then 30 × 4: together the order's value, once.
    expect(expenses(PO(15))).toEqual([33000, 57500, 12000].map((amount_fils) => ({ amount_fils, supplier_id: "s-print", category: "supplier" })))
    expect(logged(PO(15)).at(-1)).toBe(`Received 30 pcs Metal pen barrel on ${PO(15)}. Nothing more is due.`)
    expect((await receive(PO(15), [{ lineId: pens!.id, qty: 1, from: 50 }]).expect(400)).body.error).toBe("Everything on this purchase has already been received.")
  })

  it("take the same goods in once, however often the receipt is sent", async () => {
    const [mugs] = (await raise()).lines
    const send = () => receive(PO(15), [{ lineId: mugs!.id, qty: 40, from: 0 }])
    const answers = await Promise.all([send(), send(), send()])
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409, 409])
    expect(material(await view(store), "stk-mug").onHand).toBe(840)
    expect(expenses(PO(15))).toHaveLength(1)
  })

  it("refuse more than is still to come, and save nothing of a receipt with one bad line", async () => {
    const [mugs, pens] = (await raise()).lines
    const response = await receive(PO(15), [{ lineId: mugs!.id, qty: 10, from: 0 }, { lineId: pens!.id, qty: 51, from: 0 }]).expect(400)
    expect(response.body.error).toBe("Only 50 pcs of Metal pen barrel are still to come.")
    await receive(PO(15), [{ lineId: "pl-14", qty: 1, from: 0 }]).expect(400)
    await receive(PO(15), [{ lineId: mugs!.id, qty: 1, from: 0 }, { lineId: mugs!.id, qty: 1, from: 0 }]).expect(400)
    expect(material(await view(store), "stk-mug").onHand).toBe(800)
    expect(expenses(PO(15))).toEqual([])
  })

  it("keep what already arrived when the rest is cancelled", async () => {
    const [mugs] = (await raise()).lines
    await receive(PO(15), [{ lineId: mugs!.id, qty: 40, from: 0 }]).expect(200)
    const { body } = await store.post(`/api/stock/purchases/${PO(15)}/cancel`).expect(200)
    expect(purchase(body, PO(15))).toMatchObject({ status: "cancelled", lines: [{ received: 40 }, { received: 0 }] })
    expect(material(body, "stk-mug").onHand).toBe(840)
    expect(expenses(PO(15))).toHaveLength(1)
    expect(logged(PO(15)).at(-1)).toBe(`Cancelled ${PO(15)}. Already received and kept in stock: 40 pcs Ceramic mug blank.`)
    expect((await receive(PO(15), [{ lineId: mugs!.id, qty: 1, from: 40 }]).expect(400)).body.error).toBe("This purchase is cancelled.")
    await store.post(`/api/stock/purchases/${PO(15)}/cancel`).expect(400)
    await store.post(`/api/stock/purchases/${PO(12)}/cancel`).expect(400)
  })

  it("cover the sample's mug shortage when PO-00014 arrives", async () => {
    const { body } = await receive(PO(14), [{ lineId: "pl-14", qty: 200, from: 0 }]).expect(200)
    expect(material(body, "stk-mug")).toMatchObject({ onHand: 1000, reserved: 950 })
    const orders = (await ceo.get("/api/orders").expect(200)).body.orders as { items: { shortage: string }[] }[]
    expect(orders.flatMap((order) => order.items).filter((item) => item.shortage)).toEqual([])
    expect(expenses(PO(14))).toEqual([{ amount_fils: 160000, supplier_id: "s-print", category: "supplier" }])
  })

  it("cover the shortage in part when part arrives", async () => {
    await receive(PO(14), [{ lineId: "pl-14", qty: 100, from: 0 }]).expect(200)
    const { body } = await ceo.get(`/api/orders/${orderId(125)}`).expect(200)
    expect(body.order.items[0].shortage).toBe("Short 50 pcs of Ceramic mug blank.")
  })

  it("need costs to raise, but not to receive", async () => {
    const buyer = await person("Receiver", { "stock.view": "all", "purchases.manage": "all" })
    const refused = await buyer.post("/api/stock/purchases").send({ supplierId: "s-print", lines: [{ stockId: "stk-mug", qty: 1, unitCost: 1 }] }).expect(403)
    expect(refused.body.error).toBe("Raising a purchase needs permission to see costs.")
    const response = await receive(PO(14), [{ lineId: "pl-14", qty: 10, from: 0 }], buyer).expect(200)
    expect(response.text).not.toMatch(COST)
    expect(expenses(PO(14))).toEqual([{ amount_fils: 8000, supplier_id: "s-print", category: "supplier" }])
  })

  it("stop the company's currency from changing", async () => {
    await restoreSample("pearl")
    const owner = await signIn("dana@pearlprints.example")
    sql.prepare("DELETE FROM payments WHERE tenant_id = 'pearl'").run()
    await owner.patch("/api/settings").send({ currency: "EUR" }).expect(400)
  })
})

describe("another company", () => {
  it("sees none of it and can change none of it", async () => {
    await restoreSample("pearl")
    const owner = await signIn("dana@pearlprints.example")
    const empty = await owner.get("/api/stock").expect(200)
    expect(empty.body).toMatchObject({ materials: [], suppliers: [], purchases: [], moves: [] })
    expect(empty.body.products.map((product: { name: string }) => product.name)).toEqual(["Event banner", "Printed apron"])
    expect(empty.text).not.toMatch(/Gift City|Doha|Ceramic mug|BLK-MUG/)

    const tables = ["stock_items", "products", "product_materials", "suppliers", "purchases", "purchase_lines", "stock_reservations"]
    const before = tables.map(rows)
    const attempts = [
      owner.patch("/api/stock/materials/stk-mug").send({ sku: "X", name: "X", unit: "pcs" }),
      owner.post("/api/stock/materials/stk-mug/count").send({ counted: 1, from: 800 }),
      owner.post("/api/stock/materials/stk-mug/damage").send({ qty: 1 }),
      owner.patch("/api/stock/products/prd-mug").send({ name: "X", qty: 1 }),
      owner.put("/api/stock/products/prd-mug/materials").send({ materials: [] }),
      owner.patch("/api/stock/suppliers/s-print").send({ name: "X" }),
      owner.post(`/api/stock/purchases/${PO(14)}/receive`).send({ lines: [{ lineId: "pl-14", qty: 1, from: 0 }] }),
      owner.post(`/api/stock/purchases/${PO(14)}/cancel`),
    ]
    for (const attempt of attempts) await attempt.expect(404)
    // Their own product cannot take our material, and they cannot buy from our supplier.
    await owner.put("/api/stock/products/prd-apron/materials").send({ materials: [{ stockId: "stk-mug", qty: 1 }] }).expect(400)
    await owner.post("/api/stock/purchases").send({ supplierId: "s-print", lines: [{ stockId: "stk-mug", qty: 1, unitCost: 1 }] }).expect(400)
    await owner.post("/api/orders").send({ customerId: "c-abc", deliveryDate: "2030-01-15", items: [{ productId: "prd-mug", name: "Mug", qty: 1, unitPrice: 1, unitCost: 0 }] }).expect(400)
    expect(tables.map(rows)).toEqual(before)
  })
})
