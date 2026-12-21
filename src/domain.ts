import type {
  ArtworkStatus,
  Charge,
  Db,
  Delivery,
  ItemStage,
  Order,
  OrderStage,
  Payment,
  PayState,
  QcCheck,
  QcFlag,
  Quotation,
  QuoteStatus,
  Reservation,
} from "./types.ts"

import { can } from "./shared/permissions.ts"

export * from "./shared/permissions.ts"

export const DB_VERSION = 2

export const STAGES: OrderStage[] = [
  "confirmed",
  "design",
  "artwork_approved",
  "materials",
  "production",
  "qc",
  "packing",
  "ready",
  "out_for_delivery",
  "delivered",
]

export const ITEM_STAGES: ItemStage[] = [
  "pending",
  "design",
  "printing",
  "manufacturing",
  "qc",
  "packing",
  "ready",
]

export const ITEM_LABEL: Record<ItemStage, string> = {
  pending: "Not started",
  design: "Design",
  printing: "Printing",
  manufacturing: "Manufacturing",
  qc: "Quality check",
  packing: "Packing",
  ready: "Ready",
}

export const ARTWORK_LABEL: Record<ArtworkStatus, string> = {
  awaiting: "Awaiting artwork",
  in_review: "With the customer",
  approved: "Customer approved",
  locked: "Locked for production",
}

export const QC_ITEMS: { key: QcFlag; label: string }[] = [
  { key: "design", label: "Correct design" },
  { key: "quantity", label: "Correct quantity" },
  { key: "logo", label: "Correct logo placement" },
  { key: "print", label: "Printing quality" },
  { key: "damage", label: "No product damage" },
  { key: "packaging", label: "Packaging check" },
]

/** The date now, in a company's time zone, or on this machine's clock when none is given. */
export function todayISO(now = new Date(), timeZone = "") {
  if (timeZone) return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function shiftDate(days: number, from = todayISO()) {
  const [y, m, d] = from.split("-").map(Number)
  const date = new Date(y || 2026, (m || 1) - 1, d || 1)
  date.setDate(date.getDate() + days)
  return todayISO(date)
}

export function formatDate(iso: string) {
  if (!iso) return "—"
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(y || 2026, (m || 1) - 1, d || 1).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

export function formatLong(iso: string) {
  if (!iso) return "—"
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(y || 2026, (m || 1) - 1, d || 1).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

export function formatWhen(iso: string) {
  if (!iso) return "—"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return formatDate(iso)
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** Shows hundredths only when there are some, so an exact balance can be read and paid. */
export function formatMoney(value: number, currency: string) {
  const rounded = inFils(value) / 100
  const decimals = Number.isInteger(rounded) ? 0 : 2
  const abs = Math.abs(rounded).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  return rounded < 0 ? `−${currency} ${abs}` : `${currency} ${abs}`
}

export function greeting(now = new Date()) {
  const hour = now.getHours()
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

export function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 7)}${Date.now().toString(36).slice(-3)}`
}

/** The next free number for a prefix and year. A number once handed out is not used again. */
export function nextNumberedId(db: Pick<Db, "numbers" | "settings">, existing: string[], prefix: string) {
  const year = todayISO(new Date(), db.settings.timezone).slice(0, 4)
  const matcher = new RegExp(`^${prefix}-${year}-(\\d+)$`)
  let max = db.numbers[`${prefix}-${year}`] ?? 0
  for (const id of existing) {
    const match = id.match(matcher)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}-${year}-${String(max + 1).padStart(5, "0")}`
}

export function emptyQc(): QcCheck {
  return {
    design: false,
    quantity: false,
    logo: false,
    print: false,
    damage: false,
    packaging: false,
    approvedBy: "",
    approvedAt: "",
  }
}

export function doneQc(on = "", by = ""): QcCheck {
  return {
    design: true,
    quantity: true,
    logo: true,
    print: true,
    damage: true,
    packaging: true,
    approvedBy: by,
    approvedAt: on,
  }
}

export function qcPassed(qc: QcCheck) {
  return qc.design && qc.quantity && qc.logo && qc.print && qc.damage && qc.packaging
}

/** Whole hundredths (fils, cents). Money is added and compared in them, so no fraction is left over. */
function inFils(value: number) {
  return Math.round(value * 100)
}

/** All results are in the company's currency, to whole hundredths. VAT is rounded half up. */
export function orderMoney(order: { items: { qty: number; unitPrice: number; unitCost: number }[]; charges: Charge[]; discount: number; vatRate: number }) {
  // A charge has no cost, so it adds to what is billed and to the profit.
  const gross = order.items.reduce((sum, item) => sum + item.qty * inFils(item.unitPrice), 0) + chargeFils(order.charges)
  const net = Math.max(0, gross - inFils(order.discount))
  // The rate has up to two decimals, so both factors are whole numbers and a half rounds up exactly.
  const vat = Math.round((net * Math.round(order.vatRate * 100)) / 10_000)
  const total = net + vat
  const cost = order.items.reduce((sum, item) => sum + item.qty * inFils(item.unitCost), 0)
  return { gross: gross / 100, net: net / 100, vat: vat / 100, total: total / 100, cost: cost / 100, profit: (total - cost) / 100 }
}

/** What a charge adds, in the company's currency. */
export const chargeAmount = (charge: Pick<Charge, "qty" | "rate">) => (charge.qty * inFils(charge.rate)) / 100

const chargeFils = (charges: Pick<Charge, "qty" | "rate">[]) => charges.reduce((sum, charge) => sum + charge.qty * inFils(charge.rate), 0)

export const chargeTotal = (charges: Pick<Charge, "qty" | "rate">[]) => chargeFils(charges) / 100

/** The same figures as an order, so a converted quotation and its order always agree. */
export function quoteMoney(quote: Pick<Quotation, "items" | "charges" | "discount" | "vatRate">) {
  return orderMoney(quote)
}

/** Open quotations run out on their validity date. Expired is worked out, never stored. */
export function isExpired(quote: Pick<Quotation, "status" | "validUntil">, today = todayISO()) {
  return (quote.status === "draft" || quote.status === "sent" || quote.status === "approved") && quote.validUntil < today
}

/** The moves between stored statuses. Converting is not one of them: it happens only by turning the quotation into an order. */
export const QUOTE_MOVES: Record<QuoteStatus, QuoteStatus[]> = {
  draft: ["sent", "rejected"],
  sent: ["approved", "rejected", "draft"],
  approved: ["rejected"],
  rejected: ["draft"],
  converted: [],
}

/** Where this quotation can go today. One that has run out can only be closed or taken back. */
export function quoteMoves(quote: Pick<Quotation, "status" | "validUntil">, today = todayISO()): QuoteStatus[] {
  return QUOTE_MOVES[quote.status].filter((to) => !isExpired(quote, today) || to === "rejected" || to === "draft")
}

/** What the quotation is, today: its stored status, or expired. */
export function quoteState(quote: Pick<Quotation, "status" | "validUntil">, today = todayISO()): QuoteStatus | "expired" {
  return isExpired(quote, today) ? "expired" : quote.status
}

/** What these payments add up to. A voided payment counts for nothing. */
export function totalReceived(payments: Payment[]) {
  return payments.reduce((sum, payment) => sum + (payment.voidedAt ? 0 : inFils(payment.amount)), 0) / 100
}

// What was received on each order, in hundredths, added up once per list of payments. The books are never
// changed in place (a new list is made for every change), so the sums can be kept against the list itself.
const receivedByOrder = new WeakMap<Payment[], Map<string, number>>()

function receivedOn(payments: Payment[]) {
  let sums = receivedByOrder.get(payments)
  if (!sums) {
    sums = new Map()
    for (const payment of payments) {
      if (!payment.voidedAt) sums.set(payment.orderId, (sums.get(payment.orderId) ?? 0) + inFils(payment.amount))
    }
    receivedByOrder.set(payments, sums)
  }
  return sums
}

export function collected(db: Db, orderId: string) {
  return (receivedOn(db.payments).get(orderId) ?? 0) / 100
}

export function pendingOf(db: Db, order: Order) {
  // Nothing is owed on a cancelled order.
  if (order.cancelledAt) return 0
  return Math.max(0, inFils(orderMoney(order).total) - inFils(collected(db, order.id))) / 100
}

export function payState(db: Db, order: Order): PayState {
  const paid = collected(db, order.id)
  const total = orderMoney(order).total
  if (paid <= 0) return "unpaid"
  if (paid >= total) return "paid"
  return "partial"
}

export function payLabel(state: PayState) {
  if (state === "paid") return "Fully paid"
  if (state === "partial") return "Partially paid"
  return "Unpaid"
}

/** Still to be delivered: neither delivered nor cancelled. */
export function isOpen(order: Pick<Order, "stage" | "cancelledAt">) {
  return !order.cancelledAt && order.stage !== "delivered"
}

export function isOverdue(order: Pick<Order, "stage" | "deliveryDate" | "cancelledAt">, today = todayISO()) {
  return isOpen(order) && order.deliveryDate < today
}

export function customerOf(db: Db, id: string) {
  return db.customers.find((customer) => customer.id === id)
}

export function userOf(db: Db, id: string) {
  return db.users.find((user) => user.id === id)
}

export function customerName(db: Db, id: string) {
  return customerOf(db, id)?.company ?? "Unknown customer"
}

export function personName(db: Db, id: string) {
  return userOf(db, id)?.name ?? "Unassigned"
}

export function activeDelivery(db: Db, orderId: string) {
  return db.deliveries.find((delivery) => delivery.orderId === orderId && delivery.status !== "delivered")
}

export function nextStage(stage: OrderStage): OrderStage | null {
  const index = STAGES.indexOf(stage)
  if (index < 0 || index >= STAGES.length - 1) return null
  return STAGES[index + 1] ?? null
}

export function machineStage(technique: string, manufacturing: string[]): ItemStage {
  return manufacturing.includes(technique) ? "manufacturing" : "printing"
}

export function salesPeople(db: Db) {
  return db.users.filter((user) => user.active && can(user, "orders.salesperson"))
}

export function advanceBlocker(order: Order, db: Db) {
  if (order.cancelledAt) return "This order is cancelled."
  if (order.stage === "delivered") return "This order is already delivered."
  if (order.stage === "design" && order.artworkStatus !== "approved" && order.artworkStatus !== "locked") {
    return "Record the customer's artwork approval before this order can move on."
  }
  if (order.stage === "artwork_approved" && order.artworkStatus !== "locked") {
    return "Lock the approved artwork before materials are allocated."
  }
  if (order.stage === "qc" && !qcPassed(order.qc)) {
    return "The supervisor still has items open on the quality checklist."
  }
  if (order.stage === "packing" && order.items.some((item) => ["pending", "design", "printing", "manufacturing"].includes(item.stage))) {
    return "Some product lines are still on the machines."
  }
  if (order.stage === "ready" && !activeDelivery(db, order.id)?.driver) {
    return "Assign a driver before dispatch."
  }
  if (order.stage === "out_for_delivery") {
    const delivery = activeDelivery(db, order.id)
    if (!delivery?.proofNote && !delivery?.signature) {
      return "Add proof of delivery before closing the order."
    }
  }
  return ""
}

export function stageTone(stage: OrderStage) {
  if (stage === "delivered" || stage === "ready") return "good"
  if (stage === "production" || stage === "qc") return "warn"
  if (stage === "materials" || stage === "packing") return "gold"
  if (stage === "confirmed") return "neutral"
  return "info"
}

export function payTone(state: PayState) {
  if (state === "paid") return "good"
  if (state === "partial") return "warn"
  return "bad"
}

export function itemTone(stage: ItemStage) {
  if (stage === "ready") return "good"
  if (stage === "printing" || stage === "manufacturing" || stage === "qc") return "warn"
  if (stage === "packing") return "gold"
  if (stage === "pending") return "neutral"
  return "info"
}

export function lastMonths(count: number, from = todayISO()) {
  const [y, m] = from.split("-").map(Number)
  const rows: { key: string; label: string }[] = []
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(y || 2026, (m || 1) - 1 - index, 1)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
    const label = date.toLocaleDateString("en-GB", { month: "short" })
    rows.push({ key, label })
  }
  return rows
}

export function inRange(iso: string, from: string, to: string) {
  return Boolean(iso) && iso >= from && iso <= to
}

export function rangeFor(preset: "today" | "week" | "month" | "year" | "custom", today: string, customFrom: string, customTo: string) {
  if (preset === "today") return { from: today, to: today }
  if (preset === "week") return { from: shiftDate(-6, today), to: today }
  if (preset === "month") return { from: `${today.slice(0, 7)}-01`, to: today }
  if (preset === "year") return { from: `${today.slice(0, 4)}-01-01`, to: today }
  return { from: customFrom || today, to: customTo || today }
}

export function sumMoney(orders: Order[]) {
  return orders.reduce((sum, order) => sum + orderMoney(order).total, 0)
}

/** How much of each material open orders are holding. */
export function reservedByStock(db: Pick<Db, "reservations">) {
  const totals = new Map<string, number>()
  for (const row of db.reservations) {
    if (row.status === "held") totals.set(row.stockId, (totals.get(row.stockId) ?? 0) + row.qty)
  }
  return totals
}

/** What is on the shelf once open orders have taken their share. Below zero means more must be bought. */
export function availableStock(item: { id: string; onHand: number }, reserved: Map<string, number>) {
  return item.onHand - (reserved.get(item.id) ?? 0)
}

/** The reservations the bill of materials calls for, for those lines of these orders that have none yet. */
export function newReservations(db: Pick<Db, "products" | "reservations">, orders: Order[], productId?: string): Reservation[] {
  const done = new Set(db.reservations.map((row) => row.itemId))
  const products = new Map(db.products.map((product) => [product.id, product]))
  return orders.filter(isOpen).flatMap((order) =>
    order.items
      .filter((item) => item.productId && !done.has(item.id) && (!productId || item.productId === productId))
      .flatMap((item) =>
        (products.get(item.productId!)?.materials ?? []).map((material) => ({ orderId: order.id, itemId: item.id, stockId: material.stockId, qty: item.qty * material.qty, status: "held" as const })),
      ),
  )
}

/** Goods at quality check or later are served first. Before that, the earlier due date is served first. */
const MADE: OrderStage[] = ["qc", "packing", "ready", "out_for_delivery"]

/**
 * What each order line is short of. Stock goes first to goods already made, then to the order due
 * soonest. Lines that are covered are not listed.
 */
export function shortagesByLine(db: Pick<Db, "orders" | "stocks" | "reservations">) {
  const orders = new Map(db.orders.map((order) => [order.id, order]))
  const stocks = new Map(db.stocks.map((stock) => [stock.id, stock]))
  const position = new Map(db.orders.flatMap((order) => order.items.map((item, index) => [item.id, index] as const)))
  const turn = (row: Reservation) => {
    const order = orders.get(row.orderId)!
    return `${MADE.includes(order.stage) ? 0 : 1} ${order.deliveryDate} ${order.id} ${String(position.get(row.itemId)).padStart(4, "0")}`
  }
  const held = db.reservations
    .filter((row) => row.status === "held" && orders.has(row.orderId) && stocks.has(row.stockId))
    .sort((a, b) => turn(a).localeCompare(turn(b)))
  const left = new Map(db.stocks.map((stock) => [stock.id, Math.max(0, stock.onHand)]))
  const short = new Map<string, string>()
  for (const row of held) {
    const stock = stocks.get(row.stockId)!
    const taken = Math.min(left.get(row.stockId)!, row.qty)
    left.set(row.stockId, left.get(row.stockId)! - taken)
    if (taken === row.qty) continue
    const note = `Short ${row.qty - taken} ${stock.unit} of ${stock.name}${stock.onHandEstimated ? " (estimated stock)" : ""}.`
    short.set(row.itemId, short.has(row.itemId) ? `${short.get(row.itemId)} ${note}` : note)
  }
  return short
}

export function supplierName(db: Db, id: string) {
  return db.suppliers.find((supplier) => supplier.id === id)?.name ?? "No supplier"
}

export function operatingExpenses(db: Db, from: string, to: string) {
  return (db.expenses ?? [])
    .filter((expense) => expense.category !== "supplier" && inRange(expense.date, from, to))
    .reduce((sum, expense) => sum + expense.amount, 0)
}

export function supplierSpend(db: Db, from: string, to: string) {
  return (db.expenses ?? [])
    .filter((expense) => expense.category === "supplier" && inRange(expense.date, from, to))
    .reduce((sum, expense) => sum + expense.amount, 0)
}

export function orderProfit(db: Db, order: Order) {
  const extra = (db.expenses ?? [])
    .filter((expense) => expense.orderId === order.id && expense.category !== "supplier")
    .reduce((sum, expense) => sum + expense.amount, 0)
  return orderMoney(order).profit - extra
}


export function deliveryOf(db: Db, orderId: string): Delivery | undefined {
  const active = activeDelivery(db, orderId)
  if (active) return active
  return db.deliveries.find((delivery) => delivery.orderId === orderId)
}

/** Minutes worked, as "8 h 05 m". */
export const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} m`
