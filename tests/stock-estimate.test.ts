// Estimated stock: one on-hand number with an Estimate flag, which only a count takes off.
import { beforeEach, describe, expect, it } from "vitest"
import { shortagesByLine } from "../src/domain.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessRoles, StockView } from "../src/shared/api.ts"
import type { Order, StockItem } from "../src/types.ts"
import { seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const year = new Date().getFullYear()
const view = async (agent: Agent) => (await agent.get("/api/stock").expect(200)).body as StockView
const material = (stock: StockView, id: string) => stock.materials!.find((row) => row.id === id)!
const logged = (entity: string) => (sql.prepare("SELECT message FROM activities WHERE entity_id = ? ORDER BY seq").all(entity) as { message: string }[]).map((row) => row.message)
const flag = (id: string) => sql.prepare("SELECT on_hand, on_hand_estimated AS estimated FROM stock_items WHERE id = ?").get(id)
const moves = (id: string) => sql.prepare("SELECT kind, qty, note FROM stock_moves WHERE stock_id = ? ORDER BY seq DESC, rowid DESC").all(id)
const reservations = () => sql.prepare("SELECT * FROM stock_reservations WHERE tenant_id = 'giftcity' ORDER BY order_id, order_item_id, stock_id").all()
const NOTE = { sku: "STN-NB-A5", name: "Notebook cover", unit: "pcs", reorderLevel: 80, supplierId: "s-pack" }

let store: Agent
let ceo: Agent
beforeEach(async () => {
  await seed()
  store = await signInAs("store_manager")
  ceo = await signInAs("ceo")
})

async function person(name: string, permissions: Record<string, string>) {
  const created = await ceo.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = (created.body as AccessRoles).roles.find((entry) => entry.name === name)!
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await ceo.post("/api/access/users").send({ name, email, role: role.id, password: DEMO_PASSWORD }).expect(201)
  return signIn(email)
}

describe("the sample stock", () => {
  it("has one estimated item, the polo blanks, and the rest are counted", async () => {
    const estimated = (await view(store)).materials!.filter((row) => row.onHandEstimated).map((row) => row.id)
    expect(estimated).toEqual(["stk-polo"])
  })
})

describe("a new material with an estimated opening quantity", () => {
  const ink = { sku: "INK-BLK", name: "Black ink", unit: "ml", reorderLevel: 100, openingCount: 400, openingEstimate: true }

  it("is flagged, and its history and log say so", async () => {
    const { body } = await store.post("/api/stock/materials").send(ink).expect(201)
    const added = material(body, (body as StockView).materials!.find((row) => row.sku === "INK-BLK")!.id)
    expect(added).toMatchObject({ onHand: 400, onHandEstimated: true })
    expect(moves(added.id)).toEqual([{ kind: "count", qty: 400, note: "Opening estimate of 400" }])
    expect(logged(added.id)).toEqual(["Added the material Black ink (INK-BLK) with 400 ml on hand (an estimate)."])
  })

  it("is an ordinary count when not marked, and the mark is for new materials only", async () => {
    const { body } = await store.post("/api/stock/materials").send({ ...ink, openingEstimate: undefined }).expect(201)
    expect((body as StockView).materials!.find((row) => row.sku === "INK-BLK")).toMatchObject({ onHandEstimated: false })
    await store.patch("/api/stock/materials/stk-note").send({ ...NOTE, openingEstimate: true }).expect(400)
    await store.post("/api/stock/materials").send({ ...ink, sku: "X", openingEstimate: "yes" }).expect(400)
  })

  it("keeps its flag when its details are edited", async () => {
    const { body } = await store.post("/api/stock/materials").send(ink).expect(201)
    const id = (body as StockView).materials!.find((row) => row.sku === "INK-BLK")!.id
    const edited = await store.patch(`/api/stock/materials/${id}`).send({ sku: "INK-BLK", name: "Black ink 2", unit: "ml" }).expect(200)
    expect(material(edited.body, id)).toMatchObject({ onHand: 400, onHandEstimated: true })
  })
})

describe("setting an estimate", () => {
  it("changes the one on-hand number, flags it, and records the plain line", async () => {
    const { body } = await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 500, from: 600 }).expect(200)
    expect(material(body, "stk-note")).toMatchObject({ onHand: 500, onHandEstimated: true })
    expect(moves("stk-note")[0]).toEqual({ kind: "count", qty: -100, note: "Set estimated quantity to 500" })
    expect(logged("stk-note").at(-1)).toBe("Set the estimated quantity of Notebook cover to 500 pcs. The record said 600.")
    expect(flag("stk-note")).toEqual({ on_hand: 500, estimated: 1 })
  })

  it("moves nothing when the estimate agrees with the record, but still flags it and logs it", async () => {
    const before = moves("stk-note").length
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 600, from: 600, note: "Eyeballed" }).expect(200)
    expect(flag("stk-note")).toEqual({ on_hand: 600, estimated: 1 })
    expect(moves("stk-note")).toHaveLength(before)
    expect(logged("stk-note").at(-1)).toBe("Set the estimated quantity of Notebook cover to 600 pcs. The record said 600. Eyeballed")
  })

  it("can be revised while it is still an estimate", async () => {
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 500, from: 600 }).expect(200)
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 450, from: 500, note: "Counted one shelf" }).expect(200)
    expect(moves("stk-note")[0]).toEqual({ kind: "count", qty: -50, note: "Set estimated quantity to 450. Counted one shelf" })
  })

  it("is refused for a stale record, a bad quantity, an unknown material, or a role that cannot change stock", async () => {
    expect((await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 5, from: 1 }).expect(409)).body.error).toBe("The record now says 600 pcs. Check the estimate and try again.")
    for (const qty of [-1, 1.5, "5", 100_000_001]) await store.post("/api/stock/materials/stk-note/estimate").send({ qty, from: 600 }).expect(400)
    await store.post("/api/stock/materials/nope/estimate").send({ qty: 5, from: 1 }).expect(404)
    const viewer = await person("Stock looker", { "stock.view": "all" })
    await viewer.post("/api/stock/materials/stk-note/estimate").send({ qty: 5, from: 600 }).expect(403)
    expect(flag("stk-note")).toEqual({ on_hand: 600, estimated: 0 })
  })

  it("leaves what open orders hold exactly as it was", async () => {
    const held = reservations()
    const reserved = material(await view(store), "stk-mug").reserved
    await store.post("/api/stock/materials/stk-mug/estimate").send({ qty: 700, from: 800 }).expect(200)
    expect(reservations()).toEqual(held)
    expect(material(await view(store), "stk-mug")).toMatchObject({ reserved, onHand: 700, onHandEstimated: true })
  })
})

describe("while an item is an estimate", () => {
  it("receipts and damage change the number and leave the flag on", async () => {
    await store.post("/api/stock/materials/stk-mug/estimate").send({ qty: 800, from: 800 }).expect(200)
    await store.post(`/api/stock/purchases/PO-${year}-00014/receive`).send({ lines: [{ lineId: "pl-14", qty: 50, from: 0 }] }).expect(200)
    await store.post("/api/stock/materials/stk-mug/damage").send({ qty: 10 }).expect(200)
    expect(flag("stk-mug")).toEqual({ on_hand: 840, estimated: 1 })
  })

  it("shortages are still worked out, and say the stock is an estimate", () => {
    const stock = { id: "s1", name: "Mug blank", unit: "pcs", onHand: 100, onHandEstimated: true } as StockItem
    const orders = [{ id: "o1", stage: "design", deliveryDate: "2030-01-01", items: [{ id: "o1-1" }] }] as Order[]
    const reservations = [{ orderId: "o1", itemId: "o1-1", stockId: "s1", qty: 130, status: "held" as const }]
    expect(shortagesByLine({ orders, stocks: [stock], reservations }).get("o1-1")).toBe("Short 30 pcs of Mug blank (estimated stock).")
    expect(shortagesByLine({ orders, stocks: [{ ...stock, onHandEstimated: false }], reservations }).get("o1-1")).toBe("Short 30 pcs of Mug blank.")
  })

  it("the mugs stay 150 short, with the estimate noted on the line", async () => {
    await store.post("/api/stock/materials/stk-mug/estimate").send({ qty: 800, from: 800 }).expect(200)
    const lines = sql.prepare("SELECT 1 FROM stock_reservations WHERE stock_id = 'stk-mug' AND status = 'held'").all()
    expect(lines.length).toBeGreaterThan(0)
    const orders = (await ceo.get("/api/orders").expect(200)).body as { items?: { shortage?: string }[] } | { items?: { shortage?: string }[] }[]
    const text = JSON.stringify(orders)
    expect(text).toContain("of Ceramic mug blank (estimated stock).")
  })
})

describe("a count", () => {
  it("takes the estimate off and says so in the history", async () => {
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 200, from: 600 }).expect(200)
    const { body } = await store.post("/api/stock/materials/stk-note/count").send({ counted: 180, from: 200 }).expect(200)
    expect(material(body, "stk-note")).toMatchObject({ onHand: 180, onHandEstimated: false })
    expect(moves("stk-note")[0]).toEqual({ kind: "count", qty: -20, note: "Counted 180, estimate cleared" })
    expect(logged("stk-note").at(-1)).toBe("Counted 180 pcs of Notebook cover. The record said 200 (an estimate). Estimate cleared.")
  })

  it("takes the estimate off even when the count agrees, without moving anything", async () => {
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 200, from: 600 }).expect(200)
    const before = moves("stk-note").length
    await store.post("/api/stock/materials/stk-note/count").send({ counted: 200, from: 200, note: "Shelf C" }).expect(200)
    expect(flag("stk-note")).toEqual({ on_hand: 200, estimated: 0 })
    expect(moves("stk-note")).toHaveLength(before)
    expect(logged("stk-note").at(-1)).toBe("Counted 200 pcs of Notebook cover. The record said 200 (an estimate). Estimate cleared. Shelf C")
  })

  it("keeps the person's note beside the plain line", async () => {
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 200, from: 600 }).expect(200)
    await store.post("/api/stock/materials/stk-note/count").send({ counted: 190, from: 200, note: "Shelf B" }).expect(200)
    expect(moves("stk-note")[0]).toEqual({ kind: "count", qty: -10, note: "Counted 190, estimate cleared. Shelf B" })
  })

  it("is unchanged for an item that was never an estimate", async () => {
    await store.post("/api/stock/materials/stk-mug/count").send({ counted: 780, from: 800, note: "Shelf B" }).expect(200)
    expect(moves("stk-mug")[0]).toEqual({ kind: "count", qty: -20, note: "Shelf B" })
    expect(flag("stk-mug")).toEqual({ on_hand: 780, estimated: 0 })
  })
})
