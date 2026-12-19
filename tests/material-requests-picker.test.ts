// The list of materials a request can be made for, so production can ask for one no open order needs yet.
import { beforeEach, describe, expect, it } from "vitest"
import type { MaterialRequestsView } from "../src/shared/api.ts"
import { seed, signInAs } from "./server.ts"

beforeEach(seed)

const view = async (role: Parameters<typeof signInAs>[0]) => (await (await signInAs(role)).get("/api/material-requests").expect(200)).body as MaterialRequestsView

describe("materials a request can be made for", () => {
  it("lists every material by name, with only its name, code and unit", async () => {
    const { materials } = await view("production_manager")
    expect(materials.length).toBeGreaterThan(0)
    expect(materials.map((row) => row.name)).toEqual(materials.map((row) => row.name).toSorted())
    for (const row of materials) expect(Object.keys(row).sort()).toEqual(["id", "name", "sku", "unit"])
    expect(materials.map((row) => row.id)).toContain("stk-pen")
  })

  it("lets a request be made for a material no open order needs", async () => {
    const store = await signInAs("store_manager")
    await store.post("/api/stock/materials").send({ sku: "INK-BLK", name: "Black ink", unit: "ml", reorderLevel: 100, openingCount: 400 }).expect(201)
    const production = await signInAs("production_manager")
    const required = (await production.get("/api/required-materials").expect(200)).body.materials as { sku: string }[]
    expect(required.map((row) => row.sku)).not.toContain("INK-BLK")
    const ink = (await view("production_manager")).materials.find((row) => row.sku === "INK-BLK")
    expect(ink).toBeDefined()
    await production.post("/api/material-requests").send({ stockId: ink!.id, qty: 10, neededBy: "", note: "" }).expect(201)
  })
})
