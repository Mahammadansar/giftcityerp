import { Router } from "express"
import { collected, customerName, orderMoney, pendingOf, todayISO, totalReceived } from "../src/domain.ts"
import type { BalanceRow, PaymentRow, PaymentsView } from "../src/shared/api.ts"
import { scopeOrders, scopePayments } from "../src/shared/permissions.ts"
import { currentData, currentUser } from "./auth.ts"
import { fils, loadBooks } from "./data/books.ts"

export const paymentRoutes = Router()

paymentRoutes.get("/", async (_req, res) => {
  const user = currentUser(res)
  const db = await loadBooks(currentData(res))
  const today = todayISO(new Date(), db.settings.timezone)
  const orders = new Map(scopeOrders(db, user).map((order) => [order.id, order]))
  const owing: BalanceRow[] = [...orders.values()]
    .map((order) => ({
      id: order.id,
      customerId: order.customerId,
      company: customerName(db, order.customerId),
      createdAt: order.createdAt,
      total: orderMoney(order).total,
      paid: collected(db, order.id),
      pending: pendingOf(db, order),
    }))
    .filter((row) => row.pending > 0)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const received = scopePayments(db, user)
  const payments: PaymentRow[] = received.map((payment) => {
    const customerId = orders.get(payment.orderId)?.customerId ?? ""
    return { ...payment, customerId, company: customerName(db, customerId) }
  })
  const view: PaymentsView = {
    today,
    collectedToday: totalReceived(received.filter((payment) => payment.date === today)),
    collectedThisMonth: totalReceived(received.filter((payment) => payment.date.startsWith(today.slice(0, 7)))),
    outstanding: owing.reduce((sum, row) => sum + fils(row.pending), 0) / 100,
    ordersWithBalance: owing.length,
    owing,
    payments,
  }
  res.json(view)
})
