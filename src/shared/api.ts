// What the API sends and the screens read. Optional money fields are absent for roles that may not see them.
import type { Grants, PermissionKey, RoleKind, Scope } from "./permissions.ts"
import type { Activity, Customer, Delivery, LineDraft, Order, OrderItem, Payment, PayState, User } from "../types.ts"

export interface OrderMoney {
  gross: number
  discount: number
  net: number
  vat: number
  total: number
  paid: number
  pending: number
  cost?: number
  profit?: number
}

export type OrderItemView = Omit<OrderItem, "unitPrice" | "unitCost"> & { unitPrice?: number; unitCost?: number }

interface OrderBase extends Omit<Order, "items" | "discount" | "vatRate"> {
  items: OrderItemView[]
  discount?: number
  vatRate?: number
  money?: OrderMoney
  payStatus?: PayState
  customer: Pick<Customer, "id" | "company" | "contact" | "phone"> | null
  salesperson: Pick<User, "id" | "name"> | null
}

/** A row in GET /api/orders. */
export interface OrderSummary extends OrderBase {
  delivery: Pick<Delivery, "status" | "driver"> | null
}

/** An order that still owes money. */
export interface BalanceRow {
  id: string
  customerId: string
  company: string
  createdAt: string
  total: number
  paid: number
  pending: number
}

export type PaymentRow = Payment & { customerId: string; company: string }

/** GET /api/payments. Voided payments are listed but left out of every figure. */
export interface PaymentsView {
  /** The server's date, which "collected today" and the latest allowed payment date follow. */
  today: string
  collectedToday: number
  collectedThisMonth: number
  outstanding: number
  ordersWithBalance: number
  /** Orders with a balance, oldest first. */
  owing: BalanceRow[]
  /** Every payment, newest first. */
  payments: PaymentRow[]
}

/** One order in full, returned by GET /api/orders/:id and by every change. */
export interface OrderDetailView extends OrderBase {
  delivery: Delivery | null
  payments: Payment[]
  activity: Activity[]
  /** Why the order cannot move to the next stage yet, or "". */
  blocker: string
}

/** A user as shown on the access screen. */
export type ManagedUser = Pick<User, "id" | "name" | "email" | "role" | "roleName" | "title" | "customerId" | "active">

/** GET /api/access/users */
export interface AccessUsers {
  users: ManagedUser[]
  roles: { id: string; name: string; kind: RoleKind }[]
  customers: Pick<Customer, "id" | "company">[]
}

export interface PermissionRow {
  key: PermissionKey
  group: string
  label: string
  /** Can be limited to the person's own records. */
  own: boolean
  /** Set when a customer role may hold it. */
  customer?: Scope
  customerOnly: boolean
}

/** GET /api/access/roles */
export interface AccessRoles {
  roles: { id: string; name: string; kind: RoleKind; grants: Grants }[]
  permissions: PermissionRow[]
}

/** A row of GET /api/access/activity. */
export interface AuditEntry {
  id: string
  at: string
  actor: string
  action: string
  target: string
  oldValue: string
  newValue: string
}

export interface OrderOptions {
  customers: Pick<Customer, "id" | "company" | "address">[]
  salespeople: Pick<User, "id" | "name">[]
  catalog: LineDraft[]
}
