// The filters on the Orders and Payments lists. The screens keep them in the address, and an export
// sends the same address values, so both use these functions and cannot disagree about what is shown.
// Also the search and filters on the Access page's Users list and activity log.
import { isOverdue, STAGES } from "../domain.ts"
import type { OrderStage, PayState } from "../types.ts"
import type { AuditEntry, ManagedUser, OrderSummary, PaymentRow, WhatsAppTest } from "./api.ts"

/** Reads one value from the address, such as URLSearchParams.get. */
type Read = (key: string) => string | null | undefined

export const PAY_FILTERS: PayState[] = ["unpaid", "partial", "paid"]

export interface OrderFilters {
  q: string
  stage?: OrderStage
  /** Only for someone who may see prices. */
  pay?: PayState
  late: boolean
  cancelled: boolean
}

export function readOrderFilters(read: Read, showMoney: boolean): OrderFilters {
  return {
    q: read("q") ?? "",
    stage: STAGES.find((key) => key === read("stage")),
    pay: showMoney ? PAY_FILTERS.find((key) => key === read("pay")) : undefined,
    late: read("late") === "1",
    cancelled: read("cancelled") === "1",
  }
}

export const orderFiltered = (filters: OrderFilters) => Boolean(filters.q || filters.stage || filters.pay || filters.late || filters.cancelled)

export function orderMatches(order: OrderSummary, filters: OrderFilters, today: string) {
  const needle = filters.q.trim().toLowerCase()
  return (
    (!needle || `${order.id} ${order.customer?.company ?? ""}`.toLowerCase().includes(needle)) &&
    (!filters.stage || (order.stage === filters.stage && !order.cancelledAt)) &&
    (!filters.pay || order.payStatus === filters.pay) &&
    (!filters.late || isOverdue(order, today)) &&
    (!filters.cancelled || Boolean(order.cancelledAt))
  )
}

export interface PaymentFilters {
  q: string
  from: string
  to: string
  method?: string
  customer: string
}

/** methods: the payment methods the list offers. Any other value in the address is ignored. */
export function readPaymentFilters(read: Read, methods: string[]): PaymentFilters {
  return {
    q: read("q") ?? "",
    from: read("from") ?? "",
    to: read("to") ?? "",
    method: methods.find((name) => name === read("method")),
    customer: read("customer") ?? "",
  }
}

export const paymentFiltered = (filters: PaymentFilters) => Boolean(filters.q || filters.from || filters.to || filters.method || filters.customer)

/** Earlier payments may use a method the company has since removed. */
export const paymentMethods = (companyMethods: string[], payments: PaymentRow[]) => [...new Set([...companyMethods, ...payments.map((payment) => payment.method)])]

export function paymentMatches(payment: PaymentRow, filters: PaymentFilters) {
  const needle = filters.q.trim().toLowerCase()
  return (
    (!needle || payment.orderId.toLowerCase().includes(needle)) &&
    (!filters.from || payment.date >= filters.from) &&
    (!filters.to || payment.date <= filters.to) &&
    (!filters.method || payment.method === filters.method) &&
    (!filters.customer || payment.customerId === filters.customer)
  )
}

// ---- Access: users ----

export interface UserFilters {
  q: string
  status: "active" | "disabled" | "all"
  /** A role id, or "" for every role. */
  role: string
  kind: "staff" | "customer" | "all"
}

export const NO_USER_FILTERS: UserFilters = { q: "", status: "all", role: "", kind: "all" }

/** A staff member's WhatsApp state in a word or two. Never the number itself. Customer logins have none. */
export function whatsappStatus(user: Pick<ManagedUser, "phone" | "whatsappConsent" | "whatsappWithdrawn">, kind: "staff" | "customer") {
  if (kind === "customer") return ""
  if (user.whatsappWithdrawn) return "Turned off"
  if (!user.phone) return "No number"
  return user.whatsappConsent ? "Agreed" : "Not agreed"
}

/** What the last test message to a person came to, in plain words, for the Manage drawer. */
export function testOutcome(test: Pick<WhatsAppTest, "mock" | "last">): { tone: "info" | "good" | "bad"; text: string } | null {
  const last = test.last
  if (!last) return null
  if (last.status === "waiting") return { tone: "info", text: `Waiting to be sent. Messages go out one at a time, so this can take a minute.${last.error ? ` Trying again after: ${last.error}` : ""}` }
  if (last.status === "failed") return { tone: "bad", text: `Failed: ${last.error || "The message could not be sent."}` }
  return { tone: "good", text: test.mock ? "Sent. This is test mode, so nothing really left the server." : "Sent." }
}

const has = (text: string, q: string) => text.toLowerCase().includes(q.trim().toLowerCase())

/** kind is the user's role's kind: staff, or a customer login. */
export function userMatches(user: Pick<ManagedUser, "name" | "email" | "role" | "active">, kind: "staff" | "customer", filters: UserFilters) {
  if (filters.q.trim() && !has(user.name, filters.q) && !has(user.email, filters.q)) return false
  if (filters.status === "active" && !user.active) return false
  if (filters.status === "disabled" && user.active) return false
  if (filters.role && user.role !== filters.role) return false
  return filters.kind === "all" || filters.kind === kind
}

export const userFiltered = (filters: UserFilters) => JSON.stringify(filters) !== JSON.stringify(NO_USER_FILTERS)

// ---- Access: activity log ----

export interface ActivityFilters {
  q: string
  /** Who made the change, or "" for anyone. */
  actor: string
}

export function activityMatches(entry: AuditEntry, filters: ActivityFilters) {
  if (filters.actor && entry.actor !== filters.actor) return false
  const q = filters.q.trim()
  return !q || [entry.actor, entry.action, entry.target].some((text) => has(text, q))
}
