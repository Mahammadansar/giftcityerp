import { Router } from "express"
import { collected, customerName, orderMoney, pendingOf, todayISO, totalReceived } from "../src/domain.ts"
import type { BalanceRow, PaymentRow, PaymentsView } from "../src/shared/api.ts"
import { scopeOrders, scopePayments } from "../src/shared/permissions.ts"
import type { Db, User } from "../src/types.ts"
import { paymentMatches, paymentMethods, readPaymentFilters } from "../src/shared/filters.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { fils, loadBooks } from "./data/books.ts"
import { queryValue, sendExport, type Column } from "./excel.ts"

export const paymentRoutes = Router()

/** The payments figures for what one person can see. */
export function paymentsView(db: Db, user: User): PaymentsView {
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
  return {
    today,
    collectedToday: totalReceived(received.filter((payment) => payment.date === today)),
    collectedThisMonth: totalReceived(received.filter((payment) => payment.date.startsWith(today.slice(0, 7)))),
    outstanding: owing.reduce((sum, row) => sum + fils(row.pending), 0) / 100,
    ordersWithBalance: owing.length,
    owing,
    payments,
  }
}

paymentRoutes.get("/", async (_req, res) => {
  res.json(paymentsView(await loadBooks(currentData(res)), currentUser(res)))
})

// The payments list as this person sees it, with the screen's own filters from the address.
paymentRoutes.get("/export.xlsx", requirePermission("payments.export", "Your role cannot export payments."), async (req, res) => {
  const db = await loadBooks(currentData(res))
  const { payments } = paymentsView(db, currentUser(res))
  const filters = readPaymentFilters(queryValue(req), paymentMethods(db.settings.paymentMethods, payments))
  const currency = db.settings.currency
  const columns: Column<PaymentRow>[] = [
    { header: "Date", kind: "date", value: (payment) => payment.date },
    { header: "Order no.", kind: "text", value: (payment) => payment.orderId },
    { header: "Customer", kind: "text", value: (payment) => payment.company, width: 30 },
    { header: `Amount (${currency})`, kind: "money", value: (payment) => payment.amount },
    { header: "Method", kind: "text", value: (payment) => payment.method },
    { header: "Note", kind: "text", value: (payment) => payment.note, width: 30 },
    { header: "Recorded by", kind: "text", value: (payment) => payment.recordedBy },
    { header: "Status", kind: "text", value: (payment) => (payment.voidedAt ? "Voided" : "Received") },
    { header: "Voided on", kind: "date", value: (payment) => payment.voidedAt },
    { header: "Void reason", kind: "text", value: (payment) => payment.voidReason, width: 30 },
  ]
  await sendExport(res, "payments", { name: "Payments", columns, rows: payments.filter((payment) => paymentMatches(payment, filters)) }, db.settings.timezone)
})
