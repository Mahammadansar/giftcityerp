import type {
  ArtworkStatus,
  Customer,
  Db,
  Delivery,
  ItemStage,
  LineDraft,
  Order,
  OrderStage,
  PayState,
  QcCheck,
  QcFlag,
  Quotation,
  Role,
  User,
} from "./types.ts"

export const DB_VERSION = 2

export const COMPANY = {
  name: "Gift City",
  legal: "Gift City W.L.L.",
  line: "Corporate gifts · Doha, Qatar",
  address: "Building 18, Al Sadd Street, Doha, Qatar",
  phone: "+974 4442 1900",
  email: "hello@giftcity.qa",
  cr: "CR 184422",
}

export const CATALOG: LineDraft[] = [
  { category: "Drinkware", name: "Ceramic mug", qty: 100, unitPrice: 18, unitCost: 8, technique: "Pad printing" },
  { category: "Writing", name: "Metal pen", qty: 100, unitPrice: 10, unitCost: 4, technique: "Engraving" },
  { category: "Packaging", name: "Gift box", qty: 50, unitPrice: 45, unitCost: 18, technique: "Assembly" },
  { category: "Stationery", name: "Hardcover notebook", qty: 50, unitPrice: 22, unitCost: 9, technique: "Foil stamping" },
  { category: "Leather", name: "Leather folder", qty: 20, unitPrice: 85, unitCost: 40, technique: "Debossing" },
  { category: "Awards", name: "Crystal award", qty: 10, unitPrice: 180, unitCost: 70, technique: "Engraving" },
  { category: "Apparel", name: "Embroidered polo", qty: 50, unitPrice: 65, unitCost: 28, technique: "Embroidery" },
  { category: "Tech", name: "Power bank", qty: 25, unitPrice: 55, unitCost: 30, technique: "Pad printing" },
  { category: "Hampers", name: "Date hamper", qty: 20, unitPrice: 120, unitCost: 55, technique: "Assembly" },
  { category: "Bags", name: "Canvas tote", qty: 100, unitPrice: 18, unitCost: 7, technique: "Screen printing" },
]

export const AREAS = [
  "West Bay",
  "Al Sadd",
  "Msheireb",
  "Lusail",
  "The Pearl",
  "Katara",
  "Aspire Zone",
  "Corniche",
  "Old Airport",
  "Al Wakrah",
  "Industrial Area",
]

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

export const STAGE_LABEL: Record<OrderStage, string> = {
  confirmed: "Confirmed",
  design: "Design",
  artwork_approved: "Artwork approved",
  materials: "Materials",
  production: "In production",
  qc: "Quality check",
  packing: "Packing",
  ready: "Ready for delivery",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
}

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

export const ROLE_LABEL: Record<Role, string> = {
  ceo: "CEO / Owner",
  admin: "Admin",
  sales_manager: "Sales Manager",
  sales_executive: "Sales Executive",
  accountant: "Accountant",
  production_manager: "Production Manager",
  designer: "Designer",
  production_staff: "Production Staff",
  delivery: "Delivery Staff",
  store_manager: "Store Manager",
  customer: "Customer",
}

export const QC_ITEMS: { key: QcFlag; label: string }[] = [
  { key: "design", label: "Correct design" },
  { key: "quantity", label: "Correct quantity" },
  { key: "logo", label: "Correct logo placement" },
  { key: "print", label: "Printing quality" },
  { key: "damage", label: "No product damage" },
  { key: "packaging", label: "Packaging check" },
]

const MANUFACTURING = new Set(["Embroidery", "Assembly", "Engraving", "Debossing"])

export function todayISO(now = new Date()) {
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

export function qar(value: number) {
  const rounded = Math.round(value)
  const abs = Math.abs(rounded).toLocaleString("en-US")
  return rounded < 0 ? `−QAR ${abs}` : `QAR ${abs}`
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

export function nextNumberedId(existing: string[], prefix: string, year = Number(todayISO().slice(0, 4))) {
  const matcher = new RegExp(`^${prefix}-${year}-(\\d+)$`)
  let max = 0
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

export function doneQc(on = ""): QcCheck {
  return {
    design: true,
    quantity: true,
    logo: true,
    print: true,
    damage: true,
    packaging: true,
    approvedBy: "Khalid Al-Mannai",
    approvedAt: on,
  }
}

export function qcPassed(qc: QcCheck) {
  return qc.design && qc.quantity && qc.logo && qc.print && qc.damage && qc.packaging
}

export function orderMoney(order: Order) {
  const gross = order.items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0)
  const net = Math.max(0, gross - order.discount)
  const vat = net * (order.vatRate / 100)
  const total = net + vat
  const cost = order.items.reduce((sum, item) => sum + item.qty * item.unitCost, 0)
  return { gross, net, vat, total, cost, profit: total - cost }
}

export function quoteMoney(quote: Quotation) {
  const gross = quote.items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0)
  const net = Math.max(0, gross - quote.discount)
  return { gross, net, total: net }
}

export function collected(db: Db, orderId: string) {
  return db.payments.filter((payment) => payment.orderId === orderId).reduce((sum, payment) => sum + payment.amount, 0)
}

export function pendingOf(db: Db, order: Order) {
  return Math.max(0, orderMoney(order).total - collected(db, order.id))
}

export function payState(db: Db, order: Order): PayState {
  const paid = collected(db, order.id)
  const total = orderMoney(order).total
  if (paid <= 0) return "unpaid"
  if (paid + 0.5 >= total) return "paid"
  return "partial"
}

export function payLabel(state: PayState) {
  if (state === "paid") return "Fully paid"
  if (state === "partial") return "Partially paid"
  return "Unpaid"
}

export function isOverdue(order: Order, today = todayISO()) {
  return order.stage !== "delivered" && order.deliveryDate < today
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

export function nextActionLabel(stage: OrderStage) {
  switch (stage) {
    case "confirmed":
      return "Send to production"
    case "design":
      return "Mark artwork approved"
    case "artwork_approved":
      return "Allocate materials"
    case "materials":
      return "Start production"
    case "production":
      return "Send to quality check"
    case "qc":
      return "Release to packing"
    case "packing":
      return "Mark ready for delivery"
    case "ready":
      return "Dispatch"
    case "out_for_delivery":
      return "Confirm delivered"
    default:
      return "Delivered"
  }
}

export function machineStage(technique: string): ItemStage {
  return MANUFACTURING.has(technique) ? "manufacturing" : "printing"
}

export function canOffice(role: Role) {
  return ["ceo", "admin", "sales_manager", "sales_executive", "accountant", "store_manager"].includes(role)
}

export function canStock(role: Role) {
  return role === "ceo" || role === "admin" || role === "store_manager" || role === "accountant"
}

export function canBuy(role: Role) {
  return role === "ceo" || role === "admin" || role === "store_manager"
}

export function canExpense(role: Role) {
  return role === "ceo" || role === "admin" || role === "accountant"
}

export function canProduction(role: Role) {
  return ["ceo", "admin", "production_manager", "designer", "production_staff", "delivery"].includes(role)
}

export function canSell(role: Role) {
  return role === "ceo" || role === "admin" || role === "sales_manager" || role === "sales_executive"
}

export function canRecordPayment(role: Role) {
  return canSell(role) || role === "accountant"
}

export function canReport(role: Role) {
  return role === "ceo" || role === "admin" || role === "sales_manager" || role === "accountant"
}

export function canSeePrices(role: Role) {
  return canOffice(role) || role === "production_manager"
}

export function canQc(role: Role) {
  return role === "ceo" || role === "admin" || role === "production_manager"
}

export function canDeliver(role: Role) {
  return role === "ceo" || role === "admin" || role === "production_manager" || role === "delivery"
}

export function canAdvance(role: Role, stage: OrderStage) {
  const desk = role === "ceo" || role === "admin" || role === "production_manager"
  const floor = desk || role === "production_staff"
  const design = floor || role === "designer"
  const sales = canSell(role) || desk
  const van = desk || role === "delivery"
  if (stage === "confirmed") return sales
  if (stage === "design") return design
  if (stage === "artwork_approved") return desk || role === "designer"
  if (stage === "materials" || stage === "production" || stage === "packing") return floor
  if (stage === "qc") return desk
  if (stage === "ready" || stage === "out_for_delivery") return van
  return false
}

export function homeFor(user: User) {
  if (user.role === "customer") return "/portal"
  if (user.role === "store_manager") return "/office/stock"
  if (user.role === "delivery") return "/production/deliveries"
  if (canOffice(user.role)) return "/office"
  return "/production"
}

export function scopeOrders(db: Db, user: User) {
  if (user.role === "sales_executive") return db.orders.filter((order) => order.salespersonId === user.id)
  return db.orders
}

export function scopeCustomers(db: Db, user: User): Customer[] {
  if (user.role === "sales_executive") return db.customers.filter((customer) => customer.salespersonId === user.id)
  return db.customers
}

export function scopeQuotes(db: Db, user: User) {
  if (user.role === "sales_executive") return db.quotations.filter((quote) => quote.salespersonId === user.id)
  return db.quotations
}

export function scopePayments(db: Db, user: User) {
  if (user.role !== "sales_executive") return db.payments
  const ids = new Set(scopeOrders(db, user).map((order) => order.id))
  return db.payments.filter((payment) => ids.has(payment.orderId))
}

export function salesPeople(db: Db) {
  return db.users.filter((user) => user.role === "sales_manager" || user.role === "sales_executive")
}

export function advanceBlocker(order: Order, db: Db) {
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

export function availableStock(item: { onHand: number; reserved: number }) {
  return item.onHand - item.reserved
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

export interface Notice {
  id: string
  tone: string
  title: string
  detail: string
  href: string
}

export function notices(db: Db, today = todayISO()): Notice[] {
  const rows: Notice[] = []
  for (const order of db.orders) {
    if (isOverdue(order, today)) {
      rows.push({
        id: `late-${order.id}`,
        tone: "bad",
        title: `${order.id} is past the delivery date`,
        detail: `${customerName(db, order.customerId)} · ${STAGE_LABEL[order.stage]}`,
        href: `/office/orders/${order.id}`,
      })
    } else if ((order.artworkStatus === "awaiting" || order.artworkStatus === "in_review") && order.stage !== "delivered") {
      rows.push({
        id: `art-${order.id}`,
        tone: "info",
        title: `${order.id} is waiting on artwork`,
        detail: `${customerName(db, order.customerId)} · ${ARTWORK_LABEL[order.artworkStatus]}`,
        href: `/office/orders/${order.id}`,
      })
    }
    if (order.items.some((item) => item.shortage) && order.stage !== "delivered") {
      rows.push({
        id: `short-${order.id}`,
        tone: "warn",
        title: `${order.id} is short on materials`,
        detail: order.items.find((item) => item.shortage)?.shortage ?? "Stock is short",
        href: `/office/stock`,
      })
    }
  }
  for (const stock of db.stocks ?? []) {
    const free = availableStock(stock)
    if (free < 0 || stock.onHand <= stock.reorderLevel) {
      rows.push({
        id: `stk-${stock.id}`,
        tone: free < 0 ? "bad" : "warn",
        title: `${stock.name} needs a purchase`,
        detail: `${stock.onHand} ${stock.unit} on hand · ${stock.reserved} reserved · reorder at ${stock.reorderLevel}`,
        href: "/office/purchases",
      })
    }
  }
  const openTasks = (db.tasks ?? []).filter((task) => task.status !== "done" && task.due < today)
  for (const task of openTasks) {
    rows.push({
      id: `task-${task.id}`,
      tone: "warn",
      title: task.title,
      detail: `Due ${formatDate(task.due)} · ${personName(db, task.assigneeId)}`,
      href: "/office/tasks",
    })
  }
  return rows
}

export function businessBrief(db: Db, today = todayISO()) {
  const month = today.slice(0, 7)
  const opened = db.orders.filter((order) => order.createdAt === today)
  const collectedToday = db.payments.filter((payment) => payment.date === today).reduce((sum, payment) => sum + payment.amount, 0)
  const done = db.orders.filter((order) => order.deliveredOn === today)
  const late = db.orders.filter((order) => isOverdue(order, today))
  const monthOrders = db.orders.filter((order) => order.createdAt.startsWith(month))
  const margin = monthOrders.reduce((sum, order) => sum + orderMoney(order).profit, 0)
  const from = `${month}-01`
  const spent = operatingExpenses(db, from, today)
  const owed = db.orders.reduce((sum, order) => sum + pendingOf(db, order), 0)
  const short = (db.stocks ?? []).filter((stock) => availableStock(stock) < 0)
  const lines = [
    `Gift City opened ${opened.length} order${opened.length === 1 ? "" : "s"} today and collected ${qar(collectedToday)}. ${done.length} order${done.length === 1 ? "" : "s"} ${done.length === 1 ? "was" : "were"} delivered.`,
    late.length
      ? `${late.length} order${late.length === 1 ? " is" : "s are"} past the delivery date. The oldest pressure is ${late.slice().sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate))[0]?.id ?? "an open job"}.`
      : "Nothing is past its delivery date.",
    `Customers still owe ${qar(owed)}. This month's orders carry about ${qar(margin)} of margin after item cost, and the workshop has spent ${qar(spent)} on delivery, production, and overhead.`,
    short.length
      ? `${short.map((stock) => stock.name).join(" and ")} cannot cover what is already promised. Receive the open purchase, or the floor will stay short.`
      : "Promised materials are covered by what is on the shelf.",
  ]
  return lines
}

export function deliveryOf(db: Db, orderId: string): Delivery | undefined {
  const active = activeDelivery(db, orderId)
  if (active) return active
  return db.deliveries.find((delivery) => delivery.orderId === orderId)
}
