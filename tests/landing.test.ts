// Where each person lands after signing in, and which menu and pages they get, in any company.
import fs from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { DEMO_PASSWORD, DEMO_USERS } from "../src/data/demo.ts"
import type { AccessRoles, AccessUsers } from "../src/shared/api.ts"
import { canOpen, landingFor, menuFor, orderListPath, orderPath } from "../src/shared/navigation.ts"
import type { User } from "../src/types.ts"
import { orderId, seed, signIn } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signIn>>

const restoreBoth = async () => {
  await seed()
  await restoreSample("pearl")
}
const me = async (agent: Agent) => (await agent.get("/api/auth/me").expect(200)).body.user as User
// The first account of each role.
const emails = Object.fromEntries(DEMO_USERS.toReversed().map((user) => [user.role, user.email])) as Record<string, string>

const ORDERS = "/office/orders"
const CUSTOMERS = "/office/customers"
const QUOTATIONS = "/office/quotations"
const PAYMENTS = "/office/payments"
const STOCK = "/office/stock"
const ATTENDANCE = "/office/attendance"
const ACCESS = "/office/access"
const DASHBOARD = "/dashboard"
const FLOOR = "/production/orders"
const VANS = "/production/deliveries"
const MATERIALS = "/production/materials"
const PORTAL = "/portal"
const SCREENS = [DASHBOARD, ORDERS, CUSTOMERS, QUOTATIONS, PAYMENTS, STOCK, FLOOR, MATERIALS, VANS, ACCESS, PORTAL]
// Pages that no longer exist for anyone.
const REMOVED = ["/home", "/overview", "/office/expenses", "/office/tasks", "/office/reports", "/office/alerts"]

/** What each of the eleven roles gets: the page it lands on, then its menu. */
const EXPECTED: Record<string, { landing: string; menu: [string, string][] }> = {
  ceo: { landing: ORDERS, menu: [[DASHBOARD, "Dashboard"], [ORDERS, "Orders"], [CUSTOMERS, "Customers"], [QUOTATIONS, "Quotations"], [PAYMENTS, "Payments"], [STOCK, "Stock"], [FLOOR, "Production orders"], [MATERIALS, "Required materials"], [VANS, "Deliveries"], [ATTENDANCE, "Attendance"], [ACCESS, "Access"]] },
  admin: { landing: ACCESS, menu: [[DASHBOARD, "Dashboard"], [ORDERS, "Orders"], [CUSTOMERS, "Customers"], [QUOTATIONS, "Quotations"], [PAYMENTS, "Payments"], [STOCK, "Stock"], [FLOOR, "Production orders"], [MATERIALS, "Required materials"], [VANS, "Deliveries"], [ATTENDANCE, "Attendance"], [ACCESS, "Access"]] },
  sales_manager: { landing: ORDERS, menu: [[ORDERS, "Orders"], [CUSTOMERS, "Customers"], [QUOTATIONS, "Quotations"], [PAYMENTS, "Payments"]] },
  sales_executive: { landing: ORDERS, menu: [[ORDERS, "Orders"], [CUSTOMERS, "Customers"], [QUOTATIONS, "Quotations"]] },
  accountant: { landing: PAYMENTS, menu: [[ORDERS, "Orders"], [PAYMENTS, "Payments"], [STOCK, "Stock"]] },
  production_manager: { landing: FLOOR, menu: [[FLOOR, "Orders"], [MATERIALS, "Required materials"], [VANS, "Deliveries"]] },
  designer: { landing: FLOOR, menu: [[FLOOR, "Orders"]] },
  production_staff: { landing: FLOOR, menu: [[FLOOR, "Orders"]] },
  delivery: { landing: VANS, menu: [[VANS, "Deliveries"]] },
  store_manager: { landing: STOCK, menu: [[ORDERS, "Orders"], [STOCK, "Stock"], [MATERIALS, "Required materials"]] },
  customer: { landing: PORTAL, menu: [[PORTAL, "All orders"]] },
}

beforeAll(restoreBoth)

describe("the eleven sample roles", () => {
  it("are all listed", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(emails).sort())
  })

  it.each(Object.entries(EXPECTED))("%s lands on its own first page, and can open it", async (role, expected) => {
    const user = await me(await signIn(emails[role]!))
    expect(landingFor(user)).toBe(expected.landing)
    expect(canOpen(user, expected.landing)).toBe(true)
  })

  it.each(Object.entries(EXPECTED))("%s has a menu of only the pages it may open", async (role, expected) => {
    const user = await me(await signIn(emails[role]!))
    const menu = menuFor(user)
    expect(menu.map((entry) => [entry.path, entry.label])).toEqual(expected.menu)
    // A direct link opens exactly the screens in the menu.
    const listed = new Set(menu.map((entry) => entry.path))
    for (const screen of SCREENS) expect(canOpen(user, screen), screen).toBe(listed.has(screen))
    for (const gone of REMOVED) expect(canOpen(user, gone), gone).toBe(false)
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

describe("a company's own roles", () => {
  const owner = () => signIn(emails.ceo!)

  /** A new role with these permissions, and someone signed in with it. */
  async function person(name: string, permissions: Record<string, string>) {
    const admin = await owner()
    const created = await admin.post("/api/access/roles").send({ name, permissions }).expect(201)
    const role = (created.body as AccessRoles).roles.find((entry) => entry.name === name)!
    const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
    await admin.post("/api/access/users").send({ name, email, role: role.id, password: DEMO_PASSWORD }).expect(201)
    return me(await signIn(email))
  }

  beforeAll(restoreBoth)

  it.each([
    ["Front desk", { "office.access": "all", "orders.view": "all", "customers.view": "all" }, ORDERS, [[ORDERS, "Orders"], [CUSTOMERS, "Customers"]]],
    ["Auditor", { "office.access": "all", "orders.view": "all", "reports.view": "all" }, ORDERS, [[ORDERS, "Orders"]]],
    ["Partner seller", { "office.access": "all", "orders.view": "own", "orders.salesperson": "all" }, ORDERS, [[ORDERS, "Orders"]]],
    ["Cashier", { "office.access": "all", "orders.view": "all", "prices.view": "all", "payments.view": "all", "payments.record": "all" }, PAYMENTS, [[ORDERS, "Orders"], [PAYMENTS, "Payments"]]],
    ["Stock viewer", { "office.access": "all", "stock.view": "all" }, STOCK, [[STOCK, "Stock"]]],
    ["Stock keeper", { "office.access": "all", "orders.view": "all", "stock.view": "all", "stock.edit": "all" }, STOCK, [[ORDERS, "Orders"], [STOCK, "Stock"]]],
    ["Courier", { "production.access": "all", "orders.view": "all", "delivery.manage": "all" }, VANS, [[VANS, "Deliveries"]]],
    ["Inspector", { "production.access": "all", "production.orders": "all", "orders.view": "all", "qc.sign": "all" }, FLOOR, [[FLOOR, "Orders"]]],
    ["Second owner", { "office.access": "all", "orders.view": "all", "orders.edit": "all", "users.manage": "all", "roles.manage": "all" }, ORDERS, [[ORDERS, "Orders"], [ACCESS, "Access"]]],
  ])("%s lands on the first page its permissions allow", async (name, permissions, landing, menu) => {
    const user = await person(name, permissions)
    expect(landingFor(user)).toBe(landing)
    expect(canOpen(user, landing)).toBe(true)
    expect(menuFor(user).map((entry) => [entry.path, entry.label])).toEqual(menu)
  })

  it.each([
    ["Nobody", {}],
    ["Stock counter", { "stock.view": "all" }],
    ["Quality signer", { "production.access": "all", "orders.view": "all", "qc.sign": "all" }],
  ])("%s has no page to land on, so gets the no-access page", async (name, permissions) => {
    const user = await person(name, permissions)
    expect(landingFor(user)).toBe("/no-access")
    expect(menuFor(user)).toEqual([])
    for (const screen of [...SCREENS, ...REMOVED]) expect(canOpen(user, screen), screen).toBe(false)
    expect(canOpen(user, "/no-access")).toBe(true)
  })

  it("keeps every landing page when roles are renamed", async () => {
    const admin = await owner()
    for (const [role, expected] of Object.entries(EXPECTED)) {
      await admin.patch(`/api/access/roles/${role}`).send({ name: `Team ${role.length}-${role}` }).expect(200)
      expect(landingFor(await me(await signIn(emails[role]!))), role).toBe(expected.landing)
    }
  })

  it("moves the landing page when a permission is taken away", async () => {
    const admin = await owner()
    await admin.patch("/api/access/roles/accountant").send({ permissions: { "payments.view": false } }).expect(200)
    const user = await me(await signIn(emails.accountant!))
    expect(canOpen(user, PAYMENTS)).toBe(false)
    expect(menuFor(user).map((entry) => entry.path)).not.toContain(PAYMENTS)
    expect(landingFor(user)).toBe(ORDERS)
  })

  it("sends the admin to the next page when the admin can no longer open Access", async () => {
    await restoreBoth()
    const admin = await owner()
    await admin.patch("/api/access/roles/admin").send({ permissions: { "users.manage": false, "roles.manage": false, "whatsapp.manage": false } }).expect(200)
    const user = await me(await signIn(emails.admin!))
    expect(canOpen(user, ACCESS)).toBe(false)
    expect(landingFor(user)).toBe(ORDERS)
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
