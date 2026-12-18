// The selling price on a material: who sees it, who changes it, and the margin.
import { beforeEach, describe, expect, it } from "vitest"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessRoles, StockView } from "../src/shared/api.ts"
import { margin } from "../server/stock-view.ts"
import { seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const view = async (agent: Agent) => (await agent.get("/api/stock").expect(200)).body as StockView
const material = (stock: StockView, id: string) => stock.materials!.find((row) => row.id === id)!
const stored = (id: string) => sql.prepare("SELECT selling_price_fils AS price FROM stock_items WHERE id = ?").get(id) as { price: number | null }
const logged = (entity: string) => (sql.prepare("SELECT message FROM activities WHERE entity_id = ? ORDER BY seq").all(entity) as { message: string }[]).map((row) => row.message)
const MUG = { sku: "BLK-MUG-11", name: "Ceramic mug blank", unit: "pcs", reorderLevel: 400, supplierId: "s-print" }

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

describe("the margin", () => {
  it("is worked out in hundredths, with its share of the selling price", () => {
    expect(margin(8, 12)).toEqual({ margin: 4, marginPercent: 33.3 })
    expect(margin(0.1, 0.3)).toEqual({ margin: 0.2, marginPercent: 66.7 })
    expect(margin(10, 8)).toEqual({ margin: -2, marginPercent: -25 })
  })
  it("is empty while there is no selling price, and has no percent of a free item", () => {
    expect(margin(8, null)).toEqual({ margin: null, marginPercent: null })
    expect(margin(8, 0)).toEqual({ margin: -8, marginPercent: null })
  })
})

describe("the selling price on a material", () => {
  it("is set on some sample materials and empty on the rest, which show no margin", async () => {
    const stock = await view(store)
    expect(stock.materials!.map((row) => [row.id, row.sellingPrice])).toEqual(expect.arrayContaining([["stk-mug", 14], ["stk-box", null]]))
    expect(material(stock, "stk-mug")).toMatchObject({ margin: 6, marginPercent: 42.9 })
    expect(material(stock, "stk-box")).toMatchObject({ margin: null, marginPercent: null })
  })

  it("is saved in whole minor units, shown with its margin, and logged", async () => {
    const { body } = await store.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: 12.5 }).expect(200)
    expect(material(body, "stk-mug")).toMatchObject({ purchasePrice: 8, sellingPrice: 12.5, margin: 4.5, marginPercent: 36 })
    expect(stored("stk-mug")).toEqual({ price: 1250 })
    expect(logged("stk-mug").at(-1)).toBe("Changed the material Ceramic mug blank (BLK-MUG-11).")
  })

  it("can be set when adding a material, kept when the field is left out, and cleared with null", async () => {
    const added = (await store.post("/api/stock/materials").send({ sku: "INK-1", name: "Ink", unit: "ml", purchasePrice: 0.5, sellingPrice: 1, openingCount: 10 }).expect(201)).body as StockView
    const id = added.materials!.find((row) => row.sku === "INK-1")!.id
    expect(stored(id)).toEqual({ price: 100 })
    await store.patch(`/api/stock/materials/${id}`).send({ sku: "INK-1", name: "Ink", unit: "ml" }).expect(200)
    expect(stored(id)).toEqual({ price: 100 })
    await store.patch(`/api/stock/materials/${id}`).send({ sku: "INK-1", name: "Ink", unit: "ml", sellingPrice: null }).expect(200)
    expect(stored(id)).toEqual({ price: null })
  })

  it("is refused when it is negative, has more than two decimals, or is not a number", async () => {
    for (const sellingPrice of [-1, 1.234, "12", 2_000_000_000]) {
      await store.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice }).expect(400)
    }
    expect(stored("stk-mug")).toEqual({ price: 1400 })
  })

  it("is sent only to someone who may see prices, and its margin only with the buying price too", async () => {
    await store.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: 12 }).expect(200)
    const prices = await person("Price viewer", { "stock.view": "all", "prices.view": "all" })
    const costs = await person("Cost viewer", { "stock.view": "all", "cost.view": "all" })
    const neither = await person("Plain viewer", { "stock.view": "all" })

    expect(material(await view(prices), "stk-mug")).toMatchObject({ sellingPrice: 12 })
    expect(Object.keys(material(await view(prices), "stk-mug"))).not.toEqual(expect.arrayContaining(["purchasePrice"]))
    for (const agent of [prices, costs, neither]) {
      const text = JSON.stringify(await view(agent))
      expect(text).not.toMatch(/"margin(Percent)?"/)
    }
    expect(JSON.stringify(await view(costs))).not.toContain("sellingPrice")
    expect(JSON.stringify(await view(neither))).not.toMatch(/sellingPrice|purchasePrice/)
    expect(material(await view(store), "stk-mug")).toMatchObject({ purchasePrice: 8, sellingPrice: 12, margin: 4, marginPercent: 33.3 })
  })

  it("is kept as it was when someone who cannot see prices saves", async () => {
    await store.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: 12 }).expect(200)
    const counter = await person("Storekeeper", { "stock.view": "all", "stock.edit": "all" })
    await counter.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: 1 }).expect(200)
    await counter.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: null }).expect(200)
    expect(stored("stk-mug")).toEqual({ price: 1200 })
  })

  it("cannot be changed by someone who may not change stock", async () => {
    const viewer = await person("Price looker", { "stock.view": "all", "prices.view": "all" })
    await viewer.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: 1 }).expect(403)
    expect(stored("stk-mug")).toEqual({ price: 1400 })
  })

  it("leaves the order price of products alone", async () => {
    const before = sql.prepare("SELECT id, unit_price_fils FROM products ORDER BY id").all()
    await store.patch("/api/stock/materials/stk-mug").send({ ...MUG, sellingPrice: 99 }).expect(200)
    expect(sql.prepare("SELECT id, unit_price_fils FROM products ORDER BY id").all()).toEqual(before)
  })
})
