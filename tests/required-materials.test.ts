// The required materials page: what open orders need of each material, for the production and store managers.
import { beforeEach, describe, expect, it } from "vitest"
import { addNewPermissions } from "../server/data/roles.ts"
import { tenantData } from "../server/data/tenant.ts"
import type { RequiredMaterialsView } from "../src/shared/api.ts"
import type { Role } from "../src/types.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const get = async (agent: Agent, query = "") => (await agent.get(`/api/required-materials${query}`).expect(200)).body as RequiredMaterialsView
const row = (view: RequiredMaterialsView, id: string) => view.materials.find((entry) => entry.id === id)!
const keysOf = (value: unknown): string[] => (value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : [])

let manager: Agent
beforeEach(async () => {
  await seed()
  manager = await signInAs("production_manager")
})

describe("who may open it", () => {
  it.each<Role>(["ceo", "admin", "production_manager", "store_manager"])("%s can", async (role) => {
    await get(await signInAs(role))
  })

  it.each<Role>(["sales_manager", "sales_executive", "accountant", "designer", "production_staff", "delivery", "customer"])("%s is refused", async (role) => {
    await (await signInAs(role)).get("/api/required-materials").expect(403)
  })

  it("is refused without signing in", async () => {
    const { default: request } = await import("supertest")
    const { app } = await import("./server.ts")
    await request(app).get("/api/required-materials").expect(401)
  })
})

describe("what it shows for the sample company", () => {
  it("adds up what the open orders' bills of materials call for, with the shortest material first", async () => {
    const view = await get(manager)
    expect(view.orders).toBe(11)
    expect(view.materials.map((entry) => [entry.id, entry.required, entry.onHand, entry.reserved, entry.available, entry.short])).toEqual([
      ["stk-mug", 950, 800, 950, -150, 150],
      ["stk-box", 280, 360, 280, 80, 0],
      ["stk-pen", 800, 900, 800, 100, 0],
      ["stk-note", 500, 600, 500, 100, 0],
      ["stk-polo", 120, 180, 120, 60, 0],
    ])
  })

  it("lists, under each material, the orders and lines that need it and how much each needs, and they add up", async () => {
    const view = await get(manager)
    for (const material of view.materials) {
      expect(material.needs.reduce((sum, line) => sum + line.need, 0)).toBe(material.required)
      for (const line of material.needs) expect(line.need).toBeGreaterThan(0)
    }
    const mug = row(view, "stk-mug")
    expect(mug.needs).toHaveLength(3)
    expect(mug.needs[0]).toMatchObject({ orderId: expect.stringMatching(/^GC-/), itemId: expect.any(String), line: expect.any(String), ordered: expect.any(Number), deliveryDate: expect.any(String), stage: expect.any(String) })
  })

  it("marks the estimated item", async () => {
    const view = await get(manager)
    expect(view.materials.filter((entry) => entry.onHandEstimated).map((entry) => entry.id)).toEqual(["stk-polo"])
  })

  it("warns about lines whose product has no bill of materials, and says why", async () => {
    const { unplanned } = await get(manager)
    expect(unplanned.map((line) => [line.orderId, line.line, line.reason])).toEqual([
      [orderId(126), "Power bank", "no_bill"],
      [orderId(128), "Leather folder", "no_bill"],
      [orderId(131), "Canvas tote", "no_bill"],
    ])
  })

  it("warns about a line that was typed over, and counts no material for it", async () => {
    const before = await get(manager)
    const typed = row(before, "stk-pen").needs[0]!.itemId
    sql.prepare("UPDATE order_items SET product_id = NULL WHERE tenant_id = 'giftcity' AND id = ?").run(typed)
    const after = await get(manager)
    expect(after.unplanned.find((line) => line.itemId === typed)).toMatchObject({ reason: "typed" })
    expect(after.materials.reduce((sum, entry) => sum + entry.required, 0)).toBeLessThan(before.materials.reduce((sum, entry) => sum + entry.required, 0))
  })
})

describe("which orders count", () => {
  it("leaves out delivered and cancelled orders", async () => {
    const before = await get(manager)
    const first = before.materials.flatMap((entry) => entry.needs).find((line) => line.orderId)!.orderId
    sql.prepare("UPDATE orders SET stage = 'delivered' WHERE tenant_id = 'giftcity' AND id = ?").run(first)
    const afterDelivery = await get(manager)
    expect(afterDelivery.orders).toBe(before.orders - 1)
    expect(afterDelivery.materials.flatMap((entry) => entry.needs).some((line) => line.orderId === first)).toBe(false)

    const second = afterDelivery.materials.flatMap((entry) => entry.needs)[0]!.orderId
    sql.prepare("UPDATE orders SET cancelled_at = '2026-12-01' WHERE tenant_id = 'giftcity' AND id = ?").run(second)
    const afterCancel = await get(manager)
    expect(afterCancel.orders).toBe(afterDelivery.orders - 1)
    expect(afterCancel.materials.flatMap((entry) => entry.needs).some((line) => line.orderId === second)).toBe(false)
  })
})

describe("the filters", () => {
  it("search by order number", async () => {
    const view = await get(manager, `?q=${orderId(126).slice(-5)}`)
    expect(view.orders).toBe(1)
    expect(new Set([...view.materials.flatMap((entry) => entry.needs), ...view.unplanned].map((line) => line.orderId))).toEqual(new Set([orderId(126)]))
    expect((await get(manager, "?q=NOPE")).orders).toBe(0)
  })

  it("by stage", async () => {
    const view = await get(manager, "?stage=design")
    const lines = [...view.materials.flatMap((entry) => entry.needs), ...view.unplanned]
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((line) => line.stage === "design")).toBe(true)
  })

  it("by delivery date, both ends included", async () => {
    const all = await get(manager)
    const dates = [...new Set([...all.materials.flatMap((entry) => entry.needs), ...all.unplanned].map((line) => line.deliveryDate))].sort()
    const view = await get(manager, `?from=${dates[0]}&to=${dates[0]}`)
    const lines = [...view.materials.flatMap((entry) => entry.needs), ...view.unplanned]
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((line) => line.deliveryDate === dates[0])).toBe(true)
    expect((await get(manager, "?from=2099-01-01")).orders).toBe(0)
  })

  it("short only keeps the materials that are short, and leaves the warning lines", async () => {
    const view = await get(manager, "?short=1")
    expect(view.materials.map((entry) => entry.id)).toEqual(["stk-mug"])
    expect(view.unplanned).toHaveLength(3)
  })

  it("measures the shortage against every open order, so a filter does not change it", async () => {
    const all = row(await get(manager), "stk-mug")
    expect(all).toMatchObject({ required: 950, onHand: 800, short: 150 })
    // The mugs are needed by orders at three stages. Show only one of them.
    const stages = new Set(all.needs.map((line) => line.stage))
    expect(stages.size).toBe(3)
    const [stage] = [...stages]
    const filtered = row(await get(manager, `?stage=${stage}`), "stk-mug")
    const shown = all.needs.filter((line) => line.stage === stage).reduce((sum, line) => sum + line.need, 0)
    expect(filtered.required).toBe(shown)
    expect(filtered.required).toBeLessThan(800)
    // The orders shown alone would not run the shelf out, but the other open orders take the rest.
    expect(filtered.short).toBe(150)
    expect(filtered.short).toBe(all.short)
    // The same holds for a search, a date range, and the Short only switch.
    const one = all.needs[0]!
    expect(row(await get(manager, `?q=${one.orderId.slice(-5)}`), "stk-mug").short).toBe(150)
    expect(row(await get(manager, `?from=${one.deliveryDate}&to=${one.deliveryDate}`), "stk-mug").short).toBe(150)
    expect(row(await get(manager, `?stage=${stage}&short=1`), "stk-mug").short).toBe(150)
  })

  it("shows every listed material with the same shortage as the unfiltered page", async () => {
    const view = await get(manager, "?stage=design")
    for (const material of view.materials) expect(material.short).toBe(row(await get(manager), material.id).short)
  })

  it("refuses a stage that does not exist, a bad date, and dates the wrong way round", async () => {
    await manager.get("/api/required-materials?stage=nope").expect(400)
    await manager.get("/api/required-materials?from=31-12-2026").expect(400)
    await manager.get("/api/required-materials?from=2026-12-31&to=2026-01-01").expect(400)
  })
})

describe("prices", () => {
  it("never appear, for anyone, not even those who may see prices elsewhere", async () => {
    for (const role of ["production_manager", "store_manager", "ceo"] as Role[]) {
      const keys = keysOf(await get(await signInAs(role)))
      expect(keys.filter((key) => /price|cost|margin|profit/i.test(key)), role).toEqual([])
    }
  })
})

describe("a company that already exists", () => {
  const held = () => (sql.prepare("SELECT role_id FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'production.materials' ORDER BY role_id").all() as { role_id: string }[]).map((entry) => entry.role_id)

  it("is given the permission once, for the template roles only, and a choice it makes afterwards is kept", async () => {
    const owner = await signInAs("ceo")
    await owner.post("/api/access/roles").send({ name: "Floor lead" }).expect(201)
    // Make the company look as it did before this release.
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'production.materials'").run()
    sql.prepare("DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key = 'production.materials'").run()

    const data = tenantData("giftcity")
    await addNewPermissions(data)
    expect(held()).toEqual(["admin", "ceo", "production_manager", "store_manager"])

    // A custom role does not get it, and a later change by the company is not undone.
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'production.materials' AND role_id = 'store_manager'").run()
    await addNewPermissions(data)
    expect(held()).toEqual(["admin", "ceo", "production_manager"])
  })
})
