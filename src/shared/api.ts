// What the API sends and the screens read. Optional money fields are absent for roles that may not see them.
import type { Grants, PermissionKey, RoleKind, Scope } from "./permissions.ts"
import type { Activity, Customer, Delivery, LineDraft, Material, Order, OrderItem, Payment, PayState, Product, Purchase, PurchaseLine, QuoteStatus, StockItem, StockMove, Supplier, User } from "../types.ts"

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

/** A user as shown on the access screen, with what the person looking may do to them. */
export interface ManagedUser extends Pick<User, "id" | "name" | "email" | "role" | "roleName" | "title" | "customerId" | "active"> {
  /** Whether their access is within the viewer's reach, so they can be changed at all. */
  manageable: boolean
  /** False for the last active person who can manage users or roles, and for anyone already disabled. */
  canDisable: boolean
}

/** GET /api/access/users */
export interface AccessUsers {
  users: ManagedUser[]
  /** assignable is false for a role with more access than the viewer may hand out. */
  roles: { id: string; name: string; kind: RoleKind; assignable: boolean }[]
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

/**
 * GET /api/home. A part is present only for someone allowed to see it, and money fields inside
 * it follow the same rules as everywhere else.
 */
export interface HomeView {
  today: string
  /** The orders this person can see, earliest delivery date first. */
  orders: OrderSummary[]
  payments?: PaymentsView
  collected?: { today: number; month: number }
  customers?: Pick<Customer, "id" | "company" | "contact" | "phone" | "salespersonId">[]
  quotes?: { id: string; company: string; salespersonId: string; validUntil: string; status: QuoteStatus; total?: number }[]
  stock?: StockRow[]
}

export type StockRow = Omit<StockItem, "purchasePrice"> & { reserved: number; supplier: string; purchasePrice?: number }

/** What a material is called, sent along wherever only its id is stored. */
interface MaterialName {
  material: string
  unit: string
}

export type ProductView = Omit<Product, "unitPrice" | "unitCost" | "materials"> & { unitPrice?: number; unitCost?: number; materials: (Material & MaterialName)[] }

export type PurchaseView = Omit<Purchase, "lines"> & {
  supplier: string
  lines: (Omit<PurchaseLine, "unitCost"> & MaterialName & { unitCost?: number })[]
  total?: number
}

/**
 * GET /api/stock, and the answer to every change there. Products come to anyone who may open the
 * page. The rest needs permission to see stock.
 */
export interface StockView {
  today: string
  products: ProductView[]
  materials?: StockRow[]
  /** The latest movements, newest first. */
  moves?: (StockMove & MaterialName)[]
  purchases?: PurchaseView[]
  suppliers?: Supplier[]
}

export interface OrderOptions {
  customers: Pick<Customer, "id" | "company" | "address">[]
  salespeople: Pick<User, "id" | "name">[]
  /** The company's products, ready to add to an order. reserves is false for one with no bill of materials. */
  catalog: (LineDraft & { reserves: boolean })[]
}
