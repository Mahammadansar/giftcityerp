// GET /api/dashboard: who may open it, what each real role is given, and that the kept answer is
// never shared between companies or between sets of permissions.
import request from "supertest"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearDashboardCache, DASHBOARD_KEPT_MS, dashboardKey } from "../server/dashboard-routes.ts"
import { dataVersion, tenantData } from "../server/data/tenant.ts"
import { restoreSample } from "../server/data/samples.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessRoles, DashboardView } from "../src/shared/api.ts"
import type { Role } from "../src/types.ts"
import { app, orderId, seed, signIn, signInAs } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const get = async (agent: Agent) => (await agent.get("/api/dashboard").expect(200)).body as DashboardView
const parts = (view: DashboardView) => Object.keys(view).filter((key) => !["generatedAt", "today"].includes(key)).sort()
const withoutTime = (view: DashboardView) => Object.fromEntries(Object.entries(view).filter(([key]) => key !== "generatedAt"))

let owner: Agent
beforeEach(async () => {
  await seed()
  await restoreSample("pearl")
  clearDashboardCache()
  owner = await signInAs("ceo")
})

/** A role made for the test, with only these permissions, and someone signed in as it. */
async function person(name: string, permissions: Record<string, string>) {
  const created = await owner.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = (created.body as AccessRoles).roles.find((entry) => entry.name === name)!
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await owner.post("/api/access/users").send({ name, email, role: role.id, password: DEMO_PASSWORD }).expect(201)
  return signIn(email)
}

describe("who may open it", () => {
  it.each<Role>(["ceo", "admin"])("%s can", async (role) => {
    await get(await signInAs(role))
  })

  it.each<Role>(["sales_manager", "sales_executive", "accountant", "production_manager", "store_manager", "designer", "production_staff", "delivery", "customer"])("%s is refused", async (role) => {
    await (await signInAs(role)).get("/api/dashboard").expect(403)
  })

  it("is refused without signing in", async () => {
    await request(app).get("/api/dashboard").expect(401)
  })
})

describe("what the sample company's owner is given", () => {
  it("has every part, from the live records", async () => {
    const view = await get(owner)
    expect(parts(view)).toEqual(["collected", "dues", "orders", "quotations", "sales", "stock"])
    expect(view.orders!.open).toBeGreaterThan(0)
    expect(view.orders!.byStage.reduce((sum, entry) => sum + entry.count, 0)).toBe(view.orders!.open)
    expect(view.stock!.short.map((entry) => entry.id)).toEqual(["stk-mug"])
  })
})

describe("a role that may open the dashboard, with real permissions", () => {
  const DASH = { "dashboard.view": "all" }

  it("with nothing else is given no part at all", async () => {
    expect(parts(await get(await person("Only dash", DASH)))).toEqual([])
  })

  it("with only orders is given counts, and not one amount or money word", async () => {
    const view = await get(await person("Orders only", { ...DASH, "orders.view": "all" }))
    expect(parts(view)).toEqual(["orders"])
    expect(JSON.stringify(view)).not.toMatch(/amount|owed|value|collected|dues|sales|price/i)
  })

  it("with prices but not payments gets sales, and no collected money or dues", async () => {
    const view = await get(await person("Prices only", { ...DASH, "orders.view": "all", "prices.view": "all" }))
    expect(parts(view)).toEqual(["orders", "sales"])
  })

  it("with payments but not prices gets no money at all", async () => {
    const view = await get(await person("Payments only", { ...DASH, "orders.view": "all", "payments.view": "all" }))
    expect(parts(view)).toEqual(["orders"])
  })

  it("with prices and payments gets the money parts, and no quotations or stock", async () => {
    const view = await get(await person("Money", { ...DASH, "orders.view": "all", "prices.view": "all", "payments.view": "all" }))
    expect(parts(view)).toEqual(["collected", "dues", "orders", "sales"])
  })

  it("gets the quotation counts only with quotations.view, and no amounts in them", async () => {
    const view = await get(await person("Quotes", { ...DASH, "quotations.view": "all" }))
    expect(parts(view)).toEqual(["quotations"])
    expect(JSON.stringify(view)).not.toMatch(/amount|total|price|value/i)
  })

  it("gets the stock lists only with stock.view", async () => {
    expect(parts(await get(await person("Stock", { ...DASH, "stock.view": "all" })))).toEqual(["stock"])
  })

  it("never carries a cost or profit, even with cost.view", async () => {
    const view = await get(await person("All money", { ...DASH, "orders.view": "all", "prices.view": "all", "payments.view": "all", "cost.view": "all", "stock.view": "all", "quotations.view": "all" }))
    expect(JSON.stringify(view)).not.toMatch(/cost|profit|margin/i)
  })
})

describe("the kept answer", () => {
  it("is reused for a few seconds, and worked out again after that", async () => {
    const first = await get(owner)
    expect(await get(owner)).toEqual(first)
    const clock = vi.spyOn(Date, "now")
    try {
      clock.mockReturnValue(Date.now() + DASHBOARD_KEPT_MS - 500)
      expect((await get(owner)).generatedAt).toBe(first.generatedAt)
      clock.mockReturnValue(Date.now() + DASHBOARD_KEPT_MS + 500)
      expect((await get(owner)).generatedAt).not.toBe(first.generatedAt)
    } finally {
      clock.mockRestore()
    }
  })

  it("is thrown away when the books change, so the next look shows the change", async () => {
    const before = await get(owner)
    const accountant = await signInAs("accountant")
    const url = `/api/orders/${orderId(125)}`
    const paymentId = `PAY-${orderId(125)}`
    await accountant.post(`${url}/payments/${paymentId}/void`).send({ reason: "Entered twice" }).expect(200)
    const after = await get(owner)
    expect(after.generatedAt).not.toBe(before.generatedAt)
    expect(after.dues!.owed).toBeGreaterThan(before.dues!.owed)
  })

  it("counts every write for that company, and no other company's", async () => {
    const ours = dataVersion("giftcity")
    const theirs = dataVersion("pearl")
    await tenantData("giftcity").update("customers", { id: "c-abc" }, { sector: "Trading" })
    expect(dataVersion("giftcity")).toBeGreaterThan(ours)
    expect(dataVersion("pearl")).toBe(theirs)
  })

  it("is never shown to another company", async () => {
    const pearl = await signIn("dana@pearlprints.example")
    const ours = await get(owner)
    const theirs = await get(pearl)
    expect(withoutTime(theirs)).not.toEqual(withoutTime(ours))
    // What Pearl Prints sees is what it would see with nothing kept.
    clearDashboardCache()
    expect(withoutTime(await get(pearl))).toEqual(withoutTime(theirs))
    // And the other way round.
    expect(withoutTime(await get(owner))).toEqual(withoutTime(ours))
  })

  it("is never shown to a different set of permissions, whichever asks first", async () => {
    const small = await person("Counts", { "dashboard.view": "all", "orders.view": "all" })
    expect(parts(await get(small))).toEqual(["orders"])
    expect(parts(await get(owner))).toEqual(["collected", "dues", "orders", "quotations", "sales", "stock"])
    expect(parts(await get(small))).toEqual(["orders"])
    clearDashboardCache()
    expect(parts(await get(owner))).toContain("collected")
    expect(parts(await get(small))).toEqual(["orders"])
  })

  it("is keyed by company and grants, and by person only when their records are their own", () => {
    const all = { id: "u1", grants: { "orders.view": "all", "prices.view": "all" } } as const
    expect(dashboardKey("giftcity", all)).toBe(dashboardKey("giftcity", { ...all, id: "u2" }))
    expect(dashboardKey("giftcity", all)).not.toBe(dashboardKey("pearl", all))
    expect(dashboardKey("giftcity", all)).not.toBe(dashboardKey("giftcity", { id: "u1", grants: { "orders.view": "all" } }))
    const own = { id: "u1", grants: { "orders.view": "own" } } as const
    expect(dashboardKey("giftcity", own)).not.toBe(dashboardKey("giftcity", { ...own, id: "u2" }))
    expect(dashboardKey("giftcity", own)).not.toBe(dashboardKey("giftcity", all))
  })
})
