// Role rules shared by the browser and the API. Keep this file free of DOM, Vite, and Node imports.
import type { Db, Order, OrderStage, Role, User } from "../../src/types.ts"

export function canManage(role: Role) {
  return role === "ceo" || role === "admin"
}

export function canOffice(role: Role) {
  return ["ceo", "admin", "sales_manager", "sales_executive", "accountant", "store_manager"].includes(role)
}

export function canStock(role: Role) {
  return role === "ceo" || role === "admin" || role === "store_manager" || role === "accountant"
}

export function canBuy(role: Role) {
  return role === "ceo" || role === "admin" || role === "store_manager"
}

export function canExpense(role: Role) {
  return role === "ceo" || role === "admin" || role === "accountant"
}

export function canProduction(role: Role) {
  return ["ceo", "admin", "production_manager", "designer", "production_staff", "delivery"].includes(role)
}

export function canSell(role: Role) {
  return role === "ceo" || role === "admin" || role === "sales_manager" || role === "sales_executive"
}

export function canRecordPayment(role: Role) {
  return canSell(role) || role === "accountant"
}

/** The company-wide payments page. Others see payments only on the orders they can open. */
export function canOpenPayments(role: Role) {
  return role === "ceo" || role === "admin" || role === "sales_manager" || role === "accountant"
}

/** Voiding takes money off the books, so selling roles may record a payment but not void it. */
export function canVoidPayment(role: Role) {
  return role === "ceo" || role === "admin" || role === "accountant"
}

export function canReport(role: Role) {
  return role === "ceo" || role === "admin" || role === "sales_manager" || role === "accountant"
}

export function canSeePrices(role: Role) {
  return canOffice(role) || role === "production_manager"
}

/** Selling prices, totals, and payments. Customers see their own, so this differs from canSeePrices (cost). */
export function canSeeMoney(role: Role) {
  return role !== "designer" && role !== "production_staff" && role !== "delivery"
}

export function canQc(role: Role) {
  return role === "ceo" || role === "admin" || role === "production_manager"
}

export function canDeliver(role: Role) {
  return role === "ceo" || role === "admin" || role === "production_manager" || role === "delivery"
}

export function canSetArtwork(role: Role) {
  return role === "ceo" || role === "admin" || role === "production_manager" || role === "designer" || role === "sales_manager" || role === "sales_executive" || role === "customer"
}

export function canSetItemStage(role: Role) {
  return role === "ceo" || role === "admin" || role === "production_manager" || role === "production_staff" || role === "designer"
}

export function canAdvance(role: Role, stage: OrderStage) {
  const desk = role === "ceo" || role === "admin" || role === "production_manager"
  const floor = desk || role === "production_staff"
  const design = floor || role === "designer"
  const sales = canSell(role) || desk
  const van = desk || role === "delivery"
  if (stage === "confirmed") return sales
  if (stage === "design") return design
  if (stage === "artwork_approved") return desk || role === "designer"
  if (stage === "materials" || stage === "production" || stage === "packing") return floor
  if (stage === "qc") return desk
  if (stage === "ready" || stage === "out_for_delivery") return van
  return false
}

export function homeFor(user: User) {
  if (user.role === "customer") return "/portal"
  if (user.role === "delivery") return "/production/deliveries"
  if (canOffice(user.role)) return "/office/orders"
  return "/production/orders"
}

/** Sales executives see their own book. Customers see their own company. Everyone else sees all. */
function inScope(user: User, salespersonId: string, customerId: string) {
  if (user.role === "sales_executive") return salespersonId === user.id
  if (user.role === "customer") return Boolean(user.customerId) && customerId === user.customerId
  return true
}

export function scopeOrders(db: Db, user: User): Order[] {
  return db.orders.filter((order) => inScope(user, order.salespersonId, order.customerId))
}

export function scopeCustomers(db: Db, user: User) {
  return db.customers.filter((customer) => inScope(user, customer.salespersonId, customer.id))
}

export function scopeQuotes(db: Db, user: User) {
  return db.quotations.filter((quote) => inScope(user, quote.salespersonId, quote.customerId))
}

export function scopePayments(db: Db, user: User) {
  if (user.role !== "sales_executive" && user.role !== "customer") return db.payments
  const ids = new Set(scopeOrders(db, user).map((order) => order.id))
  return db.payments.filter((payment) => ids.has(payment.orderId))
}
