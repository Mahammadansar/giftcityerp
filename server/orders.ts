// Orders API, backed by the SQLite tables. Business rules come from src/domain.ts and src/mutations.ts.
import express, { Router, type Response } from "express"
import {
  advanceBlocker,
  chargeAmount,
  chargeTotal,
  collected,
  customerName,
  deliveryOf,
  isOverdue,
  ITEM_STAGES,
  orderMoney,
  payLabel,
  payState,
  pendingOf,
  QC_ITEMS,
  salesPeople,
  STAGES,
  todayISO,
} from "../src/domain.ts"
import {
  addOrder,
  addPayment,
  voidPayment,
  advanceOrder,
  cancelOrder,
  confirmDelivery,
  convertQuotation,
  overrideStage,
  saveDelivery as recordDelivery,
  setArtwork,
  setItemStage,
  toggleQc,
  updateOrderDetails,
  type DeliveryInput,
  type OrderInput,
} from "../src/mutations.ts"
import { can, canAdvance, covers, scopeCustomers, scopeOrders, scopeQuotes, type PermissionKey } from "../src/shared/permissions.ts"
import type { InvoiceView, OrderDetailView, OrderOptions, OrderSummary } from "../src/shared/api.ts"
import type { CompanySettings } from "../src/shared/settings.ts"
import type { ArtworkStatus, Db, Order, Payment, PayState, User } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { apply, changeBooks } from "./change.ts"
import { activityFor, loadBooks } from "./data/books.ts"
import { issueInvoice } from "./data/invoices.ts"
import { queryValue, sendExport, yesNo, type Column } from "./excel.ts"
import { orderMatches, readOrderFilters } from "../src/shared/filters.ts"
import { printedNumber } from "../src/invoice.ts"
import type { TenantData } from "./data/tenant.ts"
import { bool, charges, date, fail, list, money, object, oneOf, percent, Problem, required, text, wholeNumber } from "./validate.ts"

const ARTWORK: readonly ArtworkStatus[] = ["awaiting", "in_review", "approved", "locked"]
const PAY_STATES: readonly PayState[] = ["unpaid", "partial", "paid"]
const DETAIL_KEYS = ["deliveryDate", "discount", "vatRate", "instructions", "address", "productionTeam"] as const

const round = (value: number) => Math.round(value * 100) / 100

/** An order outside the user's scope looks exactly like a missing one. */
function findOrder(db: Db, user: User, id: string) {
  const order = scopeOrders(db, user).find((row) => row.id === id)
  if (!order) throw new Problem(404, "Order not found.")
  return order
}

/** What one order looks like to one user. Money is worked out here from the full books, then removed by role. */
function present(db: Db, user: User, order: Order) {
  const showMoney = can(user, "prices.view")
  const showCost = can(user, "cost.view")
  const sums = orderMoney(order)
  const customer = db.customers.find((row) => row.id === order.customerId)
  const salesperson = db.users.find((row) => row.id === order.salespersonId)
  const { items, charges, discount, vatRate, ...rest } = order
  // Customers see that their order was cancelled, but not why or by whom.
  if (user.kind === "customer") {
    delete rest.cancelledBy
    delete rest.cancelReason
  }
  const money = {
    discount,
    vatRate,
    money: {
      gross: round(sums.gross),
      discount,
      net: round(sums.net),
      vat: round(sums.vat),
      total: round(sums.total),
      paid: round(collected(db, order.id)),
      pending: round(pendingOf(db, order)),
      ...(showCost ? { cost: round(sums.cost), profit: round(sums.profit) } : {}),
    },
    // A cancelled order is neither paid nor owing.
    ...(order.cancelledAt ? {} : { payStatus: payState(db, order) }),
  }
  return {
    ...rest,
    items: items.map(({ unitCost, unitPrice, shortage, ...item }) => ({
      ...item,
      // Stock shortages are an internal note.
      shortage: user.kind === "customer" ? "" : shortage,
      ...(showMoney ? { unitPrice } : {}),
      ...(showCost ? { unitCost } : {}),
    })),
    // A charge is only a price, so someone who may not see prices is not shown it at all.
    charges: showMoney ? charges.map((charge) => ({ ...charge, amount: chargeAmount(charge) })) : [],
    ...(showMoney ? money : {}),
    customer: customer ? { id: customer.id, company: customer.company, contact: customer.contact, phone: customer.phone } : null,
    salesperson: salesperson ? { id: salesperson.id, name: salesperson.name } : null,
  }
}

/** A list row. Only the delivery status goes along, because proof photos are large. */
export function summary(db: Db, user: User, order: Order): OrderSummary {
  const delivery = deliveryOf(db, order.id)
  return { ...present(db, user, order), delivery: delivery ? { status: delivery.status, driver: delivery.driver } : null }
}

/** Customers see that a payment of theirs was voided, but not why or which staff were involved. */
function paymentsFor(db: Db, user: User, orderId: string): Payment[] {
  return db.payments
    .filter((payment) => payment.orderId === orderId)
    .map((payment) => (user.kind === "customer" && payment.voidedAt ? { ...payment, recordedBy: "", voidedBy: undefined, voidReason: undefined } : payment))
}

async function detail(data: TenantData, db: Db, user: User, order: Order): Promise<OrderDetailView> {
  const showMoney = can(user, "prices.view")
  return {
    ...present(db, user, order),
    payments: showMoney ? paymentsFor(db, user, order.id) : [],
    delivery: deliveryOf(db, order.id) ?? null,
    // The activity log names staff and internal steps, so customers do not receive it.
    activity: user.kind === "customer" ? [] : await activityFor(data, order.id, showMoney),
    // Blockers are internal instructions to staff.
    blocker: order.stage === "delivered" || user.kind === "customer" ? "" : advanceBlocker(order, db),
  }
}

/** Changes one order and answers with it as the person now sees it. */
function change(res: Response, work: (db: Db) => { db: Db; orderId: string }) {
  const user = currentUser(res)
  let id = ""
  return changeBooks(
    res,
    (before) => {
      const { db, orderId } = work(before)
      // Cancelling is final, whichever route asks for the next change.
      if (before.orders.find((order) => order.id === orderId)?.cancelledAt) throw new Problem(409, "This order is cancelled and can no longer change.")
      id = orderId
      return db
    },
    (saved) => detail(currentData(res), saved, user, findOrder(saved, user, id)),
  )
}

function readFilters(query: unknown) {
  const q = object(query, "The filters", ["search", "stage", "payment", "from", "to"])
  const filters = {
    search: q.search === undefined ? "" : text(q.search, "search", 100).trim().toLowerCase(),
    stage: q.stage === undefined ? null : oneOf(q.stage, "stage", STAGES),
    payment: q.payment === undefined ? null : oneOf(q.payment, "payment", PAY_STATES),
    from: q.from === undefined ? null : date(q.from, "From date"),
    to: q.to === undefined ? null : date(q.to, "To date"),
  }
  if (filters.from && filters.to && filters.from > filters.to) fail('"from" cannot be after "to".')
  return filters
}

function readNewOrder(body: unknown): Omit<OrderInput, "vatRate"> & { vatRate?: number } {
  const input = object(body, "The order", ["customerId", "salespersonId", "items", "charges", ...DETAIL_KEYS])
  const items = list(input.items, "items").map((value, index) => {
    const label = `Product ${index + 1}`
    const item = object(value, label, ["productId", "name", "category", "qty", "unitPrice", "unitCost", "technique"])
    return {
      productId: text(item.productId ?? "", `${label}`, 100) || undefined,
      name: required(item.name, `${label} name`, 200),
      category: text(item.category ?? "", `${label} category`, 100),
      technique: text(item.technique ?? "", `${label} technique`, 100),
      qty: wholeNumber(item.qty, `${label} quantity`),
      unitPrice: money(item.unitPrice, `${label} unit price`),
      unitCost: money(item.unitCost, `${label} unit cost`),
    }
  })
  const extras = charges(input.charges)
  const discount = money(input.discount ?? 0, "Discount")
  if (discount > items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0) + chargeTotal(extras)) fail("The discount cannot be more than the value of the products and charges.")
  return {
    customerId: required(input.customerId, "Customer", 100, "Choose a customer."),
    salespersonId: text(input.salespersonId ?? "", "Salesperson", 100),
    deliveryDate: date(input.deliveryDate, "Delivery date"),
    discount,
    // Left out means the company's own rate, which is known once its books are loaded.
    vatRate: input.vatRate === undefined ? undefined : percent(input.vatRate, "VAT rate"),
    instructions: text(input.instructions ?? "", "Instructions"),
    address: text(input.address ?? "", "Address", 500),
    productionTeam: text(input.productionTeam ?? "", "Production team", 100),
    items,
    charges: extras,
  }
}

const DELIVERY_KEYS = ["driver", "contact", "phone", "packages", "area", "proofNote", "signature", "proofPhoto"]

function readDelivery(value: unknown, what: string) {
  const d = object(value, what, DELIVERY_KEYS)
  const optional = (key: string, label: string, max?: number) => (d[key] === undefined ? undefined : text(d[key], label, max))
  const proofPhoto = optional("proofPhoto", "Photo", 20_000_000)
  if (proofPhoto && !proofPhoto.startsWith("data:image/")) fail("The proof photo must be an image.")
  return {
    driver: optional("driver", "Driver", 200),
    contact: optional("contact", "Receiver", 200),
    phone: optional("phone", "Phone", 50),
    packages: d.packages === undefined ? undefined : wholeNumber(d.packages, "Packages", 10_000),
    area: optional("area", "Area", 100),
    proofNote: optional("proofNote", "Proof note"),
    signature: optional("signature", "Signature name", 200),
    proofPhoto,
  }
}

/** Fields the request leaves out keep their current value, then fall back to the customer's details. */
function deliveryInput(db: Db, order: Order, sent: ReturnType<typeof readDelivery>): DeliveryInput {
  const current = deliveryOf(db, order.id)
  const customer = db.customers.find((row) => row.id === order.customerId)
  return {
    orderId: order.id,
    driver: sent.driver ?? current?.driver ?? "",
    contact: sent.contact ?? current?.contact ?? customer?.contact ?? "",
    phone: sent.phone ?? current?.phone ?? customer?.phone ?? "",
    packages: sent.packages ?? current?.packages ?? 1,
    area: sent.area ?? current?.area ?? "",
    scheduledDate: current?.scheduledDate ?? order.deliveryDate,
    proofNote: sent.proofNote ?? current?.proofNote ?? "",
    signature: sent.signature ?? current?.signature ?? "",
    proofPhoto: sent.proofPhoto ?? current?.proofPhoto ?? "",
  }
}

function readPayment(body: unknown, settings: CompanySettings) {
  const input = object(body, "The payment", ["amount", "method", "date", "note"])
  const amount = money(input.amount ?? 0, "Amount")
  if (!amount) fail("Enter a payment amount.")
  return {
    amount,
    method: oneOf(input.method, "Method", settings.paymentMethods),
    date: input.date === undefined ? todayISO(new Date(), settings.timezone) : date(input.date, "Payment date"),
    note: text(input.note ?? "", "Note", 500),
  }
}

function readPatch(body: unknown) {
  const patch = object(body, "The change", [...DETAIL_KEYS, "artworkStatus", "artworkNote", "items", "qc", "delivery"])
  if (!Object.keys(patch).length) fail("Send at least one change.")
  const has = (key: string) => patch[key] !== undefined

  const details: Parameters<typeof updateOrderDetails>[3] = {}
  if (has("deliveryDate")) details.deliveryDate = date(patch.deliveryDate, "Delivery date")
  if (has("discount")) details.discount = money(patch.discount, "Discount")
  if (has("vatRate")) details.vatRate = percent(patch.vatRate, "VAT rate")
  if (has("instructions")) details.instructions = text(patch.instructions, "Instructions")
  if (has("address")) details.address = text(patch.address, "Address", 500)
  if (has("productionTeam")) details.productionTeam = text(patch.productionTeam, "Production team", 100)

  const items = has("items")
    ? list(patch.items, "items").map((value) => {
        const item = object(value, "Each item", ["id", "stage"])
        return { id: required(item.id, "Item id", 100), stage: oneOf(item.stage, "Item stage", ITEM_STAGES) }
      })
    : []

  const checks = QC_ITEMS.map((item) => item.key)
  const checkLabel = (key: string) => QC_ITEMS.find((item) => item.key === key)!.label
  const qc = has("qc") ? Object.entries(object(patch.qc, "qc", checks)).map(([key, value]) => ({ flag: key as (typeof checks)[number], on: bool(value, checkLabel(key)) })) : []

  const artworkStatus = has("artworkStatus") ? oneOf(patch.artworkStatus, "Artwork status", ARTWORK) : undefined
  const artworkNote = has("artworkNote") ? text(patch.artworkNote, "Artwork note") : undefined

  const delivery = has("delivery") ? readDelivery(patch.delivery, "delivery") : undefined

  return { details, items, qc, artworkStatus, artworkNote, delivery }
}

/** Each part of a change has its own role rule. All of them must pass before anything is applied. */
function checkPatchRoles(user: User, patch: ReturnType<typeof readPatch>) {
  const deny = (message: string): never => {
    throw new Problem(403, message)
  }
  const artwork = patch.artworkStatus !== undefined || patch.artworkNote !== undefined
  if (user.kind === "customer") {
    const approvalOnly = patch.artworkStatus === "approved" && patch.artworkNote === undefined && !patch.delivery && !patch.items.length && !patch.qc.length && !Object.keys(patch.details).length
    if (!approvalOnly) deny("Your account can only approve artwork.")
  }
  if (Object.keys(patch.details).length && !can(user, "orders.edit")) deny("Your role cannot edit order details.")
  if (artwork && !can(user, user.kind === "customer" ? "artwork.approve" : "artwork.edit")) deny("Your role cannot update artwork.")
  if (patch.items.length && !can(user, "items.stage.design") && !can(user, "items.stage.production")) deny("Your role cannot update product progress.")
  if (patch.qc.length && !can(user, "qc.sign")) deny("A production supervisor has to sign the quality check.")
  if (patch.delivery && !can(user, "delivery.manage")) deny("Your role cannot schedule deliveries.")
}

function applyPatch(start: Db, user: User, id: string, patch: ReturnType<typeof readPatch>) {
  let db = start
  const order = () => findOrder(db, user, id)

  if (Object.keys(patch.details).length) db = apply(updateOrderDetails(db, user, id, patch.details))

  for (const item of patch.items) {
    if (order().items.find((row) => row.id === item.id)?.stage === item.stage) continue
    db = apply(setItemStage(db, user, id, item.id, item.stage))
  }

  for (const check of patch.qc) {
    // The rule is a toggle, so call it only when the value has to change.
    if (order().qc[check.flag] !== check.on) db = apply(toggleQc(db, user, id, check.flag))
  }

  const status = patch.artworkStatus ?? order().artworkStatus
  if (status !== order().artworkStatus || (patch.artworkNote !== undefined && patch.artworkNote.trim() !== order().artworkNote)) {
    db = apply(setArtwork(db, user, id, status, patch.artworkNote))
  }

  if (patch.delivery) {
    const target = order()
    if (target.stage === "delivered") fail("This order is already delivered.")
    db = apply(recordDelivery(db, user, deliveryInput(db, target, patch.delivery)))
  }

  return db
}

export const orderRoutes = Router()

// Proof of delivery photos arrive in PATCH, hence the limit.
orderRoutes.use(express.json({ limit: "25mb" }))

orderRoutes.get("/", async (req, res) => {
  const user = currentUser(res)
  const filters = readFilters(req.query)
  if (filters.payment && !can(user, "prices.view")) throw new Problem(403, "Your role cannot filter by payment status.")
  const db = await loadBooks(currentData(res))
  const orders = scopeOrders(db, user)
    .filter((order) => {
      const haystack = `${order.id} ${customerName(db, order.customerId)} ${order.items.map((item) => item.name).join(" ")}`.toLowerCase()
      return (
        (!filters.search || haystack.includes(filters.search)) &&
        (!filters.stage || (order.stage === filters.stage && !order.cancelledAt)) &&
        (!filters.payment || (payState(db, order) === filters.payment && !order.cancelledAt)) &&
        (!filters.from || order.createdAt >= filters.from) &&
        (!filters.to || order.createdAt <= filters.to)
      )
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  res.json({ orders: orders.map((order) => summary(db, user, order)) })
})

/**
 * The order list as this person sees it, with the screen's own filters from the address. Money columns
 * only for someone who may see prices. Registered before /:id.
 */
orderRoutes.get("/export.xlsx", requirePermission("orders.export", "Your role cannot export orders."), async (req, res) => {
  const user = currentUser(res)
  const db = await loadBooks(currentData(res))
  const showMoney = can(user, "prices.view")
  const today = todayISO(new Date(), db.settings.timezone)
  const filters = readOrderFilters(queryValue(req), showMoney)
  const rows = scopeOrders(db, user)
    .map((order) => summary(db, user, order))
    .filter((order) => orderMatches(order, filters, today))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  const currency = db.settings.currency
  const columns: Column<OrderSummary>[] = [
    { header: "Order no.", kind: "text", value: (order) => order.id },
    { header: "Created", kind: "date", value: (order) => order.createdAt },
    { header: "Customer", kind: "text", value: (order) => order.customer?.company ?? "", width: 30 },
    { header: "Salesperson", kind: "text", value: (order) => order.salesperson?.name ?? "" },
    { header: "Stage", kind: "text", value: (order) => db.settings.stages[order.stage].label },
    { header: "Delivery date", kind: "date", value: (order) => order.deliveryDate },
    { header: "Late", kind: "text", value: (order) => yesNo(isOverdue(order, today)) },
    { header: "Cancelled", kind: "text", value: (order) => yesNo(Boolean(order.cancelledAt)) },
    ...(showMoney
      ? ([
          { header: `Total (${currency})`, kind: "money", value: (order) => order.money?.total },
          { header: `Paid (${currency})`, kind: "money", value: (order) => order.money?.paid },
          { header: `Balance (${currency})`, kind: "money", value: (order) => order.money?.pending },
          { header: "Payment status", kind: "text", value: (order) => (order.payStatus ? payLabel(order.payStatus) : "") },
        ] satisfies Column<OrderSummary>[])
      : []),
  ]
  await sendExport(res, "orders", { name: "Orders", columns, rows }, db.settings.timezone)
})

/** What the new-order form needs. Registered before /:id. */
orderRoutes.get("/options", requirePermission("orders.create", "Your role cannot open orders."), async (_req, res) => {
  const db = await loadBooks(currentData(res))
  const options: OrderOptions = {
    customers: scopeCustomers(db, currentUser(res)).filter((customer) => customer.active).map(({ id, company, address }) => ({ id, company, address })),
    salespeople: salesPeople(db).map(({ id, name }) => ({ id, name })),
    // reserves says whether picking the product holds any material.
    catalog: db.products.map(({ id, materials, ...product }) => ({ ...product, productId: id, reserves: materials.length > 0 })),
  }
  res.json(options)
})

orderRoutes.post("/", requirePermission("orders.create", "Your role cannot open orders."), async (req, res) => {
  const user = currentUser(res)
  const input = readNewOrder(req.body)
  const created = await change(res, (before) => {
    const chosen = input.salespersonId
    if (chosen && chosen !== user.id && !before.users.some((row) => row.id === chosen && row.active && can(row, "orders.create"))) fail("Choose a salesperson from the sales team.")
    const db = apply(addOrder(before, user, { ...input, vatRate: input.vatRate ?? before.settings.vatRate }))
    return { db, orderId: db.orders[0]!.id }
  })
  res.status(201).json({ order: created })
})

orderRoutes.post("/from-quotation/:quoteId", requirePermission("quotations.convert", "Your role cannot convert quotations."), async (req, res) => {
  const user = currentUser(res)
  const quoteId = String(req.params.quoteId)
  const created = await change(res, (before) => {
    if (!scopeQuotes(before, user).some((quote) => quote.id === quoteId)) throw new Problem(404, "Quotation not found.")
    const db = apply(convertQuotation(before, user, quoteId))
    return { db, orderId: db.orders[0]!.id }
  })
  res.status(201).json({ order: created })
})

orderRoutes.get("/:id", async (req, res) => {
  const user = currentUser(res)
  const data = currentData(res)
  const db = await loadBooks(data)
  res.json({ order: await detail(data, db, user, findOrder(db, user, String(req.params.id))) })
})

/** The invoice for one order. The first call gives it its number and date, and every later call returns the same. */
orderRoutes.post("/:id/invoice", async (req, res) => {
  const user = currentUser(res)
  if (!can(user, "prices.view")) throw new Problem(403, "Your role cannot open invoices.")
  const data = currentData(res)
  const db = await loadBooks(data)
  const order = findOrder(db, user, String(req.params.id))
  if (order.cancelledAt) throw new Problem(409, "A cancelled order has no invoice.")
  const issued = await issueInvoice(data, order.id, db.settings, user)
  if (!issued) throw new Problem(409, "A cancelled order has no invoice.")
  const customer = db.customers.find((row) => row.id === order.customerId)
  const sums = orderMoney(order)
  const shown = (id: string) => (db.settings.shortYear ? printedNumber(id) : id)
  const invoice: InvoiceView = {
    ...issued,
    reference: shown(order.quotationId || order.id),
    party: customer?.company ?? "",
    address: customer?.address ?? "",
    lines: order.items.map((item) => ({ name: item.name, qty: item.qty, unitPrice: item.unitPrice })),
    charges: order.charges.map((charge) => ({ ...charge, amount: chargeAmount(charge) })),
    money: { gross: round(sums.gross), discount: order.discount, vat: round(sums.vat), total: round(sums.total) },
    vatRate: order.vatRate,
  }
  res.json({ invoice })
})

orderRoutes.patch("/:id", async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const updated = await change(res, (before) => {
    findOrder(before, user, id)
    const patch = readPatch(req.body)
    checkPatchRoles(user, patch)
    return { db: applyPatch(before, user, id, patch), orderId: id }
  })
  res.json({ order: updated })
})

orderRoutes.post("/:id/advance", async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const updated = await change(res, (before) => {
    const order = findOrder(before, user, id)
    // "from" is the stage the person was looking at, so a second click cannot skip a stage.
    const { from } = object(req.body ?? {}, "The request", ["from"])
    if (from !== undefined && from !== order.stage) throw new Problem(409, `This order is now at "${before.settings.stages[order.stage].label}". Check it and try again.`)
    if (order.stage === "delivered") throw new Problem(409, "This order is already delivered.")
    if (!canAdvance(user, order.stage) || !covers(user, `orders.advance.${order.stage}` as PermissionKey, order.salespersonId)) {
      throw new Problem(403, `Your role (${user.roleName}) cannot move an order on from "${before.settings.stages[order.stage].label}".`)
    }
    const blocker = advanceBlocker(order, before)
    if (blocker) throw new Problem(409, blocker)
    return { db: apply(advanceOrder(before, user, id)), orderId: id }
  })
  res.json({ order: updated })
})

orderRoutes.post("/:id/override-stage", requirePermission("orders.override", "Only the owner or admin can jump a stage."), async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const updated = await change(res, (before) => {
    const order = findOrder(before, user, id)
    const stage = oneOf(object(req.body, "The request", ["stage"]).stage, "stage", STAGES)
    if (order.stage === stage) fail(`This order is already at "${before.settings.stages[stage].label}".`)
    return { db: apply(overrideStage(before, user, id, stage)), orderId: id }
  })
  res.json({ order: updated })
})

orderRoutes.post("/:id/payments", async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const updated = await change(res, (before) => {
    findOrder(before, user, id)
    if (!can(user, "payments.record")) throw new Problem(403, "Your role cannot record payments.")
    return { db: apply(addPayment(before, user, { orderId: id, ...readPayment(req.body, before.settings) })), orderId: id }
  })
  res.status(201).json({ order: updated })
})

orderRoutes.post("/:id/payments/:paymentId/void", async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const paymentId = String(req.params.paymentId)
  const updated = await change(res, (before) => {
    findOrder(before, user, id)
    if (!can(user, "payments.void")) throw new Problem(403, "Your role cannot void payments.")
    const input = object(req.body, "The void", ["reason"])
    if (!before.payments.some((payment) => payment.id === paymentId && payment.orderId === id)) throw new Problem(404, "Payment not found.")
    return { db: apply(voidPayment(before, user, id, paymentId, text(input.reason ?? "", "Reason", 500))), orderId: id }
  })
  res.json({ order: updated })
})

orderRoutes.post("/:id/cancel", async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const updated = await change(res, (before) => {
    findOrder(before, user, id)
    if (!can(user, "orders.cancel")) throw new Problem(403, "Your role cannot cancel orders.")
    const input = object(req.body, "The cancellation", ["reason"])
    // Cancelling twice is answered by the same guard as every other change to a cancelled order.
    if (before.orders.find((order) => order.id === id)!.cancelledAt) return { db: before, orderId: id }
    return { db: apply(cancelOrder(before, user, id, text(input.reason ?? "", "Reason", 500))), orderId: id }
  })
  res.json({ order: updated })
})

/** Records proof and closes the order in one step, from ready or out for delivery. */
orderRoutes.post("/:id/deliver", async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const updated = await change(res, (before) => {
    const order = findOrder(before, user, id)
    if (!can(user, "delivery.manage")) throw new Problem(403, "Your role cannot confirm delivery.")
    const sent = readDelivery(req.body, "The delivery")
    return { db: apply(confirmDelivery(before, user, deliveryInput(before, order, sent))), orderId: id }
  })
  res.json({ order: updated })
})
