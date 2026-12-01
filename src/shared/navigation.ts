// Where each person lands, what their menu holds, and which pages they may open. All of it follows
// their permissions, so a company can rename roles or create new ones. Role names are never used.
import type { User } from "../types.ts"
import { can } from "./permissions.ts"

type Person = Pick<User, "kind" | "grants">

export type HomeKind =
  | "my-orders" | "pipeline" | "my-work" | "payments" | "overview"
  | "production" | "artwork" | "work-items" | "deliveries" | "stock" | "summary"

export const HOME_TITLES: Record<HomeKind, string> = {
  "my-orders": "My orders",
  pipeline: "Team pipeline",
  "my-work": "My work",
  payments: "Payments and dues",
  overview: "Business overview",
  production: "Production board",
  artwork: "Artwork queue",
  "work-items": "My work items",
  deliveries: "Today’s deliveries",
  stock: "Stock and shortages",
  summary: "Home",
}

const floor = (user: Person) => can(user, "production.access") && can(user, "orders.view")

/**
 * The desks, most specific first. The first that matches is the person's home. Many roles may see
 * reports, so a salesperson's or a money desk's own home is chosen before the business overview.
 */
const DESKS: [HomeKind, (user: Person) => boolean][] = [
  ["pipeline", (user) => can(user, "orders.salesperson") && user.grants["orders.view"] === "all"],
  ["my-work", (user) => can(user, "orders.salesperson") && user.grants["orders.view"] === "own"],
  // Takes money but does not change orders.
  ["payments", (user) => can(user, "payments.view") && can(user, "payments.record") && !can(user, "orders.edit")],
  ["overview", (user) => can(user, "reports.view")],
  ["production", (user) => floor(user) && can(user, "qc.sign")],
  ["artwork", (user) => floor(user) && can(user, "artwork.edit") && !can(user, "items.stage.production")],
  ["work-items", (user) => floor(user) && can(user, "items.stage.production")],
  ["deliveries", (user) => floor(user) && can(user, "delivery.manage")],
  ["stock", (user) => can(user, "stock.view") && (can(user, "stock.edit") || can(user, "purchases.manage"))],
]

interface Screen {
  path: string
  label: string
  allowed: (user: Person) => boolean
}

const office = (user: Person) => can(user, "office.access")
const production = (user: Person) => can(user, "production.access")
const customer = (user: Person) => user.kind === "customer" && can(user, "orders.view")

/** The pages that can appear in a menu, after Home. */
const SCREENS: Screen[] = [
  { path: "/overview", label: "Business overview", allowed: (user) => can(user, "reports.view") },
  { path: "/office/orders", label: "Orders", allowed: (user) => office(user) && can(user, "orders.view") },
  { path: "/office/payments", label: "Payments", allowed: (user) => office(user) && can(user, "payments.view") },
  { path: "/office/stock", label: "Stock", allowed: (user) => office(user) && (can(user, "stock.view") || can(user, "settings.manage")) },
  { path: "/production/orders", label: "Production orders", allowed: (user) => production(user) && can(user, "production.orders") && can(user, "orders.view") },
  { path: "/production/deliveries", label: "Deliveries", allowed: (user) => production(user) && can(user, "delivery.manage") },
  { path: "/office/access", label: "Access", allowed: (user) => office(user) && (can(user, "users.manage") || can(user, "roles.manage")) },
  { path: "/portal", label: "All orders", allowed: customer },
]

/** Pages for one order, reached from a list. */
const DETAILS: [RegExp, (user: Person) => boolean][] = [
  [/^\/office\/orders\/[^/]+$/, (user) => office(user) && can(user, "orders.view")],
  [/^\/production\/orders\/[^/]+$/, (user) => floor(user)],
  [/^\/portal\/orders\/[^/]+$/, customer],
]

/** The person's home, or null when their role has been given nothing to see. */
export function homeKind(user: Person): HomeKind | null {
  if (user.kind === "customer") return customer(user) ? "my-orders" : null
  const desk = DESKS.find(([, matches]) => matches(user))
  if (desk) return desk[0]
  const something = (["orders.view", "customers.view", "quotations.manage", "stock.view"] as const).some((key) => can(user, key))
  return something || SCREENS.some((screen) => screen.allowed(user)) ? "summary" : null
}

export function homeFor(user: Person) {
  return homeKind(user) ? "/home" : "/no-access"
}

/** Short links that forward to one of these screens, and open when any of them does. */
const FORWARDS: Record<string, string[]> = {
  "/office": ["/office/orders"],
  "/production": ["/production/orders", "/production/deliveries"],
}

export function canOpen(user: Person, path: string): boolean {
  const page = path.split(/[?#]/)[0]!.replace(/(?<=.)\/+$/, "")
  if (page === "/no-access") return true
  if (page === "/home") return homeKind(user) !== null
  if (Object.hasOwn(FORWARDS, page)) return FORWARDS[page]!.some((target) => canOpen(user, target))
  const screen = SCREENS.find((entry) => entry.path === page)
  if (screen) return screen.allowed(user)
  return DETAILS.some(([pattern, allowed]) => pattern.test(page) && allowed(user))
}

export function menuFor(user: Person): { path: string; label: string }[] {
  const home = homeKind(user)
  if (!home) return []
  const screens = SCREENS.filter((screen) => screen.allowed(user) && !(screen.path === "/overview" && home === "overview"))
  // Someone with one order list does not need to be told which one it is.
  const oneList = !screens.some((screen) => screen.path === "/office/orders")
  return [
    { path: "/home", label: home === "summary" ? "Home" : HOME_TITLES[home] },
    ...screens.map(({ path, label }) => ({ path, label: oneList && path === "/production/orders" ? "Orders" : label })),
  ]
}

/** Where this person opens one order, or null if they cannot. */
export function orderPath(user: Person, id: string) {
  return ["/office/orders", "/production/orders", "/portal/orders"].map((base) => `${base}/${id}`).find((path) => canOpen(user, path)) ?? null
}

/** The order list this person works from, or null. */
export function orderListPath(user: Person) {
  return ["/office/orders", "/production/orders", "/portal"].find((path) => canOpen(user, path)) ?? null
}
