// Permission rules shared by the browser and the API. Keep this file free of DOM, Vite, and Node imports.
// A company's roles and their permissions are stored in the database. This file defines which
// permissions exist, what they mean, and the roles a new company starts with.
import type { Db, Order, OrderStage, User } from "../types.ts"

/** "own" limits a permission to the person's own records: their sales, their company, or their tasks. */
export type Scope = "all" | "own"
export type RoleKind = "staff" | "customer"

interface Info {
  group: string
  label: string
  /** Can be limited to the person's own records. */
  own?: boolean
  /** The only permissions a customer role may hold, with the scope it is given. */
  customer?: Scope
  /** Meaningless for staff. */
  customerOnly?: boolean
  /** Also given once to the staff roles a company made itself, when the permission first appears. */
  everyStaff?: boolean
}

const info = <K extends string>(entries: Record<K, Info>) => entries

export const PERMISSIONS = info({
  "office.access": { group: "Screens and administration", label: "Open the office screens" },
  "production.access": { group: "Screens and administration", label: "Open the production screens" },
  "production.orders": { group: "Screens and administration", label: "See the production order list" },
  "production.materials": { group: "Screens and administration", label: "See the materials open orders need" },
  "dashboard.view": { group: "Screens and administration", label: "Open the dashboard" },
  "materials.request": { group: "Back office", label: "Ask the store for materials" },
  "users.manage": { group: "Screens and administration", label: "Manage users" },
  "attendance.mark": { group: "Attendance", label: "Check in and out on their own phone", everyStaff: true },
  "attendance.view": { group: "Attendance", label: "See attendance", own: true },
  "attendance.manage": { group: "Attendance", label: "Correct attendance and allow phones" },
  "attendance.settings": { group: "Attendance", label: "Set offices, hours and days off" },
  "attendance.export": { group: "Attendance", label: "Export attendance to Excel" },
  "roles.manage": { group: "Screens and administration", label: "Manage roles and permissions" },
  "settings.manage": { group: "Screens and administration", label: "Manage company settings" },
  "system.reset": { group: "Screens and administration", label: "Restore sample data" },
  "whatsapp.manage": { group: "Screens and administration", label: "Link WhatsApp and manage notifications" },

  "orders.view": { group: "Orders and customers", label: "See orders", own: true, customer: "own" },
  "orders.create": { group: "Orders and customers", label: "Open orders", own: true },
  "orders.edit": { group: "Orders and customers", label: "Edit order details", own: true },
  "orders.override": { group: "Orders and customers", label: "Set any stage directly" },
  "orders.cancel": { group: "Orders and customers", label: "Cancel orders" },
  "orders.salesperson": { group: "Orders and customers", label: "Listed as a salesperson" },
  "customers.view": { group: "Orders and customers", label: "See customers", own: true },
  "customers.create": { group: "Orders and customers", label: "Add customers", own: true },
  "customers.edit": { group: "Orders and customers", label: "Edit and switch off customers", own: true },
  "quotations.view": { group: "Orders and customers", label: "See quotations", own: true },
  "quotations.manage": { group: "Orders and customers", label: "Write quotations", own: true },
  "quotations.convert": { group: "Orders and customers", label: "Turn quotations into orders", own: true },

  "orders.advance.confirmed": { group: "Moving orders on", label: "From stage 1", own: true },
  "orders.advance.design": { group: "Moving orders on", label: "From stage 2" },
  "orders.advance.artwork_approved": { group: "Moving orders on", label: "From stage 3" },
  "orders.advance.materials": { group: "Moving orders on", label: "From stage 4" },
  "orders.advance.production": { group: "Moving orders on", label: "From stage 5" },
  "orders.advance.qc": { group: "Moving orders on", label: "From stage 6" },
  "orders.advance.packing": { group: "Moving orders on", label: "From stage 7" },
  "orders.advance.ready": { group: "Moving orders on", label: "From stage 8" },
  "orders.advance.out_for_delivery": { group: "Moving orders on", label: "From stage 9" },

  "prices.view": { group: "Money", label: "See selling prices, totals, and receipts", customer: "all" },
  "cost.view": { group: "Money", label: "See cost and profit" },
  "payments.view": { group: "Money", label: "Open the payments page" },
  "payments.record": { group: "Money", label: "Record payments", own: true },
  "payments.void": { group: "Money", label: "Void payments" },

  "artwork.edit": { group: "Production and delivery", label: "Update artwork", own: true },
  "artwork.lock": { group: "Production and delivery", label: "Lock approved artwork" },
  "artwork.approve": { group: "Production and delivery", label: "Approve their own artwork", own: true, customer: "own", customerOnly: true },
  "items.stage.design": { group: "Production and delivery", label: "Move product lines in design" },
  "items.stage.production": { group: "Production and delivery", label: "Move product lines past design" },
  "qc.sign": { group: "Production and delivery", label: "Sign the quality check" },
  "delivery.manage": { group: "Production and delivery", label: "Arrange and confirm delivery" },

  "stock.view": { group: "Back office", label: "See stock" },
  "stock.edit": { group: "Back office", label: "Change stock" },
  "purchases.manage": { group: "Back office", label: "Manage purchases" },
  "expenses.record": { group: "Back office", label: "Record expenses" },
  "reports.view": { group: "Back office", label: "See reports" },
  "tasks.create": { group: "Back office", label: "Assign tasks" },
  "tasks.update": { group: "Back office", label: "Update tasks", own: true },

  // Exports hold only what the person can already see on that screen, in the same scope.
  "orders.export": { group: "Excel import and export", label: "Export orders to Excel" },
  "payments.export": { group: "Excel import and export", label: "Export payments to Excel" },
  "customers.export": { group: "Excel import and export", label: "Export customers to Excel" },
  "stock.export": { group: "Excel import and export", label: "Export stock to Excel" },
  // Importing also needs the screen's own permissions to add and change, row by row.
  "customers.import": { group: "Excel import and export", label: "Import customers from Excel" },
  "stock.import": { group: "Excel import and export", label: "Import stock items from Excel" },
})

export type PermissionKey = keyof typeof PERMISSIONS
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[]
export type Grants = Partial<Record<PermissionKey, Scope>>

/** A permission in plain words. Moving an order on is named after the company's own wording for the stage. */
export function permissionLabel(key: PermissionKey, stages: Partial<Record<string, { label: string }>>) {
  const stage = key.startsWith("orders.advance.") ? stages[key.slice("orders.advance.".length)] : undefined
  return stage ? `From “${stage.label}”` : PERMISSIONS[key].label
}

/**
 * The permissions a role really has. A customer role is held to the customer permissions whatever
 * is stored for it, so no mistake in the data can show a customer the company's own records.
 */
export function effectiveGrants(kind: RoleKind, stored: { permission: string; scope: Scope }[]): Grants {
  const grants: Grants = {}
  for (const { permission, scope } of stored) {
    if (!Object.hasOwn(PERMISSIONS, permission)) continue
    const key = permission as PermissionKey
    const rule: Info = PERMISSIONS[key]
    if (kind === "customer") {
      if (rule.customer) grants[key] = rule.customer
    } else if (!rule.customerOnly) {
      grants[key] = rule.own ? scope : "all"
    }
  }
  return grants
}

// ---- the roles a new company starts with ----

const OWNERS = ["ceo", "admin"]
const SALES = [...OWNERS, "sales_manager"]
const DESK = [...OWNERS, "production_manager"]
const STAFF = [...SALES, "sales_executive", "accountant", "production_manager", "designer", "production_staff", "delivery", "store_manager"]

/** Which template roles hold each permission, for all records or only their own. */
const TEMPLATE: Record<PermissionKey, { all: string[]; own?: string[] }> = {
  "office.access": { all: [...SALES, "sales_executive", "accountant", "store_manager"] },
  "production.access": { all: [...DESK, "designer", "production_staff", "delivery"] },
  "production.orders": { all: [...DESK, "designer", "production_staff"] },
  "production.materials": { all: [...DESK, "store_manager"] },
  "dashboard.view": { all: OWNERS },
  "materials.request": { all: DESK },
  "users.manage": { all: OWNERS },
  "attendance.mark": { all: STAFF },
  "attendance.view": { all: OWNERS },
  "attendance.manage": { all: OWNERS },
  "attendance.settings": { all: OWNERS },
  "attendance.export": { all: OWNERS },
  "roles.manage": { all: OWNERS },
  "settings.manage": { all: OWNERS },
  "system.reset": { all: OWNERS },
  "whatsapp.manage": { all: OWNERS },

  "orders.view": { all: [...SALES, "accountant", "production_manager", "designer", "production_staff", "delivery", "store_manager"], own: ["sales_executive", "customer"] },
  "orders.create": { all: SALES, own: ["sales_executive"] },
  "orders.edit": { all: SALES, own: ["sales_executive"] },
  "orders.override": { all: OWNERS },
  "orders.cancel": { all: SALES },
  "orders.salesperson": { all: ["sales_manager", "sales_executive"] },
  "customers.view": { all: SALES, own: ["sales_executive"] },
  "customers.create": { all: SALES, own: ["sales_executive"] },
  "customers.edit": { all: SALES, own: ["sales_executive"] },
  "quotations.view": { all: SALES, own: ["sales_executive"] },
  "quotations.manage": { all: SALES, own: ["sales_executive"] },
  "quotations.convert": { all: SALES, own: ["sales_executive"] },

  "orders.advance.confirmed": { all: [...SALES, "production_manager"], own: ["sales_executive"] },
  "orders.advance.design": { all: [...DESK, "designer", "production_staff"] },
  "orders.advance.artwork_approved": { all: [...DESK, "designer"] },
  "orders.advance.materials": { all: [...DESK, "production_staff"] },
  "orders.advance.production": { all: [...DESK, "production_staff"] },
  "orders.advance.qc": { all: DESK },
  "orders.advance.packing": { all: [...DESK, "production_staff"] },
  "orders.advance.ready": { all: [...DESK, "delivery"] },
  "orders.advance.out_for_delivery": { all: [...DESK, "delivery"] },

  "prices.view": { all: [...SALES, "sales_executive", "accountant", "store_manager", "production_manager", "customer"] },
  "cost.view": { all: [...SALES, "sales_executive", "accountant", "store_manager", "production_manager"] },
  "payments.view": { all: [...SALES, "accountant"] },
  "payments.record": { all: [...SALES, "accountant"], own: ["sales_executive"] },
  "payments.void": { all: [...OWNERS, "accountant"] },

  "artwork.edit": { all: [...SALES, "production_manager", "designer"], own: ["sales_executive"] },
  "artwork.lock": { all: [...DESK, "designer"] },
  "artwork.approve": { all: [], own: ["customer"] },
  "items.stage.design": { all: [...DESK, "designer", "production_staff"] },
  "items.stage.production": { all: [...DESK, "production_staff"] },
  "qc.sign": { all: DESK },
  "delivery.manage": { all: [...DESK, "delivery"] },

  "stock.view": { all: [...OWNERS, "accountant", "store_manager"] },
  "stock.edit": { all: [...OWNERS, "store_manager"] },
  "purchases.manage": { all: [...OWNERS, "store_manager"] },
  "expenses.record": { all: [...OWNERS, "accountant"] },
  "reports.view": { all: [...SALES, "accountant"] },
  "tasks.create": { all: STAFF },
  "tasks.update": { all: [...DESK, "store_manager"], own: ["sales_manager", "sales_executive", "accountant", "designer", "production_staff", "delivery"] },
  "orders.export": { all: [...SALES, "accountant"] },
  "payments.export": { all: [...SALES, "accountant"] },
  "customers.export": { all: SALES },
  "stock.export": { all: [...OWNERS, "accountant", "store_manager"] },
  "customers.import": { all: SALES },
  "stock.import": { all: [...OWNERS, "store_manager"] },
}

/** The eleven roles. The ids are what the sample accounts use. */
export const ROLE_TEMPLATE: { id: string; name: string; kind: RoleKind }[] = [
  { id: "ceo", name: "CEO / Owner", kind: "staff" },
  { id: "admin", name: "Admin", kind: "staff" },
  { id: "sales_manager", name: "Sales Manager", kind: "staff" },
  { id: "sales_executive", name: "Sales Executive", kind: "staff" },
  { id: "accountant", name: "Accountant", kind: "staff" },
  { id: "production_manager", name: "Production Manager", kind: "staff" },
  { id: "designer", name: "Designer", kind: "staff" },
  { id: "production_staff", name: "Production Staff", kind: "staff" },
  { id: "delivery", name: "Delivery Staff", kind: "staff" },
  { id: "store_manager", name: "Store Manager", kind: "staff" },
  { id: "customer", name: "Customer", kind: "customer" },
]

export function templateGrants(role: string): Grants {
  const grants: Grants = {}
  for (const key of PERMISSION_KEYS) {
    if (TEMPLATE[key].all.includes(role)) grants[key] = "all"
    else if (TEMPLATE[key].own?.includes(role)) grants[key] = "own"
  }
  return grants
}

/** A sample or new account, with the access its template role gives. */
export function templateUser(user: Pick<User, "id" | "name" | "email" | "role" | "title" | "customerId">): User {
  const role = ROLE_TEMPLATE.find((entry) => entry.id === user.role)
  if (!role) throw new Error(`No template role ${user.role}.`)
  return { ...user, kind: role.kind, roleName: role.name, grants: templateGrants(role.id), active: true }
}

// These five answer for the template, which is what a new company starts with and what the
// sample company has. The app itself asks can(user, key), which follows the company's own roles.
const inTemplate = (key: PermissionKey) => (role: string) => templateGrants(role)[key] !== undefined
export const canSeeMoney = inTemplate("prices.view")
export const canSeePrices = inTemplate("cost.view")
export const canOpenPayments = inTemplate("payments.view")
export const canRecordPayment = inTemplate("payments.record")
export const canVoidPayment = inTemplate("payments.void")

// ---- questions about one signed-in person ----

type Access = Pick<User, "grants">

export function can(user: Access, key: PermissionKey) {
  return user.grants[key] !== undefined
}

export function isOwnOnly(user: Access, key: PermissionKey) {
  return user.grants[key] === "own"
}

/** Whether a staff permission reaches a record belonging to this person. */
export function covers(user: Pick<User, "id" | "grants">, key: PermissionKey, ownerId: string) {
  return user.grants[key] === "all" || (user.grants[key] === "own" && ownerId === user.id)
}

export function canAdvance(user: Access, stage: OrderStage) {
  return stage !== "delivered" && can(user, `orders.advance.${stage}`)
}

/** A customer is always held to their own company. Staff follow the permission's scope. */
function inScope(user: User, key: PermissionKey, salespersonId: string, customerId: string) {
  if (!can(user, key)) return false
  if (user.kind === "customer") return Boolean(user.customerId) && customerId === user.customerId
  return covers(user, key, salespersonId)
}

export function scopeOrders(db: Db, user: User): Order[] {
  return db.orders.filter((order) => inScope(user, "orders.view", order.salespersonId, order.customerId))
}

export function scopeCustomers(db: Db, user: User) {
  return db.customers.filter((customer) => inScope(user, "customers.view", customer.salespersonId, customer.id))
}

export function scopeQuotes(db: Db, user: User) {
  return db.quotations.filter((quote) => inScope(user, "quotations.view", quote.salespersonId, quote.customerId))
}

/** Payments follow the orders a person can see. */
export function scopePayments(db: Db, user: User) {
  if (user.kind === "staff" && user.grants["orders.view"] === "all") return db.payments
  const ids = new Set(scopeOrders(db, user).map((order) => order.id))
  return db.payments.filter((payment) => ids.has(payment.orderId))
}
