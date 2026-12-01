import {
  activeDelivery,
  advanceBlocker,
  can,
  canAdvance,
  covers,
  isOwnOnly,
  collected,
  formatDate,
  doneQc,
  emptyQc,
  machineStage,
  nextNumberedId,
  newReservations,
  nextStage,
  orderMoney,
  payState,
  pendingOf,
  qcPassed,
  formatMoney,
  shiftDate,
  todayISO,
  uid,
} from "./domain.ts"
import type {
  Activity,
  ArtworkStatus,
  Customer,
  Db,
  Delivery,
  ItemStage,
  LineDraft,
  Order,
  OrderStage,
  PayMethod,
  QcFlag,
  ExpenseCategory,
  QuoteStatus,
  Reservation,
  StockMove,
  Task,
  User,
} from "./types.ts"

export type Mutation = { db: Db } | { error: string }

export interface OrderInput {
  customerId: string
  salespersonId: string
  deliveryDate: string
  discount: number
  vatRate: number
  instructions: string
  address: string
  productionTeam: string
  items: LineDraft[]
}

export interface CustomerInput {
  company: string
  contact: string
  phone: string
  email: string
  address: string
  sector: string
  salespersonId: string
}

export interface QuoteInput {
  customerId: string
  salespersonId: string
  validUntil: string
  discount: number
  notes: string
  items: LineDraft[]
}

export interface PaymentInput {
  orderId: string
  amount: number
  method: PayMethod
  note: string
  date: string
}

export interface DeliveryInput {
  orderId: string
  driver: string
  contact: string
  phone: string
  packages: number
  area: string
  scheduledDate: string
  proofNote: string
  signature: string
  proofPhoto: string
}

function act(db: Db, user: User, entityId: string, message: string): Db {
  const entry: Activity = {
    id: uid("act"),
    at: new Date().toISOString(),
    actor: user.name,
    message,
    entityId,
  }
  return { ...db, activities: [entry, ...db.activities].slice(0, 240) }
}

const today = (db: Db) => todayISO(new Date(), db.settings.timezone)
const cash = (db: Db, value: number) => formatMoney(value, db.settings.currency)
const stageName = (db: Db, stage: OrderStage) => db.settings.stages[stage].label

function replaceOrder(db: Db, order: Order) {
  return { ...db, orders: db.orders.map((row) => (row.id === order.id ? order : row)) }
}

// ---- materials follow orders ----

/** Quantities added up by material. */
function byMaterial(rows: Pick<Reservation, "stockId" | "qty">[]) {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.stockId, (totals.get(row.stockId) ?? 0) + row.qty)
  return totals
}

/** As in "500 pcs Ceramic mug blank and 200 pcs Gift box board". */
function materialList(db: Db, rows: Pick<Reservation, "stockId" | "qty">[]) {
  const parts = [...byMaterial(rows)].map(([id, qty]) => {
    const stock = db.stocks.find((item) => item.id === id)
    return `${qty} ${stock?.unit ?? ""} ${stock?.name ?? "material"}`
  })
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "")
}

/** Holds what the bills of materials call for, on those lines of these orders that hold nothing yet. */
function holdMaterials(db: Db, user: User, orders: Order[], productId?: string): Db {
  const rows = newReservations(db, orders, productId)
  let next: Db = { ...db, reservations: [...db.reservations, ...rows] }
  for (const order of orders) {
    const held = rows.filter((row) => row.orderId === order.id)
    if (held.length) next = act(next, user, order.id, `Reserved ${materialList(next, held)} for ${order.id}.`)
  }
  return next
}

/** Takes an order's reservations from one state to another, moving stock on or off the shelf to match. */
function moveMaterials(db: Db, user: User, order: Order, from: Reservation["status"], to: Reservation["status"]): Db {
  const rows = db.reservations.filter((row) => row.orderId === order.id && row.status === from)
  if (!rows.length) return db
  const reservations = db.reservations.map((row) => (rows.includes(row) ? { ...row, status: to } : row))
  const kind = to === "used" ? "used" : from === "used" ? "returned" : null
  const amounts = byMaterial(rows)
  const change = kind === "used" ? -1 : kind === "returned" ? 1 : 0
  const stocks = db.stocks.map((item) => (change && amounts.has(item.id) ? { ...item, onHand: item.onHand + change * amounts.get(item.id)! } : item))
  const moves: StockMove[] = kind
    ? [...amounts].map(([stockId, qty]) => ({
        id: uid("mov"), stockId, date: today(db), kind, qty, actor: user.name, orderId: order.id, purchaseId: "",
        note: kind === "used" ? `Used on ${order.id}` : `Returned from ${order.id}`,
      }))
    : []
  const list = materialList(db, rows)
  const message =
    kind === "used" ? `Used ${list} on ${order.id}.`
    : kind === "returned" ? `Returned ${list} from ${order.id} to stock.`
    : `Released ${list} held for ${order.id}.`
  return act({ ...db, reservations, stocks, moves: [...moves, ...db.moves] }, user, order.id, message)
}

/**
 * Keeps materials in step with what happened to orders between two sets of books: a new order holds
 * its materials, delivery uses them up, leaving Delivered puts them back, and cancelling releases
 * them. Every rule that creates, delivers, or cancels an order ends here.
 */
function settleStock(before: Db, after: Db, user: User): Db {
  let db = after
  for (const order of after.orders) {
    const was = before.orders.find((row) => row.id === order.id)
    if (was === order) continue
    if (!was) db = holdMaterials(db, user, [order])
    else if (was.stage !== "delivered" && order.stage === "delivered") db = moveMaterials(db, user, order, "held", "used")
    else if (was.stage === "delivered" && order.stage !== "delivered") db = moveMaterials(db, user, order, "used", "held")
    else if (!was.cancelledAt && order.cancelledAt) db = moveMaterials(db, user, order, "held", "released")
  }
  return db
}

function ownCustomer(db: Db, user: User, customerId: string, permission: "orders.create" | "quotations.manage" | "quotations.convert"): Customer | string {
  const customer = db.customers.find((row) => row.id === customerId)
  if (!customer) return "Choose a customer."
  if (!covers(user, permission, customer.salespersonId)) {
    return "That customer is on another salesperson's book."
  }
  return customer
}

function cleanLines(items: LineDraft[]): LineDraft[] | string {
  const lines = items
    .map((item) => ({
      ...item,
      name: item.name.trim(),
      category: item.category.trim() || "General",
      technique: item.technique.trim() || "Customization",
      qty: Number(item.qty),
      unitPrice: Number(item.unitPrice),
      unitCost: Number(item.unitCost),
    }))
    .filter((item) => item.name)
  if (!lines.length) return "Add at least one product."
  if (lines.some((item) => !Number.isFinite(item.qty) || item.qty <= 0)) return "Every product needs a quantity."
  if (lines.some((item) => !Number.isFinite(item.unitPrice) || item.unitPrice < 0)) return "Check the unit prices."
  return lines
}

export function addCustomer(db: Db, user: User, input: CustomerInput): Mutation {
  if (!can(user, "customers.create")) return { error: "Your role cannot add customers." }
  const company = input.company.trim()
  const contact = input.contact.trim()
  const phone = input.phone.trim()
  if (!company || !contact || !phone) return { error: "Company, contact, and phone are required." }
  const salespersonId = isOwnOnly(user, "customers.create") ? user.id : input.salespersonId || user.id
  const customer = {
    id: uid("cus"),
    company,
    contact,
    phone,
    email: input.email.trim(),
    address: input.address.trim(),
    sector: input.sector.trim() || "Corporate",
    salespersonId,
  }
  return { db: act({ ...db, customers: [customer, ...db.customers] }, user, customer.id, `Added customer ${company}.`) }
}

export function addQuotation(db: Db, user: User, input: QuoteInput): Mutation {
  if (!can(user, "quotations.manage")) return { error: "Your role cannot write quotations." }
  const owned = ownCustomer(db, user, input.customerId, "quotations.manage")
  if (typeof owned === "string") return { error: owned }
  const cleaned = cleanLines(input.items)
  if (typeof cleaned === "string") return { error: cleaned }
  const quote = {
    id: nextNumberedId(db, db.quotations.map((row) => row.id), db.settings.quotePrefix),
    customerId: owned.id,
    salespersonId: isOwnOnly(user, "quotations.manage") ? user.id : input.salespersonId || user.id,
    createdAt: today(db),
    validUntil: input.validUntil || shiftDate(14, today(db)),
    status: "draft" as const,
    items: cleaned,
    discount: Math.max(0, Number(input.discount) || 0),
    notes: input.notes.trim(),
    orderId: "",
  }
  return { db: act({ ...db, quotations: [quote, ...db.quotations] }, user, quote.id, `Drafted quotation ${quote.id} for ${owned.company}.`) }
}

export function setQuoteStatus(db: Db, user: User, quoteId: string, status: QuoteStatus): Mutation {
  if (!can(user, "quotations.manage")) return { error: "Your role cannot update quotations." }
  if (status === "converted") return { error: "Convert the quotation into an order instead." }
  const quote = db.quotations.find((row) => row.id === quoteId)
  if (!quote) return { error: "Quotation not found." }
  if (quote.status === "converted") return { error: "This quotation is already an order." }
  const owned = ownCustomer(db, user, quote.customerId, "quotations.manage")
  if (typeof owned === "string") return { error: owned }
  const next = { ...db, quotations: db.quotations.map((row) => (row.id === quoteId ? { ...row, status } : row)) }
  return { db: act(next, user, quoteId, `Quotation ${quoteId} marked ${status}.`) }
}

export function convertQuotation(db: Db, user: User, quoteId: string): Mutation {
  if (!can(user, "quotations.convert")) return { error: "Your role cannot convert quotations." }
  const quote = db.quotations.find((row) => row.id === quoteId)
  if (!quote) return { error: "Quotation not found." }
  if (quote.status === "converted") return { error: "This quotation is already an order." }
  if (quote.status !== "approved") return { error: "Approve the quotation before it becomes an order." }
  const owned = ownCustomer(db, user, quote.customerId, "quotations.convert")
  if (typeof owned === "string") return { error: owned }
  const orderId = nextNumberedId(db, db.orders.map((row) => row.id), db.settings.orderPrefix)
  const order: Order = {
    id: orderId,
    customerId: quote.customerId,
    salespersonId: quote.salespersonId,
    createdAt: today(db),
    deliveryDate: shiftDate(14, today(db)),
    deliveredOn: "",
    stage: "design",
    items: quote.items.map((item) => ({ ...item, id: uid("li"), stage: "design", shortage: "" })),
    discount: quote.discount,
    vatRate: db.settings.vatRate,
    instructions: quote.notes,
    address: owned.address,
    artworkStatus: "awaiting",
    artworkNote: "",
    productionTeam: db.settings.quoteTeam,
    qc: emptyQc(),
    quotationId: quote.id,
  }
  const quotations = db.quotations.map((row) => (row.id === quote.id ? { ...row, status: "converted" as const, orderId } : row))
  const next = { ...db, orders: [order, ...db.orders], quotations }
  return { db: act(settleStock(db, next, user), user, order.id, `Converted ${quote.id} into order ${order.id}.`) }
}

export function addOrder(db: Db, user: User, input: OrderInput): Mutation {
  if (!can(user, "orders.create")) return { error: "Your role cannot open orders." }
  const owned = ownCustomer(db, user, input.customerId, "orders.create")
  if (typeof owned === "string") return { error: owned }
  const cleaned = cleanLines(input.items)
  if (typeof cleaned === "string") return { error: cleaned }
  if (cleaned.some((item) => item.productId && !db.products.some((product) => product.id === item.productId))) return { error: "Choose a product from the catalog, or type the product's name." }
  if (!input.deliveryDate) return { error: "Choose a delivery date." }
  const order: Order = {
    id: nextNumberedId(db, db.orders.map((row) => row.id), db.settings.orderPrefix),
    customerId: owned.id,
    salespersonId: isOwnOnly(user, "orders.create") ? user.id : input.salespersonId || user.id,
    createdAt: today(db),
    deliveryDate: input.deliveryDate,
    deliveredOn: "",
    stage: "confirmed",
    items: cleaned.map((item) => ({ ...item, id: uid("li"), stage: "pending", shortage: "" })),
    discount: Math.max(0, Number(input.discount) || 0),
    vatRate: Math.max(0, Number(input.vatRate) || 0),
    instructions: input.instructions.trim(),
    address: input.address.trim() || owned.address,
    artworkStatus: "awaiting",
    artworkNote: "",
    productionTeam: input.productionTeam.trim() || "Unassigned",
    qc: emptyQc(),
    quotationId: "",
  }
  return { db: act(settleStock(db, { ...db, orders: [order, ...db.orders] }, user), user, order.id, `Opened order ${order.id} for ${owned.company}.`) }
}

export type OrderDetails = Partial<Pick<Order, "deliveryDate" | "discount" | "vatRate" | "instructions" | "address" | "productionTeam">>

const DETAIL_LABEL: Record<keyof OrderDetails, string> = {
  deliveryDate: "delivery date",
  discount: "discount",
  vatRate: "VAT rate",
  instructions: "instructions",
  address: "address",
  productionTeam: "production team",
}

export function updateOrderDetails(db: Db, user: User, orderId: string, input: OrderDetails): Mutation {
  if (!can(user, "orders.edit")) return { error: "Your role cannot edit order details." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (!covers(user, "orders.edit", order.salespersonId)) return { error: "This order is not on your book." }
  if (order.stage === "delivered") return { error: "This order is delivered, so its details can no longer change." }
  const updated: Order = { ...order, ...input }
  updated.instructions = updated.instructions.trim()
  updated.address = updated.address.trim()
  updated.productionTeam = updated.productionTeam.trim() || "Unassigned"
  if (!updated.deliveryDate) return { error: "Choose a delivery date." }
  if (!updated.address) return { error: "Enter the delivery address." }
  const changes = (Object.keys(DETAIL_LABEL) as (keyof OrderDetails)[]).filter((key) => updated[key] !== order[key])
  if (!changes.length) return { db }
  if (changes.includes("discount") || changes.includes("vatRate")) {
    const money = orderMoney(updated)
    if (updated.discount > money.gross) return { error: "The discount cannot be more than the value of the products." }
    const paid = collected(db, order.id)
    if (money.total < paid) return { error: `${cash(db, paid)} is already collected, so the total cannot drop below that.` }
  }
  // Long text is named in the log, short values are shown before and after.
  const summary = changes.map((key) => (key === "instructions" || key === "address" ? DETAIL_LABEL[key] : `${DETAIL_LABEL[key]} from ${order[key]} to ${updated[key]}`)).join(", ")
  return { db: act(replaceOrder(db, updated), user, order.id, `Changed ${summary} on ${order.id}.`) }
}

export function addPayment(db: Db, user: User, input: PaymentInput): Mutation {
  if (!can(user, "payments.record")) return { error: "Your role cannot record payments." }
  const order = db.orders.find((row) => row.id === input.orderId)
  if (!order) return { error: "Order not found." }
  if (!covers(user, "payments.record", order.salespersonId)) return { error: "This order is not on your book." }
  if (order.cancelledAt) return { error: "This order is cancelled, so it cannot take a payment." }
  const amount = Number(input.amount)
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter a payment amount." }
  const due = pendingOf(db, order)
  if (!db.settings.paymentMethods.includes(input.method)) return { error: "Choose a payment method." }
  if (amount > due) return { error: `The pending balance is ${cash(db, due)}.` }
  const date = input.date || today(db)
  if (date > today(db)) return { error: "The payment date cannot be in the future." }
  const payment = {
    id: uid("pay"),
    orderId: order.id,
    amount,
    date,
    method: input.method,
    note: input.note.trim(),
    recordedBy: user.name,
  }
  const next = { ...db, payments: [payment, ...db.payments] }
  const state = payState(next, order)
  const label = state === "paid" ? "fully paid" : "partially paid"
  return { db: act(next, user, order.id, `Recorded ${cash(db, amount)} by ${input.method}. Order is ${label}.`) }
}

export function voidPayment(db: Db, user: User, orderId: string, paymentId: string, reason: string): Mutation {
  if (!can(user, "payments.void")) return { error: "Your role cannot void payments." }
  const payment = db.payments.find((row) => row.id === paymentId && row.orderId === orderId)
  if (!payment) return { error: "Payment not found." }
  if (payment.voidedAt) return { error: "This payment is already void." }
  const why = reason.trim()
  if (!why) return { error: "Give a reason for voiding this payment." }
  const voided = { ...payment, voidedAt: new Date().toISOString(), voidedBy: user.name, voidReason: why }
  const next = { ...db, payments: db.payments.map((row) => (row.id === payment.id ? voided : row)) }
  return { db: act(next, user, orderId, `Voided the ${cash(db, payment.amount)} ${payment.method} payment dated ${formatDate(payment.date)} on ${orderId}. Reason: ${why}`) }
}

export function setArtwork(db: Db, user: User, orderId: string, status: ArtworkStatus, note?: string): Mutation {
  const customer = user.kind === "customer"
  if (!can(user, customer ? "artwork.approve" : "artwork.edit")) return { error: "Your role cannot update artwork." }
  if (customer && status !== "approved") return { error: "You can approve the artwork. The studio locks it after that." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (!customer && !covers(user, "artwork.edit", order.salespersonId)) return { error: "This order is not on your book." }
  if (customer && order.customerId !== user.customerId) return { error: "This order belongs to another company." }
  if (customer && (order.artworkStatus === "locked" || order.artworkStatus === "approved")) {
    return { error: "This artwork is already approved." }
  }
  if (status === "locked" && order.artworkStatus !== "approved" && order.artworkStatus !== "locked") {
    return { error: "The customer has to approve the artwork before it is locked." }
  }
  if (!customer && status === "locked" && !can(user, "artwork.lock")) {
    return { error: "The studio locks artwork after the customer approves it." }
  }
  const updated: Order = {
    ...order,
    artworkStatus: status,
    artworkNote: note === undefined ? order.artworkNote : note.trim(),
  }
  return { db: act(replaceOrder(db, updated), user, order.id, `Artwork on ${order.id} is now ${status.replaceAll("_", " ")}.`) }
}

export function setItemStage(db: Db, user: User, orderId: string, itemId: string, stage: ItemStage): Mutation {
  const designs = can(user, "items.stage.design")
  const produces = can(user, "items.stage.production")
  if (!designs && !produces) return { error: "Your role cannot update product progress." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  const inDesign = stage === "design" || stage === "pending"
  if (!inDesign && !produces) return { error: "Designers hand the line back once it leaves the studio." }
  if (inDesign && !designs) return { error: "Your role cannot update product progress." }
  const item = order.items.find((row) => row.id === itemId)
  if (!item) return { error: "Product line not found." }
  const updated: Order = { ...order, items: order.items.map((row) => (row.id === itemId ? { ...row, stage } : row)) }
  return { db: act(replaceOrder(db, updated), user, order.id, `${item.name} on ${order.id} moved to ${stage}.`) }
}

export function toggleQc(db: Db, user: User, orderId: string, flag: QcFlag): Mutation {
  if (!can(user, "qc.sign")) return { error: "A production supervisor has to sign the quality check." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  const qc = { ...order.qc, [flag]: !order.qc[flag] }
  if (qcPassed(qc)) {
    qc.approvedBy = user.name
    qc.approvedAt = today(db)
  } else {
    qc.approvedBy = ""
    qc.approvedAt = ""
  }
  return { db: act(replaceOrder(db, { ...order, qc }), user, order.id, `Updated the quality checklist on ${order.id}.`) }
}

export function advanceOrder(db: Db, user: User, orderId: string): Mutation {
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (!canAdvance(user, order.stage) && order.stage !== "delivered") return { error: "Your role cannot move this stage." }
  const blocker = advanceBlocker(order, db)
  if (blocker) return { error: blocker }
  const upcoming = nextStage(order.stage)
  if (!upcoming) return { error: "This order is already delivered." }
  let items = order.items
  if (upcoming === "production") {
    items = items.map((item) => (item.stage === "pending" || item.stage === "design" ? { ...item, stage: machineStage(item.technique, db.settings.manufacturingTechniques) } : item))
  }
  if (upcoming === "packing") {
    items = items.map((item) => (item.stage === "ready" ? item : { ...item, stage: "packing" }))
  }
  if (upcoming === "ready" || upcoming === "out_for_delivery" || upcoming === "delivered") {
    items = items.map((item) => ({ ...item, stage: "ready" as const }))
  }
  let artworkStatus = order.artworkStatus
  if (upcoming === "artwork_approved" && artworkStatus !== "locked") artworkStatus = "approved"
  if (upcoming === "materials") artworkStatus = "locked"
  const updated: Order = {
    ...order,
    stage: upcoming,
    items,
    artworkStatus,
    deliveredOn: upcoming === "delivered" ? today(db) : order.deliveredOn,
    qc: upcoming === "packing" && !qcPassed(order.qc) ? order.qc : order.qc,
  }
  let deliveries = db.deliveries
  if (upcoming === "out_for_delivery") {
    deliveries = deliveries.map((delivery) => (delivery.orderId === order.id && delivery.status !== "delivered" ? { ...delivery, status: "out" } : delivery))
  }
  if (upcoming === "delivered") {
    deliveries = deliveries.map((delivery) =>
      delivery.orderId === order.id && delivery.status !== "delivered"
        ? { ...delivery, status: "delivered", deliveredAt: new Date().toISOString() }
        : delivery,
    )
  }
  const from = stageName(db, order.stage)
  const to = stageName(db, upcoming)
  return { db: act(settleStock(db, { ...replaceOrder(db, updated), deliveries }, user), user, order.id, `${order.id} moved from ${from} to ${to}.`) }
}

export function overrideStage(db: Db, user: User, orderId: string, stage: OrderStage): Mutation {
  if (!can(user, "orders.override")) return { error: "Only the owner or admin can jump a stage." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  const updated: Order = {
    ...order,
    stage,
    deliveredOn: stage === "delivered" ? order.deliveredOn || today(db) : "",
    qc: stage === "delivered" || stage === "ready" ? doneQc(today(db), user.name) : order.qc,
  }
  return { db: act(settleStock(db, replaceOrder(db, updated), user), user, order.id, `Stage on ${order.id} set to ${stageName(db, stage)}.`) }
}

export function cancelOrder(db: Db, user: User, orderId: string, reason: string): Mutation {
  if (!can(user, "orders.cancel")) return { error: "Your role cannot cancel orders." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (order.cancelledAt) return { error: "This order is already cancelled." }
  if (order.stage === "delivered") return { error: "A delivered order cannot be cancelled." }
  const why = reason.trim()
  if (!why) return { error: "Give a reason for cancelling this order." }
  // Refunds are not recorded yet, so money received must stay with a live order.
  if (db.payments.some((payment) => payment.orderId === order.id && !payment.voidedAt)) return { error: "This order has payments, so it cannot be cancelled." }
  const updated: Order = { ...order, cancelledAt: new Date().toISOString(), cancelledBy: user.name, cancelReason: why }
  return { db: act(settleStock(db, replaceOrder(db, updated), user), user, order.id, `Cancelled ${order.id}. Reason: ${why}`) }
}

export function saveDelivery(db: Db, user: User, input: DeliveryInput): Mutation {
  if (!can(user, "delivery.manage")) return { error: "Your role cannot schedule deliveries." }
  const order = db.orders.find((row) => row.id === input.orderId)
  if (!order) return { error: "Order not found." }
  if (!input.driver.trim()) return { error: "Enter the driver." }
  if (!Number.isFinite(input.packages) || input.packages <= 0) return { error: "Enter the number of packages." }
  const current = activeDelivery(db, order.id)
  const record: Delivery = {
    id: current?.id ?? uid("dlv"),
    orderId: order.id,
    driver: input.driver.trim(),
    contact: input.contact.trim(),
    phone: input.phone.trim(),
    packages: Math.round(input.packages),
    area: input.area.trim(),
    scheduledDate: input.scheduledDate || order.deliveryDate,
    status: current?.status === "out" ? "out" : "scheduled",
    deliveredAt: "",
    proofNote: input.proofNote.trim(),
    signature: input.signature.trim(),
    proofPhoto: input.proofPhoto,
  }
  const deliveries = current ? db.deliveries.map((delivery) => (delivery.id === current.id ? record : delivery)) : [record, ...db.deliveries]
  return { db: act({ ...db, deliveries }, user, order.id, `Delivery for ${order.id} assigned to ${record.driver}.`) }
}

export function confirmDelivery(db: Db, user: User, input: DeliveryInput): Mutation {
  if (!can(user, "delivery.manage")) return { error: "Your role cannot confirm delivery." }
  const order = db.orders.find((row) => row.id === input.orderId)
  if (!order) return { error: "Order not found." }
  if (order.cancelledAt) return { error: "This order is cancelled and cannot be delivered." }
  if (order.stage !== "ready" && order.stage !== "out_for_delivery") {
    return { error: "The order has to be ready before it can be delivered." }
  }
  if (!input.driver.trim()) return { error: "Assign a driver." }
  if (!input.proofNote.trim() && !input.signature.trim()) return { error: "Add a receiver note or a signature name." }
  const current = activeDelivery(db, order.id)
  const record: Delivery = {
    id: current?.id ?? uid("dlv"),
    orderId: order.id,
    driver: input.driver.trim(),
    contact: input.contact.trim(),
    phone: input.phone.trim(),
    packages: Math.max(1, Math.round(Number(input.packages) || 1)),
    area: input.area.trim(),
    scheduledDate: input.scheduledDate || today(db),
    status: "delivered",
    deliveredAt: new Date().toISOString(),
    proofNote: input.proofNote.trim(),
    signature: input.signature.trim(),
    proofPhoto: input.proofPhoto,
  }
  const deliveries = current ? db.deliveries.map((delivery) => (delivery.id === current.id ? record : delivery)) : [record, ...db.deliveries]
  const updated: Order = { ...order, stage: "delivered", deliveredOn: today(db), items: order.items.map((item) => ({ ...item, stage: "ready" })) }
  return { db: act(settleStock(db, { ...replaceOrder(db, updated), deliveries }, user), user, order.id, `${order.id} delivered by ${record.driver}.`) }
}

export function addExpense(db: Db, user: User, input: { category: ExpenseCategory; amount: number; date: string; note: string; orderId: string }): Mutation {
  if (!can(user, "expenses.record")) return { error: "Your role cannot record expenses." }
  if (input.category === "supplier") return { error: "Supplier invoices are recorded when a purchase is received." }
  const amount = Number(input.amount)
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter the amount." }
  if (input.orderId && !db.orders.some((order) => order.id === input.orderId)) return { error: "That order does not exist." }
  const expense = {
    id: uid("exp"),
    date: input.date || today(db),
    category: input.category,
    amount,
    note: input.note.trim(),
    orderId: input.orderId.trim(),
    supplierId: "",
    purchaseId: "",
    recordedBy: user.name,
  }
  return { db: act({ ...db, expenses: [expense, ...db.expenses] }, user, expense.orderId || expense.id, `Recorded ${cash(db, amount)} ${input.category} expense.`) }
}

export function addTask(db: Db, user: User, input: { title: string; assigneeId: string; orderId: string; due: string }): Mutation {
  if (!can(user, "tasks.create")) return { error: "Your role cannot assign workshop tasks." }
  const title = input.title.trim()
  if (!title) return { error: "Describe the task." }
  if (!db.users.some((row) => row.id === input.assigneeId)) return { error: "Choose who will do it." }
  const task: Task = {
    id: uid("task"),
    title,
    assigneeId: input.assigneeId,
    orderId: input.orderId.trim(),
    due: input.due || today(db),
    status: "open",
    createdAt: today(db),
  }
  return { db: act({ ...db, tasks: [task, ...db.tasks] }, user, task.orderId || task.id, `Assigned “${title}”.`) }
}

export function setTaskStatus(db: Db, user: User, taskId: string, status: Task["status"]): Mutation {
  const task = db.tasks.find((row) => row.id === taskId)
  if (!task) return { error: "Task not found." }
  if (!covers(user, "tasks.update", task.assigneeId)) return { error: "Only the assignee or a manager can update this task." }
  const tasks = db.tasks.map((row) => (row.id === taskId ? { ...row, status } : row))
  return { db: act({ ...db, tasks }, user, task.orderId || task.id, `${task.title} is ${status}.`) }
}
