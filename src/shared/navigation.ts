// Where each person lands after signing in, what their menu holds, and which pages they may open.
// All of it follows their permissions, so a company can rename roles or create new ones.
import type { User } from "../types.ts"
import { can } from "./permissions.ts"

type Person = Pick<User, "kind" | "grants" | "role">

interface Screen {
  path: string
  label: string
  allowed: (user: Person) => boolean
}

const office = (user: Person) => can(user, "office.access")
const production = (user: Person) => can(user, "production.access")
const customer = (user: Person) => user.kind === "customer" && can(user, "orders.view")

const ORDERS = "/office/orders"
const CUSTOMERS = "/office/customers"
const QUOTATIONS = "/office/quotations"
const PAYMENTS = "/office/payments"
const STOCK = "/office/stock"
const ACCESS = "/office/access"
const DASHBOARD = "/dashboard"
const MATERIALS = "/production/materials"
const ATTENDANCE = "/office/attendance"
/** The phone page for checking in and out. It has no menu around it. */
export const CHECK_IN = "/attendance"
export const PROFILE = "/profile"

/** The pages that can appear in a menu, in the order they are listed. */
const SCREENS: Screen[] = [
  // First in the menu, but nobody lands on it unless it is all their role gives them: see landingFor.
  { path: DASHBOARD, label: "Dashboard", allowed: (user) => can(user, "dashboard.view") },
  { path: ORDERS, label: "Orders", allowed: (user) => office(user) && can(user, "orders.view") },
  { path: CUSTOMERS, label: "Customers", allowed: (user) => office(user) && can(user, "customers.view") },
  { path: QUOTATIONS, label: "Quotations", allowed: (user) => office(user) && can(user, "quotations.view") && can(user, "prices.view") },
  { path: PAYMENTS, label: "Payments", allowed: (user) => office(user) && can(user, "payments.view") },
  { path: STOCK, label: "Stock", allowed: (user) => office(user) && (can(user, "stock.view") || can(user, "settings.manage")) },
  { path: "/production/orders", label: "Production orders", allowed: (user) => production(user) && can(user, "production.orders") && can(user, "orders.view") },
  // The store manager has no production screens, so this one asks for its own permission and not production.access.
  { path: MATERIALS, label: "Required materials", allowed: (user) => can(user, "production.materials") && can(user, "orders.view") },
  { path: "/production/deliveries", label: "Deliveries", allowed: (user) => production(user) && can(user, "delivery.manage") },
  { path: ATTENDANCE, label: "Attendance", allowed: (user) => can(user, "attendance.view") || can(user, "attendance.settings") },
  { path: ACCESS, label: "Access", allowed: (user) => office(user) && (can(user, "users.manage") || can(user, "roles.manage") || can(user, "whatsapp.manage")) },
  { path: "/portal", label: "All orders", allowed: customer },
]

/** Pages for one order, reached from a list. */
const DETAILS: [RegExp, (user: Person) => boolean][] = [
  [/^\/office\/orders\/[^/]+$/, (user) => office(user) && can(user, "orders.view")],
  [/^\/office\/customers\/[^/]+$/, (user) => office(user) && can(user, "customers.view")],
  [/^\/office\/quotations\/[^/]+$/, (user) => office(user) && can(user, "quotations.view") && can(user, "prices.view")],
  [/^\/production\/orders\/[^/]+$/, (user) => production(user) && can(user, "orders.view")],
  [/^\/portal\/orders\/[^/]+$/, customer],
]

/**
 * What a person's permissions say they mainly do, most specific first. The first whose page they
 * may open is where they land. Anyone matching none lands on the first page of their menu.
 */
const DESKS: [string, (user: Person) => boolean][] = [
  // Takes money but does not change orders.
  [PAYMENTS, (user) => can(user, "payments.view") && can(user, "payments.record") && !can(user, "orders.edit")],
  [ORDERS, (user) => can(user, "orders.edit")],
  // Looks after stock without changing orders.
  [STOCK, (user) => can(user, "stock.view") && (can(user, "stock.edit") || can(user, "purchases.manage"))],
]

/**
 * The template's Admin and CEO hold the same permissions, so permissions cannot tell where each
 * should land. Admin starts on Access. This follows the role's id, not its name, so renaming the
 * role changes nothing. A role someone creates never matches, and lands by its permissions.
 */
const PREFERRED: Record<string, string> = { admin: ACCESS }

export function menuFor(user: Person): { path: string; label: string }[] {
  const screens = SCREENS.filter((screen) => screen.allowed(user))
  // Someone with one order list does not need to be told which one it is.
  const oneList = !screens.some((screen) => screen.path === ORDERS)
  return screens.map(({ path, label }) => ({ path, label: oneList && path === "/production/orders" ? "Orders" : label }))
}

/** The first page this person lands on, or the no-access page when their role has been given none. */
export function landingFor(user: Person) {
  const preferred = PREFERRED[user.role]
  if (preferred && canOpen(user, preferred)) return preferred
  const desk = DESKS.find(([path, matches]) => matches(user) && canOpen(user, path))
  // Someone whose role only lets them check in goes straight to that.
  return desk?.[0] ?? menuFor(user)[0]?.path ?? (canOpen(user, CHECK_IN) ? CHECK_IN : "/no-access")
}

/** Short links that forward to one of these screens, and open when any of them does. */
const FORWARDS: Record<string, string[]> = {
  "/office": [ORDERS],
  "/production": ["/production/orders", "/production/deliveries"],
}

export function canOpen(user: Person, path: string): boolean {
  const page = path.split(/[?#]/)[0]!.replace(/(?<=.)\/+$/, "")
  // Open to everyone signed in, and only ever about themselves. Reached from the name in the top bar, not the menu.
  if (page === "/no-access" || page === PROFILE) return true
  if (page === CHECK_IN) return user.kind === "staff" && can(user, "attendance.mark")
  if (Object.hasOwn(FORWARDS, page)) return FORWARDS[page]!.some((target) => canOpen(user, target))
  const screen = SCREENS.find((entry) => entry.path === page)
  if (screen) return screen.allowed(user)
  return DETAILS.some(([pattern, allowed]) => pattern.test(page) && allowed(user))
}

/** Where this person opens one order, or null if they cannot. */
export function orderPath(user: Person, id: string) {
  return ["/office/orders", "/production/orders", "/portal/orders"].map((base) => `${base}/${id}`).find((path) => canOpen(user, path)) ?? null
}

/** The order list this person works from, or null. */
export function orderListPath(user: Person) {
  return ["/office/orders", "/production/orders", "/portal"].find((path) => canOpen(user, path)) ?? null
}

/** A view of the Access page. The address keeps it as ?tab=, as it always has. */
export type AccessView = "users" | "roles" | "activity" | "whatsapp"

export interface AccessSection {
  id: "people" | "activity" | "whatsapp"
  label: string
  /** The views inside, in order. People holds Users and Roles; the others hold one view each. */
  views: AccessView[]
}

/**
 * The sections of the Access page this person may open, each with only the views they may open. The
 * server makes the same checks on every route behind them.
 */
export function accessSections(user: Person): AccessSection[] {
  const people: AccessView[] = [...(can(user, "users.manage") ? ["users" as const] : []), ...(can(user, "roles.manage") ? ["roles" as const] : [])]
  return [
    ...(people.length ? [{ id: "people" as const, label: "People", views: people }] : []),
    ...(people.length ? [{ id: "activity" as const, label: "Activity log", views: ["activity" as const] }] : []),
    ...(can(user, "whatsapp.manage") ? [{ id: "whatsapp" as const, label: "WhatsApp", views: ["whatsapp" as const] }] : []),
  ]
}

/** The view to show for ?tab=: the one asked for when this person may open it, otherwise their first. */
export function accessView(user: Person, tab: string | null): AccessView | undefined {
  const views = accessSections(user).flatMap((section) => section.views)
  return views.find((view) => view === tab) ?? views[0]
}
