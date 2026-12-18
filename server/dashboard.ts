// The numbers on the dashboard, worked out here and nowhere else. Each part is built only when the
// person's permissions allow it, so a part they may not see is missing from the answer and carries
// no figure. Money is added up in whole hundredths.
import { customerName, isOpen, isOverdue, orderMoney, personName, quoteState, STAGES, todayISO } from "../src/domain.ts"
import { can, scopeOrders, scopePayments, scopeQuotes } from "../src/shared/permissions.ts"
import type { DashboardView } from "../src/shared/api.ts"
import type { Db, Order, User } from "../src/types.ts"
import { requiredMaterials } from "./required-materials.ts"

const hundredths = (value: number) => Math.round(value * 100)
const money = (fils: number) => fils / 100
const DAY = 86_400_000
const dayNumber = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)
const TOP = 5
const AGEING: { label: string; upTo: number }[] = [
  { label: "0–30 days", upTo: 30 },
  { label: "31–60 days", upTo: 60 },
  { label: "61–90 days", upTo: 90 },
  { label: "Over 90 days", upTo: Infinity },
]

/** The last n months ending with this one, oldest first, as "2026-12". */
function lastMonths(today: string, n: number) {
  const [year, month] = today.split("-").map(Number) as [number, number]
  return Array.from({ length: n }, (_, index) => {
    const at = year * 12 + (month - 1) - (n - 1 - index)
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`
  })
}

/** Adds up amounts by a key and lists the largest first. */
function ranked<K>(entries: [K, number][]) {
  const totals = new Map<K, number>()
  for (const [key, fils] of entries) totals.set(key, (totals.get(key) ?? 0) + fils)
  return [...totals].sort((a, b) => b[1] - a[1])
}

export function dashboardFor(db: Db, user: User, now = new Date()): DashboardView {
  const today = todayISO(now, db.settings.timezone)
  const month = today.slice(0, 7)
  const months = lastMonths(today, 12)
  const view: DashboardView = { generatedAt: now.toISOString(), today }
  const prices = can(user, "prices.view")
  const payments = can(user, "payments.view")
  const orders = can(user, "orders.view") ? scopeOrders(db, user) : []
  const live = orders.filter((order) => !order.cancelledAt)

  if (can(user, "orders.view")) {
    const open = orders.filter(isOpen)
    const delivered = live.filter((order) => order.stage === "delivered")
    const dated = delivered.filter((order) => order.deliveredOn && order.deliveredOn.slice(0, 7) >= months[0]!)
    const onTime = dated.filter((order) => order.deliveredOn.slice(0, 10) <= order.deliveryDate).length
    view.orders = {
      open: open.length,
      late: open.filter((order) => isOverdue(order, today)).length,
      deliveredThisMonth: delivered.filter((order) => order.deliveredOn.slice(0, 7) === month).length,
      byStage: STAGES.filter((stage) => stage !== "delivered").map((stage) => ({ stage, count: open.filter((order) => order.stage === stage).length })),
      created: months.map((entry) => ({ month: entry, count: live.filter((order) => order.createdAt.slice(0, 7) === entry).length })),
      onTime: {
        onTime,
        late: dated.length - onTime,
        rate: dated.length ? Math.round((onTime / dated.length) * 1000) / 10 : null,
        leftOut: delivered.filter((order) => !order.deliveredOn).length,
      },
      lateOrders: open
        .filter((order) => isOverdue(order, today))
        .toSorted((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.id.localeCompare(b.id))
        .slice(0, 10)
        .map((order) => ({ id: order.id, customer: customerName(db, order.customerId), deliveryDate: order.deliveryDate, daysLate: dayNumber(today) - dayNumber(order.deliveryDate), stage: order.stage })),
    }
  }

  if (can(user, "orders.view") && prices && payments) {
    const received = scopePayments(db, user).filter((payment) => !payment.voidedAt)
    const sum = (rows: typeof received) => rows.reduce((total, payment) => total + hundredths(payment.amount), 0)
    const from = dayNumber(today) - 29
    const perDay = new Map<string, number>()
    for (const payment of received) perDay.set(payment.date.slice(0, 10), (perDay.get(payment.date.slice(0, 10)) ?? 0) + hundredths(payment.amount))
    view.collected = {
      today: money(sum(received.filter((payment) => payment.date.slice(0, 10) === today))),
      month: money(sum(received.filter((payment) => payment.date.slice(0, 7) === month))),
      last30: Array.from({ length: 30 }, (_, index) => {
        const date = isoOf(from + index)
        return { date, amount: money(perDay.get(date) ?? 0) }
      }),
      months: months.map((entry) => ({ month: entry, amount: money(sum(received.filter((payment) => payment.date.slice(0, 7) === entry))) })),
      byMethod: ranked(received.map((payment) => [payment.method as string, hundredths(payment.amount)])).map(([method, fils]) => ({ method, amount: money(fils) })),
    }

    // What was received on each order, added up once. Asking for each order in turn would search every
    // payment again for every order, and is slow when there are many. A voided payment counts for nothing.
    const receivedOn = new Map<string, number>()
    for (const payment of db.payments) {
      if (!payment.voidedAt) receivedOn.set(payment.orderId, (receivedOn.get(payment.orderId) ?? 0) + hundredths(payment.amount))
    }
    // The same rule as pendingOf in the domain: the total less what was received, and never below nothing.
    const owing = live
      .map((order) => ({ order, owed: Math.max(0, hundredths(orderMoney(order).total) - (receivedOn.get(order.id) ?? 0)) }))
      .filter((entry) => entry.owed > 0)
    const buckets = AGEING.map(() => ({ amount: 0, orders: 0 }))
    for (const { order, owed } of owing) {
      const age = dayNumber(today) - dayNumber(order.createdAt)
      const bucket = buckets[AGEING.findIndex((entry) => age <= entry.upTo)]!
      bucket.amount += owed
      bucket.orders += 1
    }
    view.dues = {
      owed: money(owing.reduce((total, entry) => total + entry.owed, 0)),
      whoOwesMost: ranked(owing.map(({ order, owed }) => [order.customerId, owed] as [string, number]))
        .slice(0, TOP)
        .map(([customerId, owed]) => ({ customerId, name: customerName(db, customerId), owed: money(owed) })),
      ageing: AGEING.map((entry, index) => ({ label: entry.label, amount: money(buckets[index]!.amount), orders: buckets[index]!.orders })),
    }
  }

  if (can(user, "orders.view") && prices) {
    const recent = live.filter((order) => order.createdAt.slice(0, 7) >= months[0]!)
    const value = (order: Order) => hundredths(orderMoney(order).total)
    const countBy = (key: (order: Order) => string) => {
      const counts = new Map<string, number>()
      for (const order of recent) counts.set(key(order), (counts.get(key(order)) ?? 0) + 1)
      return counts
    }
    const customers = countBy((order) => order.customerId)
    const people = countBy((order) => order.salespersonId)
    view.sales = {
      topCustomers: ranked(recent.map((order) => [order.customerId, value(order)] as [string, number]))
        .slice(0, TOP)
        .map(([customerId, fils]) => ({ customerId, name: customerName(db, customerId), value: money(fils), orders: customers.get(customerId) ?? 0 })),
      salespeople: ranked(recent.map((order) => [order.salespersonId, value(order)] as [string, number])).map(([userId, fils]) => ({ userId, name: personName(db, userId), value: money(fils), orders: people.get(userId) ?? 0 })),
    }
  }

  if (can(user, "quotations.view")) {
    const counts = new Map<string, number>()
    for (const quote of scopeQuotes(db, user)) counts.set(quoteState(quote, today), (counts.get(quoteState(quote, today)) ?? 0) + 1)
    const funnel = (["draft", "sent", "approved", "converted", "rejected", "expired"] as const).map((status) => ({ status, count: counts.get(status) ?? 0 }))
    const sent = funnel.filter((entry) => entry.status !== "draft").reduce((total, entry) => total + entry.count, 0)
    view.quotations = {
      waiting: counts.get("sent") ?? 0,
      funnel,
      conversionRate: sent ? Math.round(((counts.get("converted") ?? 0) / sent) * 1000) / 10 : null,
    }
  }

  if (can(user, "stock.view")) {
    // The same shortage rule as the Required materials page: every open order against what is on hand.
    const short = requiredMaterials(db, user, { q: "", from: "", to: "", shortOnly: true })
    view.stock = {
      short: short.materials.map(({ id, name, unit, short: missing, onHand, onHandEstimated }) => ({ id, name, unit, short: missing, onHand, onHandEstimated })),
      low: db.stocks
        .filter((item) => item.onHand <= item.reorderLevel)
        .toSorted((a, b) => a.onHand - a.reorderLevel - (b.onHand - b.reorderLevel) || a.name.localeCompare(b.name))
        .map(({ id, name, unit, onHand, reorderLevel, onHandEstimated }) => ({ id, name, unit, onHand, reorderLevel, onHandEstimated })),
    }
  }
  return view
}
