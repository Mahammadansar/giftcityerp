// What a person's home page is built from. Each part is sent only to someone allowed to see it,
// limited to their own records where their permission says so, and with money removed by role.
import { Router } from "express"
import { customerName, quoteMoney, todayISO, totalReceived } from "../src/domain.ts"
import { can, covers, scopeCustomers, scopeOrders, scopePayments } from "../src/shared/permissions.ts"
import type { HomeView } from "../src/shared/api.ts"
import { currentData, currentUser } from "./auth.ts"
import { loadBooks, loadStock } from "./data/books.ts"
import { summary } from "./orders.ts"
import { paymentsView } from "./payments.ts"

export const homeRoutes = Router()

homeRoutes.get("/", async (_req, res) => {
  const user = currentUser(res)
  const data = currentData(res)
  const db = await loadBooks(data)
  const today = todayISO(new Date(), db.settings.timezone)

  const view: HomeView = {
    today,
    orders: scopeOrders(db, user)
      .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.id.localeCompare(b.id))
      .map((order) => summary(db, user, order)),
  }
  if (can(user, "payments.view")) view.payments = paymentsView(db, user)
  if (can(user, "reports.view") && can(user, "prices.view")) {
    const received = scopePayments(db, user)
    view.collected = {
      today: totalReceived(received.filter((payment) => payment.date === today)),
      month: totalReceived(received.filter((payment) => payment.date.startsWith(today.slice(0, 7)))),
    }
  }
  if (can(user, "customers.view")) {
    view.customers = scopeCustomers(db, user).map(({ id, company, contact, phone, salespersonId }) => ({ id, company, contact, phone, salespersonId }))
  }
  if (can(user, "quotations.manage")) {
    view.quotes = db.quotations
      .filter((quote) => covers(user, "quotations.manage", quote.salespersonId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((quote) => ({
        id: quote.id,
        company: customerName(db, quote.customerId),
        salespersonId: quote.salespersonId,
        validUntil: quote.validUntil,
        status: quote.status,
        ...(can(user, "prices.view") ? { total: quoteMoney(quote).total } : {}),
      }))
  }
  if (can(user, "stock.view")) {
    view.stock = (await loadStock(data)).map(({ purchasePrice, ...item }) => ({ ...item, ...(can(user, "cost.view") ? { purchasePrice } : {}) }))
  }
  res.json(view)
})
