// The sample company's stored permissions must give each of the eleven roles exactly what the
// hardcoded rules gave it. The old rules are kept as a fixture, copied from the last single-company commit.
import fs from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { loadUsers } from "../server/data/roles.ts"
import { tenantData } from "../server/data/tenant.ts"
import { canOpen } from "../src/shared/navigation.ts"
import { PERMISSION_KEYS, scopeOrders, scopePayments, type PermissionKey } from "../src/shared/permissions.ts"
import { DEMO_USERS } from "../src/data/demo.ts"
import { seedDb } from "../src/data/seed.ts"
import type { OrderStage, User } from "../src/types.ts"
import * as old from "./fixtures/single-company-permissions.ts"
import { seed } from "./server.ts"

type Role = string
const is = (...roles: Role[]) => (role: Role) => roles.includes(role)
const owners = is("ceo", "admin")
const staff = (role: Role) => role !== "customer"
const advance = (stage: OrderStage) => (role: Role) => old.canAdvance(role, stage)

/** Who held each permission before, including the checks that were written inline. */
const BEFORE: Record<PermissionKey, (role: Role) => boolean> = {
  "office.access": old.canOffice,
  "production.access": old.canProduction,
  "production.orders": (role) => old.canProduction(role) && role !== "delivery",
  "users.manage": owners,
  "roles.manage": owners,
  "settings.manage": owners,
  "system.reset": old.canManage,
  // New with WhatsApp stage notices. The owners hold it, like the other administration permissions.
  "whatsapp.manage": owners,
  "orders.view": () => true,
  "orders.create": old.canSell,
  "orders.edit": old.canSell,
  "orders.override": old.canManage,
  "orders.cancel": is("ceo", "admin", "sales_manager"),
  "orders.salesperson": is("sales_manager", "sales_executive"),
  "customers.view": old.canSell,
  "customers.create": old.canSell,
  "customers.edit": old.canSell,
  "quotations.view": old.canSell,
  "quotations.manage": old.canSell,
  "quotations.convert": old.canSell,
  "orders.advance.confirmed": advance("confirmed"),
  "orders.advance.design": advance("design"),
  "orders.advance.artwork_approved": advance("artwork_approved"),
  "orders.advance.materials": advance("materials"),
  "orders.advance.production": advance("production"),
  "orders.advance.qc": advance("qc"),
  "orders.advance.packing": advance("packing"),
  "orders.advance.ready": advance("ready"),
  "orders.advance.out_for_delivery": advance("out_for_delivery"),
  "prices.view": old.canSeeMoney,
  "cost.view": old.canSeePrices,
  "payments.view": old.canOpenPayments,
  "payments.record": old.canRecordPayment,
  "payments.void": old.canVoidPayment,
  // Customers could only approve, which is its own permission now.
  "artwork.edit": (role) => old.canSetArtwork(role) && staff(role),
  "artwork.lock": (role) => old.canSetArtwork(role) && !["customer", "sales_manager", "sales_executive"].includes(role),
  "artwork.approve": is("customer"),
  "items.stage.design": old.canSetItemStage,
  "items.stage.production": (role) => old.canSetItemStage(role) && role !== "designer",
  "qc.sign": old.canQc,
  "delivery.manage": old.canDeliver,
  "stock.view": old.canStock,
  "stock.edit": old.canBuy,
  "purchases.manage": old.canBuy,
  "expenses.record": old.canExpense,
  "reports.view": old.canReport,
  "tasks.create": staff,
  "tasks.update": staff,
  // New with Excel import and export. Managers of each screen hold them; sales executives do not.
  "orders.export": is("ceo", "admin", "sales_manager", "accountant"),
  "payments.export": is("ceo", "admin", "sales_manager", "accountant"),
  "customers.export": is("ceo", "admin", "sales_manager"),
  "stock.export": is("ceo", "admin", "accountant", "store_manager"),
  "customers.import": is("ceo", "admin", "sales_manager"),
  "stock.import": is("ceo", "admin", "store_manager"),
  "production.materials": is("ceo", "admin", "production_manager", "store_manager"),
  "dashboard.view": is("ceo", "admin"),
  "materials.request": is("ceo", "admin", "production_manager"),
  // Attendance: every member of staff checks in, and the owner and admin look after it.
  "attendance.mark": (role) => role !== "customer",
  "attendance.view": is("ceo", "admin"),
  "attendance.manage": is("ceo", "admin"),
  "attendance.settings": is("ceo", "admin"),
  "attendance.export": is("ceo", "admin"),
}

/** Where access was limited to the person's own records. */
function ownBefore(key: PermissionKey, role: Role) {
  if (key === "tasks.update") return !["ceo", "admin", "production_manager", "store_manager"].includes(role)
  if (role === "customer") return key === "orders.view" || key === "artwork.approve"
  if (role !== "sales_executive") return false
  return ["orders.view", "orders.create", "orders.edit", "customers.view", "customers.create", "customers.edit", "quotations.view", "quotations.manage", "quotations.convert", "orders.advance.confirmed", "payments.record", "artwork.edit"].includes(key)
}

let users: User[]
beforeAll(async () => {
  await seed()
  users = await loadUsers(tenantData("giftcity"))
})

describe("access in the sample company is unchanged", () => {
  const roles = [...new Set(DEMO_USERS.map((user) => user.role))]

  it("covers every role and every permission", () => {
    expect(roles).toHaveLength(11)
    expect(Object.keys(BEFORE).sort()).toEqual([...PERMISSION_KEYS].sort())
  })

  it.each(roles)("%s holds exactly the permissions it had", (role) => {
    const stored = users.find((user) => user.role === role)!.grants
    const expected = Object.fromEntries(PERMISSION_KEYS.filter((key) => BEFORE[key](role)).map((key) => [key, ownBefore(key, role) ? "own" : "all"]))
    expect(stored).toEqual(expected)
  })

  // The screen people used to start on stays open to them.
  it.each(DEMO_USERS)("$email sees the same orders and payments and can still open their earlier start screen", ({ id }) => {
    const user = users.find((entry) => entry.id === id)!
    const books = seedDb()
    expect(scopeOrders(books, user).map((order) => order.id)).toEqual(old.scopeOrders(books, user).map((order) => order.id))
    expect(scopePayments(books, user).map((payment) => payment.id)).toEqual(old.scopePayments(books, user).map((payment) => payment.id))
    expect(canOpen(user, old.homeFor(user))).toBe(true)
  })
})

describe("roles are data", () => {
  it("is not decided by a role's name anywhere in the app", () => {
    const offenders: string[] = []
    for (const folder of ["server", "src"]) {
      const root = path.join(import.meta.dirname, "..", folder)
      for (const file of fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name))) {
        // A comparison with a quoted role name.
        if (/\brole\s*(===|!==)\s*["'`]/.test(fs.readFileSync(path.join(root, file), "utf8"))) offenders.push(`${folder}/${file}`)
      }
    }
    expect(offenders).toEqual([])
  })
})
