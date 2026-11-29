// What the API sends and the screens read. Optional money fields are absent for roles that may not see them.
import type { Activity, Customer, Delivery, LineDraft, Order, OrderItem, Payment, PayMethod, PayState, User } from "../types.ts"

export const PAY_METHODS: readonly PayMethod[] = ["Bank transfer", "Cash", "Card", "Cheque"]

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

/** One order's balance on the payments page. */
export interface BalanceRow {
  id: string
  company: string
  total: number
  paid: number
  pending: number
  payStatus: PayState
}

/** GET /api/payments. */
export interface PaymentsView {
  outstanding: number
  orders: BalanceRow[]
  /** The latest payments, newest first. */
  receipts: (Payment & { company: string })[]
}

/** One order in full, returned by GET /api/orders/:id and by every change. */
export interface OrderDetailView extends OrderBase {
  delivery: Delivery | null
  payments: Payment[]
  activity: Activity[]
  /** Why the order cannot move to the next stage yet, or "". */
  blocker: string
}

export interface OrderOptions {
  customers: Pick<Customer, "id" | "company" | "address">[]
  salespeople: Pick<User, "id" | "name">[]
  catalog: LineDraft[]
}
