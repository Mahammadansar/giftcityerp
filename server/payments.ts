import { Router } from "express"
import { collected, customerName, orderMoney, payState, pendingOf } from "../src/domain.ts"
import type { PaymentsView } from "../src/shared/api.ts"
import { scopeOrders, scopePayments } from "../src/shared/permissions.ts"
import { currentUser } from "./auth.ts"
import { fils, loadBooks } from "./records.ts"

const RECEIPTS = 12

export const paymentRoutes = Router()

paymentRoutes.get("/", (_req, res) => {
  const user = currentUser(res)
  const db = loadBooks()
  const orders = scopeOrders(db, user).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  const rows = orders.map((order) => ({
    id: order.id,
    company: customerName(db, order.customerId),
    total: orderMoney(order).total,
    paid: collected(db, order.id),
    pending: pendingOf(db, order),
    payStatus: payState(db, order),
  }))
  const company = new Map(rows.map((row) => [row.id, row.company]))
  const view: PaymentsView = {
    outstanding: rows.reduce((sum, row) => sum + fils(row.pending), 0) / 100,
    orders: rows,
    receipts: scopePayments(db, user)
      .slice(0, RECEIPTS)
      .map((payment) => ({ ...payment, company: company.get(payment.orderId) ?? "" })),
  }
  res.json(view)
})
