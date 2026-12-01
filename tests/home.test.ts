// Each person's home page, menu, and open pages follow their permissions, in any company.
import fs from "node:fs"
import path from "node:path"
import request from "supertest"
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { DEMO_PASSWORD, DEMO_USERS } from "../src/data/demo.ts"
import type { AccessRoles, AccessUsers, HomeView } from "../src/shared/api.ts"
import { canOpen, homeFor, homeKind, menuFor, orderListPath, orderPath } from "../src/shared/navigation.ts"
import { canSeeMoney, canSeePrices } from "../src/shared/permissions.ts"
import type { User } from "../src/types.ts"
import { app, orderId, seed, signIn, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signIn>>

const restoreBoth = async () => {
  await seed()
  await restoreSample("pearl")
}
const me = async (agent: Agent) => (await agent.get("/api/auth/me").expect(200)).body.user as User
const home = async (agent: Agent) => (await agent.get("/api/home").expect(200)).body as HomeView
// The first account of each role.
const emails = Object.fromEntries(DEMO_USERS.toReversed().map((user) => [user.role, user.email])) as Record<string, string>

const ORDERS = "/office/orders"
const PAYMENTS = "/office/payments"
const ACCESS = "/office/access"
const FLOOR = "/production/orders"
const VANS = "/production/deliveries"
const SCREENS = ["/overview", ORDERS, PAYMENTS, FLOOR, VANS, ACCESS, "/portal"]

/** What each of the eleven roles gets: its home, then the rest of its menu. */
const EXPECTED: Record<string, { home: string; menu: [string, string][] }> = {
  ceo: { home: "overview", menu: [["/home", "Business overview"], [ORDERS, "Orders"], [PAYMENTS, "Payments"], ["/office/stock", "Stock"], [FLOOR, "Production orders"], [VANS, "Deliveries"], [ACCESS, "Access"]] },
  admin: { home: "overview", menu: [["/home", "Business overview"], [ORDERS, "Orders"], [PAYMENTS, "Payments"], ["/office/stock", "Stock"], [FLOOR, "Production orders"], [VANS, "Deliveries"], [ACCESS, "Access"]] },
  sales_manager: { home: "pipeline", menu: [["/home", "Team pipeline"], ["/overview", "Business overview"], [ORDERS, "Orders"], [PAYMENTS, "Payments"]] },
  sales_executive: { home: "my-work", menu: [["/home", "My work"], [ORDERS, "Orders"]] },
  accountant: { home: "payments", menu: [["/home", "Payments and dues"], ["/overview", "Business overview"], [ORDERS, "Orders"], [PAYMENTS, "Payments"], ["/office/stock", "Stock"]] },
  production_manager: { home: "production", menu: [["/home", "Production board"], [FLOOR, "Orders"], [VANS, "Deliveries"]] },
  designer: { home: "artwork", menu: [["/home", "Artwork queue"], [FLOOR, "Orders"]] },
  production_staff: { home: "work-items", menu: [["/home", "My work items"], [FLOOR, "Orders"]] },
  delivery: { home: "deliveries", menu: [["/home", "Today’s deliveries"], [VANS, "Deliveries"]] },
  store_manager: { home: "stock", menu: [["/home", "Stock and shortages"], [ORDERS, "Orders"], ["/office/stock", "Stock"]] },
  customer: { home: "my-orders", menu: [["/home", "My orders"], ["/portal", "All orders"]] },
}

beforeAll(restoreBoth)

describe("the eleven sample roles", () => {
  it("are all listed", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(emails).sort())
  })

  it.each(Object.entries(EXPECTED))("%s lands on its own home page", async (role, expected) => {
    const user = await me(await signIn(emails[role]!))
    expect(homeKind(user)).toBe(expected.home)
    expect(homeFor(user)).toBe("/home")
  })

  it.each(Object.entries(EXPECTED))("%s has a menu of only the pages it may open", async (role, expected) => {
    const user = await me(await signIn(emails[role]!))
    const menu = menuFor(user)
    expect(menu.map((entry) => [entry.path, entry.label])).toEqual(expected.menu)
    // A direct link opens exactly the screens in the menu. The overview is also the owners' home.
    const listed = new Set(menu.map((entry) => entry.path))
    if (expected.home === "overview") listed.add("/overview")
    for (const screen of SCREENS) expect(canOpen(user, screen), screen).toBe(listed.has(screen))
  })

  it.each(Object.keys(EXPECTED))("%s is allowed by the server exactly where the menu leads", async (role) => {
    const agent = await signIn(emails[role]!)
    const user = await me(agent)
    const payments = await agent.get("/api/payments")
    // The menu also needs the office screens, so it is never wider than the server.
    if (canOpen(user, PAYMENTS)) expect(payments.status).toBe(200)
    if (payments.status === 403) expect(canOpen(user, PAYMENTS)).toBe(false)
    expect((await agent.get("/api/access/activity")).status).toBe(canOpen(user, ACCESS) ? 200 : 403)
  })

  it.each(Object.keys(EXPECTED))("%s opens single orders only through its own screens", async (role) => {
    const user = await me(await signIn(emails[role]!))
    const link = orderPath(user, "GC-1")
    expect(link).not.toBeNull()
    expect(canOpen(user, link!)).toBe(true)
    expect(canOpen(user, "/portal/orders/GC-1")).toBe(user.kind === "customer")
    // Delivery staff work from the deliveries screen and have no order list.
    expect(orderListPath(user) === null).toBe(role === "delivery")
  })

  it.each([
    { role: "ceo", office: true, production: true },
    { role: "designer", office: false, production: true },
    { role: "delivery", office: false, production: true },
    { role: "sales_executive", office: true, production: false },
    { role: "customer", office: false, production: false },
  ])("$role follows the short links /office ($office) and /production ($production)", async ({ role, office, production }) => {
    const user = await me(await signIn(emails[role]!))
    for (const [link, expected] of [["/office", office], ["/office/", office], ["/production", production], ["/production/", production]] as const) {
      expect(canOpen(user, link), link).toBe(expected)
    }
  })

  it("treats a trailing slash or a filter as the same page, and an unknown page as closed", async () => {
    const designer = await me(await signIn(emails.designer!))
    expect(canOpen(designer, `${FLOOR}/`)).toBe(true)
    expect(canOpen(designer, `${FLOOR}?stage=qc`)).toBe(true)
    expect(canOpen(designer, `${PAYMENTS}/`)).toBe(false)
    for (const unknown of ["/office/reports", "/office/orders/a/b", "/"]) expect(canOpen(designer, unknown), unknown).toBe(false)
    expect(canOpen(designer, "/no-access")).toBe(true)
  })
})

// The same patterns the order routes are held to.
const COST = /"(unitCost|cost|profit|purchasePrice)"\s*:/
const SELLING = /"(unitPrice|money|total|paid|pending|payStatus|discount|vatRate|amount)"\s*:|QAR/

describe("what a home page is sent", () => {
  beforeAll(restoreBoth)

  it.each(Object.keys(EXPECTED))("%s gets only the parts and figures it may see", async (role) => {
    const agent = await signIn(emails[role]!)
    const user = await me(agent)
    const response = await agent.get("/api/home").expect(200)
    const view = response.body as HomeView
    expect("payments" in view).toBe("payments.view" in user.grants)
    expect("collected" in view).toBe("reports.view" in user.grants)
    expect("customers" in view).toBe("customers.view" in user.grants)
    expect("quotes" in view).toBe("quotations.manage" in user.grants)
    expect("stock" in view).toBe("stock.view" in user.grants)
    if (!canSeeMoney(role)) expect(response.text).not.toMatch(SELLING)
    if (!canSeePrices(role)) expect(response.text).not.toMatch(COST)
  })

  it("limits a sales executive to their own customers, quotations, and orders", async () => {
    const view = await home(await signIn(emails.sales_executive!))
    for (const list of [view.customers!, view.quotes!]) {
      expect(list.length).toBeGreaterThan(0)
      expect(new Set(list.map((row) => row.salespersonId))).toEqual(new Set(["u-exec"]))
    }
    expect(new Set(view.orders.map((order) => order.salespersonId))).toEqual(new Set(["u-exec"]))
  })

  it("gives a customer their own orders and nothing internal", async () => {
    const view = await home(await signIn(emails.customer!))
    expect(Object.keys(view).sort()).toEqual(["orders", "today"])
    expect(new Set(view.orders.map((order) => order.customerId))).toEqual(new Set(["c-abc"]))
  })

  it("adds up the cash collected today and this month", async () => {
    const view = await home(await signIn(emails.accountant!))
    const sum = (like: string) => (sql.prepare("SELECT COALESCE(SUM(amount_fils), 0) / 100.0 AS n FROM payments WHERE tenant_id = 'giftcity' AND voided_at = '' AND date LIKE ?").get(like) as { n: number }).n
    expect(view.collected).toEqual({ today: sum(view.today), month: sum(`${view.today.slice(0, 7)}-%`) })
    expect(view.payments!.collectedToday).toBe(view.collected!.today)
  })

  it("gives the store its stock, and each company only its own", async () => {
    const view = await home(await signIn(emails.store_manager!))
    expect(view.stock!.length).toBe(5)
    expect(view.stock!.find((item) => item.sku === "BLK-MUG-11")).toMatchObject({ onHand: 800, reserved: 950, supplier: "Doha Print Supplies", purchasePrice: 8 })

    const response = await (await signIn("dana@pearlprints.example")).get("/api/home").expect(200)
    const pearl = response.body as HomeView
    expect(pearl.stock).toEqual([])
    expect(pearl.orders).toHaveLength(3)
    expect(response.text).not.toMatch(/Gift City|ABC Trading|Doha|QAR|u-exec/)
  })

  it("needs a session", async () => {
    await request(app).get("/api/home").expect(401)
  })
})

describe("a company's own roles", () => {
  const owner = () => signIn(emails.ceo!)

  /** A new role with these permissions, and someone signed in with it. */
  async function person(name: string, permissions: Record<string, string>) {
    const admin = await owner()
    const created = await admin.post("/api/access/roles").send({ name, permissions }).expect(201)
    const role = (created.body as AccessRoles).roles.find((entry) => entry.name === name)!
    const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
    await admin.post("/api/access/users").send({ name, email, role: role.id, password: DEMO_PASSWORD }).expect(201)
    const agent = await signIn(email)
    return { agent, user: await me(agent) }
  }

  beforeAll(restoreBoth)

  it("gets a home built from what it may see", async () => {
    const { agent, user } = await person("Front desk", { "office.access": "all", "orders.view": "all", "customers.view": "all" })
    expect(homeKind(user)).toBe("summary")
    expect(homeFor(user)).toBe("/home")
    expect(menuFor(user)).toEqual([{ path: "/home", label: "Home" }, { path: ORDERS, label: "Orders" }])
    const response = await agent.get("/api/home").expect(200)
    expect(Object.keys(response.body).sort()).toEqual(["customers", "orders", "today"])
    expect(response.body.orders.length).toBeGreaterThan(0)
    expect(response.text).not.toMatch(SELLING)
    expect(response.text).not.toMatch(COST)
  })

  it("gets a home with no office screens at all", async () => {
    const { agent, user } = await person("Stock counter", { "stock.view": "all" })
    expect(homeKind(user)).toBe("summary")
    expect(menuFor(user)).toEqual([{ path: "/home", label: "Home" }])
    const view = await home(agent)
    expect(view.orders).toEqual([])
    expect(view.stock).toHaveLength(5)
    expect(view.stock![0]).not.toHaveProperty("purchasePrice")
    expect(canOpen(user, ORDERS)).toBe(false)
  })

  it.each([
    ["Auditor", { "office.access": "all", "orders.view": "all", "reports.view": "all" }, "overview"],
    ["Courier", { "production.access": "all", "orders.view": "all", "delivery.manage": "all" }, "deliveries"],
    ["Cashier", { "office.access": "all", "orders.view": "all", "prices.view": "all", "payments.view": "all", "payments.record": "all" }, "payments"],
    ["Inspector", { "production.access": "all", "orders.view": "all", "qc.sign": "all" }, "production"],
    ["Partner seller", { "office.access": "all", "orders.view": "own", "orders.salesperson": "all" }, "my-work"],
  ])("%s lands on the desk its permissions describe", async (name, permissions, expected) => {
    const { agent, user } = await person(name, permissions)
    expect(homeKind(user)).toBe(expected)
    await home(agent)
  })

  it("with nothing ticked has no home, no menu, and no figures", async () => {
    const { agent, user } = await person("Nobody", {})
    expect(homeKind(user)).toBeNull()
    expect(homeFor(user)).toBe("/no-access")
    expect(menuFor(user)).toEqual([])
    for (const screen of ["/home", ...SCREENS]) expect(canOpen(user, screen), screen).toBe(false)
    expect(await home(agent)).toMatchObject({ orders: [] })
    expect(Object.keys(await home(agent)).sort()).toEqual(["orders", "today"])
  })

  it("keeps every home when roles are renamed", async () => {
    const admin = await owner()
    for (const [role, expected] of Object.entries(EXPECTED)) {
      await admin.patch(`/api/access/roles/${role}`).send({ name: `Team ${role.length}-${role}` }).expect(200)
      expect(homeKind(await me(await signIn(emails[role]!))), role).toBe(expected.home)
    }
  })

  it("changes the menu when a permission is taken away", async () => {
    const admin = await owner()
    await admin.patch("/api/access/roles/accountant").send({ permissions: { "reports.view": false } }).expect(200)
    const user = await me(await signIn(emails.accountant!))
    expect(canOpen(user, "/overview")).toBe(false)
    expect(menuFor(user).map((entry) => entry.path)).not.toContain("/overview")
  })
})

describe("the access screen offers only what will be accepted", () => {
  beforeAll(restoreBoth)
  const users = async (agent: Agent) => (await agent.get("/api/access/users").expect(200)).body as AccessUsers

  it("hides disabling for the last person who can manage", async () => {
    const admin = await signIn(emails.ceo!)
    expect((await users(admin)).users.find((user) => user.id === "u-ceo")).toMatchObject({ manageable: true, canDisable: true })
    await admin.patch("/api/access/users/u-admin").send({ active: false }).expect(200)
    const view = await users(admin)
    expect(view.users.find((user) => user.id === "u-ceo")).toMatchObject({ canDisable: false })
    expect(view.users.find((user) => user.id === "u-admin")).toMatchObject({ manageable: true, canDisable: false })
  })

  it("marks people and roles beyond the viewer's reach", async () => {
    await restoreBoth()
    const admin = await signIn(emails.ceo!)
    await admin.patch("/api/access/roles/accountant").send({ permissions: { "users.manage": "all" } }).expect(200)
    const view = await users(await signIn(emails.accountant!))
    expect(view.users.find((user) => user.id === "u-ceo")).toMatchObject({ manageable: false, canDisable: false })
    expect(view.users.find((user) => user.id === "u-faisal")).toMatchObject({ manageable: true })
    expect(view.roles.find((role) => role.id === "ceo")).toMatchObject({ assignable: false })
    expect(view.roles.find((role) => role.id === "accountant")).toMatchObject({ assignable: true })
  })
})

describe("the screens", () => {
  const root = path.join(import.meta.dirname, "..", "src")
  const screens = ["pages", "components"].flatMap((folder) =>
    fs.readdirSync(path.join(root, folder), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".tsx")).map((name) => `${folder}/${name}`),
  )
  const containing = (pattern: RegExp) => screens.filter((file) => pattern.test(fs.readFileSync(path.join(root, file), "utf8")))

  it("write no currency of their own", () => {
    expect(screens.length).toBeGreaterThan(8)
    expect(containing(/\bQAR\b/)).toEqual([])
  })

  it("hide a button the person cannot use instead of disabling it", () => {
    expect(containing(/disabled=\{[^}]*\b(can|covers|canOpen|canAdvance)\(/)).toEqual([])
  })

  it("show an order link only to someone who can open the order", async () => {
    await restoreBoth()
    const customer = await me(await signIn(emails.customer!))
    expect(orderPath(customer, orderId(125))).toBe(`/portal/orders/${orderId(125)}`)
  })
})
