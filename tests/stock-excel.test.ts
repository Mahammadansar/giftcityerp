// The Selling price and Estimate columns of the stock export and import.
import type { Test } from "supertest"
import writeXlsxFile from "write-excel-file/node"
import { beforeEach, describe, expect, it } from "vitest"
import { readUpload, XLSX_TYPE, type ReadSheet } from "../server/excel.ts"
import type { ImportPreview } from "../src/shared/api.ts"
import { seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>
type Cells = (string | number | null)[][]

const xlsx = (rows: Cells) => writeXlsxFile(rows.map((row) => row.map((value) => (value === null ? null : { value })))).toBuffer()
const asFile = (req: Test) =>
  req.buffer(true).parse((res, done) => {
    const chunks: Buffer[] = []
    res.on("data", (chunk: Buffer) => chunks.push(chunk))
    res.on("end", () => done(null, Buffer.concat(chunks)))
  })
const exported = async (agent: Agent) => (await asFile(agent.get("/api/stock/export.xlsx")).expect(200)).body as Buffer
const send = (agent: Agent, url: string, file: Buffer) => agent.post(url).set("Content-Type", XLSX_TYPE).send(file)
const preview = async (agent: Agent, file: Buffer) => (await send(agent, "/api/stock/import/preview", file).expect(200)).body as ImportPreview
const confirm = (agent: Agent, file: Buffer, counts: ImportPreview["counts"]) => send(agent, `/api/stock/import/confirm?new=${counts.new}&update=${counts.update}&error=${counts.error}`, file)
const cell = (data: ReadSheet, sku: string, header: string) => {
  const code = data.headers.indexOf("Code")
  const at = data.headers.indexOf(header)
  expect(at, header).toBeGreaterThanOrEqual(0)
  return data.rows.find((row) => row.cells[code] === sku)!.cells[at]
}
const item = (sku: string) => sql.prepare("SELECT on_hand, damaged, on_hand_estimated AS estimated, selling_price_fils AS selling, purchase_price_fils AS buying FROM stock_items WHERE sku = ?").get(sku)
const moves = () => (sql.prepare("SELECT COUNT(*) AS n FROM stock_moves WHERE tenant_id = 'giftcity'").get() as { n: number }).n

async function personWith(name: string, permissions: Record<string, string>) {
  const owner = await signInAs("ceo")
  const created = await owner.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = created.body.roles.find((entry: { name: string }) => entry.name === name)
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await owner.post("/api/access/users").send({ name, email, role: role.id, password: "giftcity" }).expect(201)
  return signIn(email)
}

let store: Agent
beforeEach(async () => {
  await seed()
  store = await signInAs("store_manager")
})

describe("the stock export", () => {
  it("has an Estimate column for everyone who may export, and no margin", async () => {
    const data = await readUpload(await exported(store))
    expect(data.headers).toContain("Estimate")
    expect(data.headers.some((header) => /margin/i.test(header))).toBe(false)
    expect(cell(data, "BLK-MUG-11", "Estimate")).toBe("No")
    expect(cell(data, "APP-POLO", "Estimate")).toBe("Yes")
    await store.post("/api/stock/materials/stk-mug/estimate").send({ qty: 800, from: 800 }).expect(200)
    expect(cell(await readUpload(await exported(store)), "BLK-MUG-11", "Estimate")).toBe("Yes")
  })

  it("has the selling price as a number, only for someone who may see prices", async () => {
    await store.patch("/api/stock/materials/stk-mug").send({ sku: "BLK-MUG-11", name: "Ceramic mug blank", unit: "pcs", reorderLevel: 400, supplierId: "s-print", sellingPrice: 12.5 }).expect(200)
    const data = await readUpload(await exported(store))
    expect(cell(data, "BLK-MUG-11", "Selling price (QAR)")).toEqual({ number: "12.5" })
    expect(cell(data, "PKG-BOX-MD", "Selling price (QAR)")).toBeNull()

    const costOnly = await personWith("Cost lister", { "office.access": "all", "stock.view": "all", "stock.export": "all", "cost.view": "all" })
    const noPrices = await readUpload(await exported(costOnly))
    expect(noPrices.headers).not.toContain("Selling price (QAR)")
    expect(noPrices.headers).toContain("Buying price (QAR)")
    expect(noPrices.headers).toContain("Estimate")

    const priceOnly = await personWith("Price lister", { "office.access": "all", "stock.view": "all", "stock.export": "all", "prices.view": "all" })
    const noCost = await readUpload(await exported(priceOnly))
    expect(noCost.headers).toContain("Selling price (QAR)")
    expect(noCost.headers).not.toContain("Buying price (QAR)")
  })
})

describe("the stock import template", () => {
  it("has the Selling price column only for someone who may see prices", async () => {
    const { readSheet } = await import("read-excel-file/universal")
    const header = async (agent: Agent) => (await readSheet((await asFile(agent.get("/api/stock/import/template.xlsx")).expect(200)).body as Buffer, 1))[0]
    expect(await header(store)).toContain("Selling price")
    const plain = await personWith("Stock importer", { "office.access": "all", "stock.view": "all", "stock.edit": "all", "stock.import": "all", "cost.view": "all" })
    expect(await header(plain)).not.toContain("Selling price")
  })
})

describe("importing selling prices", () => {
  const HEAD = ["Code", "Name", "Unit", "Reorder level", "Supplier", "Buying price", "Selling price"]

  it("sets the price of an existing item and a new one, and leaves a blank cell alone", async () => {
    const file = await xlsx([HEAD, ["BLK-MUG-11", null, null, null, null, null, 12.5], ["NEW-CAP-01", "Cap blank", "pcs", 50, null, 7.5, 15], ["BLK-PEN-MT", null, null, null, null, null, null]])
    const view = await preview(store, file)
    expect(view.counts).toEqual({ new: 1, update: 1, unchanged: 1, error: 0 })
    expect(view.rows.find((row) => row.label === "BLK-MUG-11")).toMatchObject({ action: "update", changes: ["selling price"] })
    await confirm(store, file, view.counts).expect(200)
    expect(item("BLK-MUG-11")).toMatchObject({ selling: 1250, buying: 800, on_hand: 800 })
    expect(item("NEW-CAP-01")).toMatchObject({ selling: 1500, buying: 750, on_hand: 0, estimated: 0 })
    expect(item("BLK-PEN-MT")).toMatchObject({ selling: 900 })
  })

  it("is refused for a bad number, and for someone who may not see prices", async () => {
    for (const price of [-1, 1.234]) {
      const view = await preview(store, await xlsx([HEAD, ["BLK-MUG-11", null, null, null, null, null, price]]))
      expect(view.counts.error).toBe(1)
    }
    const view = await preview(store, await xlsx([HEAD, ["BLK-MUG-11", null, null, null, null, null, "abc"]]))
    expect(view.rows[0]!.problem).toBe("Selling price must be a number, without commas or currency, such as 1200 or 12.50.")

    const noPrices = await personWith("Cost importer", { "office.access": "all", "stock.view": "all", "stock.edit": "all", "stock.import": "all", "cost.view": "all" })
    const refused = await preview(noPrices, await xlsx([HEAD, ["BLK-MUG-11", null, null, null, null, null, 9]]))
    expect(refused.rows[0]!.problem).toBe("Your role cannot set selling prices. Leave the Selling price column empty.")
    expect(item("BLK-MUG-11")).toMatchObject({ selling: 1400 })
  })

  it("never reads a quantity or the Estimate mark", async () => {
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 500, from: 600 }).expect(200)
    const before = [item("STN-NB-A5"), item("BLK-MUG-11"), moves()]
    const file = await xlsx([[...HEAD, "On hand", "Estimate"], ["STN-NB-A5", null, null, null, null, null, 11, 9999, "No"], ["BLK-MUG-11", null, null, null, null, null, 12, 1, "Yes"]])
    const view = await preview(store, file)
    expect(view.note).toContain("On hand, Estimate, Reserved and Damaged columns are not read")
    await confirm(store, file, view.counts).expect(200)
    expect(item("STN-NB-A5")).toEqual({ ...(before[0] as object), selling: 1100 })
    expect(item("BLK-MUG-11")).toEqual({ ...(before[1] as object), selling: 1200 })
    expect(moves()).toBe(before[2])
  })

  it("brings an export with prices and an estimate back unchanged", async () => {
    await store.patch("/api/stock/materials/stk-mug").send({ sku: "BLK-MUG-11", name: "Ceramic mug blank", unit: "pcs", reorderLevel: 400, supplierId: "s-print", sellingPrice: 12.5 }).expect(200)
    await store.post("/api/stock/materials/stk-note/estimate").send({ qty: 500, from: 600 }).expect(200)
    const file = await exported(store)
    const view = await preview(store, file)
    expect(view.counts).toEqual({ new: 0, update: 0, unchanged: (await readUpload(file)).rows.length, error: 0 })
  })
})
