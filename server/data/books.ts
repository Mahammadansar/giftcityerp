// The one place that translates between rows (minor units, NULL, snake_case) and the app's types.
// Every function takes a tenant handle, so nothing here can reach another company's rows.
import type { Activity, Charge, Customer, Db, Delivery, Expense, LineDraft, Order, OrderItem, Payment, Product, Purchase, PurchaseLine, Quotation, Reservation, StockItem, StockMove, Supplier } from "../../src/types.ts"
import { DB_VERSION, shortagesByLine } from "../../src/domain.ts"
import type { Row } from "./driver.ts"
import { mentionsMoney } from "./money.ts"
import { loadUsers } from "./roles.ts"
import { loadSettings } from "./settings.ts"
import { nextSeq, type Fields, type TenantData } from "./tenant.ts"

export const fils = (amount: number) => Math.round(amount * 100)
export const orNull = (value: string | undefined) => value || null

function lineColumns(item: LineDraft) {
  return { name: item.name, category: item.category, qty: item.qty, unit_price_fils: fils(item.unitPrice), unit_cost_fils: fils(item.unitCost), technique: item.technique, product_id: orNull(item.productId) }
}

function chargeColumns(charge: Charge) {
  return { description: charge.description, qty: charge.qty, rate_fils: fils(charge.rate) }
}

/** Remembers the highest number used for a prefix and year, so it is not handed out again. */
async function keepNumber(data: TenantData, id: string) {
  const [, kind, year, number] = /^(.+)-(\d{4})-(\d+)$/.exec(id) ?? []
  if (!kind) return
  const row = await data.one("counters", { kind, year: Number(year) })
  if (!row || row.value < Number(number)) await data.upsert("counters", { kind, year: Number(year), value: Number(number) }, ["kind", "year"])
}

export async function saveOrder(data: TenantData, order: Order) {
  await keepNumber(data, order.id)
  await data.upsert("orders", {
    id: order.id, customer_id: order.customerId, salesperson_id: order.salespersonId, created_at: order.createdAt, delivery_date: order.deliveryDate, delivered_on: orNull(order.deliveredOn),
    stage: order.stage, discount_fils: fils(order.discount), vat_rate_bp: Math.round(order.vatRate * 100), instructions: order.instructions, address: order.address,
    artwork_status: order.artworkStatus, artwork_note: order.artworkNote, production_team: order.productionTeam,
    qc_design: Number(order.qc.design), qc_quantity: Number(order.qc.quantity), qc_logo: Number(order.qc.logo), qc_print: Number(order.qc.print), qc_damage: Number(order.qc.damage), qc_packaging: Number(order.qc.packaging),
    qc_approved_by: order.qc.approvedBy, qc_approved_at: orNull(order.qc.approvedAt), quotation_id: orNull(order.quotationId),
    cancelled_at: order.cancelledAt ?? "", cancelled_by: order.cancelledBy ?? "", cancel_reason: order.cancelReason ?? "",
  })
  await data.remove("order_items", { order_id: order.id })
  // A line's shortage is worked out when the books are read, so it is not stored.
  for (const [position, item] of order.items.entries()) {
    await data.insert("order_items", { id: item.id, order_id: order.id, position, ...lineColumns(item), stage: item.stage })
  }
  await data.remove("order_charges", { order_id: order.id })
  for (const [position, charge] of order.charges.entries()) await data.insert("order_charges", { order_id: order.id, position, ...chargeColumns(charge) })
}

export async function saveQuotation(data: TenantData, quote: Quotation) {
  await data.upsert("quotations", { id: quote.id, customer_id: quote.customerId, salesperson_id: quote.salespersonId, created_at: quote.createdAt, valid_until: quote.validUntil, status: quote.status, discount_fils: fils(quote.discount), vat_rate_bp: Math.round(quote.vatRate * 100), notes: quote.notes, order_id: orNull(quote.orderId) })
  await data.remove("quotation_items", { quotation_id: quote.id })
  for (const [position, item] of quote.items.entries()) await data.insert("quotation_items", { quotation_id: quote.id, position, ...lineColumns(item) })
  await data.remove("quotation_charges", { quotation_id: quote.id })
  for (const [position, charge] of quote.charges.entries()) await data.insert("quotation_charges", { quotation_id: quote.id, position, ...chargeColumns(charge) })
}

export function saveDelivery(data: TenantData, d: Delivery) {
  return data.upsert("deliveries", { id: d.id, order_id: d.orderId, driver: d.driver, contact: d.contact, phone: d.phone, packages: d.packages, area: d.area, scheduled_date: d.scheduledDate, status: d.status, delivered_at: orNull(d.deliveredAt), proof_note: d.proofNote, signature: d.signature, proof_photo: d.proofPhoto })
}

/** A payment keeps its place in the order of receipt when it is later voided. */
export async function savePayment(data: TenantData, p: Payment) {
  const row: Fields = {
    order_id: p.orderId, amount_fils: fils(p.amount), date: p.date, method: p.method, note: p.note, recorded_by: p.recordedBy,
    voided_at: p.voidedAt ?? "", voided_by: p.voidedBy ?? "", void_reason: p.voidReason ?? "",
  }
  if (!(await data.update("payments", { id: p.id }, row))) await data.insert("payments", { id: p.id, ...row, seq: nextSeq() })
}

export function saveActivity(data: TenantData, entry: Activity, actorId: string | null, currency: string) {
  return data.insert("activities", {
    id: entry.id, at: entry.at, actor: entry.actor, actor_id: actorId, message: entry.message, entity_id: entry.entityId,
    is_money: Number(mentionsMoney(entry.message, currency)), seq: nextSeq(),
  })
}

export async function activityFor(data: TenantData, entityId: string, includeMoney: boolean): Promise<Activity[]> {
  const rows = await data.find("activities", { entity_id: entityId }, ["at desc", "seq desc"])
  return rows.filter((row) => includeMoney || !row.is_money).map((row) => ({ id: row.id, at: row.at, actor: row.actor, message: row.message, entityId: row.entity_id }))
}

export function saveCustomer(data: TenantData, c: Customer) {
  return data.upsert("customers", { id: c.id, company: c.company, contact: c.contact, phone: c.phone, email: c.email, address: c.address, sector: c.sector, salesperson_id: c.salespersonId, active: Number(c.active) })
}

export function saveSupplier(data: TenantData, s: Supplier) {
  return data.upsert("suppliers", { id: s.id, name: s.name, contact: s.contact, phone: s.phone, email: s.email, category: s.category })
}

export function saveStockItem(data: TenantData, s: StockItem) {
  return data.upsert("stock_items", { id: s.id, sku: s.sku, name: s.name, unit: s.unit, on_hand: s.onHand, on_hand_estimated: Number(s.onHandEstimated), damaged: s.damaged, reorder_level: s.reorderLevel, purchase_price_fils: fils(s.purchasePrice), selling_price_fils: s.sellingPrice === null ? null : fils(s.sellingPrice), supplier_id: orNull(s.supplierId) })
}

/** The product's place in the catalog is kept when it is edited. */
export async function saveProduct(data: TenantData, p: Product, position: number) {
  const row: Fields = { name: p.name, category: p.category, technique: p.technique, default_qty: p.qty, unit_price_fils: fils(p.unitPrice), unit_cost_fils: fils(p.unitCost) }
  if (!(await data.update("products", { id: p.id }, row))) await data.insert("products", { id: p.id, position, ...row })
  await data.remove("product_materials", { product_id: p.id })
  for (const material of p.materials) await data.insert("product_materials", { product_id: p.id, stock_id: material.stockId, qty: material.qty })
}

export function saveReservation(data: TenantData, r: Reservation) {
  return data.upsert("stock_reservations", { order_id: r.orderId, order_item_id: r.itemId, stock_id: r.stockId, qty: r.qty, status: r.status }, ["order_item_id", "stock_id"])
}

export async function savePurchase(data: TenantData, p: Purchase) {
  await keepNumber(data, p.id)
  await data.upsert("purchases", { id: p.id, supplier_id: p.supplierId, created_at: p.createdAt, expected_on: p.expectedOn, status: p.status, note: p.note })
  await data.remove("purchase_lines", { purchase_id: p.id })
  for (const [position, line] of p.lines.entries()) {
    await data.insert("purchase_lines", { id: line.id, purchase_id: p.id, position, stock_id: line.stockId, qty: line.qty, unit_cost_fils: fils(line.unitCost), received: line.received })
  }
}

export function saveMove(data: TenantData, m: StockMove) {
  return data.insert("stock_moves", { id: m.id, stock_id: m.stockId, date: m.date, kind: m.kind, qty: m.qty, note: m.note, actor: m.actor, order_id: orNull(m.orderId), purchase_id: orNull(m.purchaseId), seq: nextSeq() })
}

export function saveExpense(data: TenantData, e: Expense) {
  return data.insert("expenses", { id: e.id, date: e.date, category: e.category, amount_fils: fils(e.amount), note: e.note, order_id: orNull(e.orderId), supplier_id: orNull(e.supplierId), purchase_id: orNull(e.purchaseId), recorded_by: e.recordedBy })
}

/** Rows the rules changed or added, compared with what was loaded. */
function changed<T>(before: T[], after: T[], key: (row: T) => string = (row) => (row as { id: string }).id) {
  const old = new Map(before.map((row) => [key(row), JSON.stringify(row)]))
  return after.filter((row) => old.get(key(row)) !== JSON.stringify(row))
}

/**
 * Saves whatever the rules changed between two sets of books. Records are added or changed, never
 * deleted: an order is cancelled and a payment voided. Call it inside a transaction.
 */
export async function saveChanges(data: TenantData, before: Db, db: Db, actorId: string) {
  for (const customer of changed(before.customers, db.customers)) await saveCustomer(data, customer)
  for (const supplier of changed(before.suppliers, db.suppliers)) await saveSupplier(data, supplier)
  for (const item of changed(before.stocks, db.stocks)) await saveStockItem(data, item)
  for (const product of changed(before.products, db.products)) await saveProduct(data, product, db.products.indexOf(product))
  for (const quote of changed(before.quotations, db.quotations)) await saveQuotation(data, quote)
  for (const order of changed(before.orders, db.orders)) await saveOrder(data, order)
  for (const delivery of changed(before.deliveries, db.deliveries)) await saveDelivery(data, delivery)
  for (const payment of changed(before.payments, db.payments)) await savePayment(data, payment)
  for (const purchase of changed(before.purchases, db.purchases)) await savePurchase(data, purchase)
  for (const row of changed(before.reservations, db.reservations, (entry) => `${entry.itemId} ${entry.stockId}`)) await saveReservation(data, row)
  // Mutations put the newest entry first. Insert oldest first.
  for (const move of changed(before.moves, db.moves).toReversed()) await saveMove(data, move)
  for (const expense of changed(before.expenses, db.expenses).toReversed()) await saveExpense(data, expense)
  for (const entry of db.activities.toReversed()) await saveActivity(data, entry, actorId, db.settings.currency)
}

const amount = (value: number) => value / 100
const text = (value: string | null) => value ?? ""

function grouped<T>(list: Row[], key: string, map: (row: Row) => T) {
  const groups = new Map<string, T[]>()
  for (const row of list) {
    const group = groups.get(row[key]) ?? []
    group.push(map(row))
    groups.set(row[key], group)
  }
  return groups
}

const charge = (row: Row): Charge => ({ description: row.description, qty: row.qty, rate: amount(row.rate_fils) })

const line = (row: Row): LineDraft => ({ ...(row.product_id ? { productId: row.product_id } : {}), name: row.name, category: row.category, qty: row.qty, unitPrice: amount(row.unit_price_fils), unitCost: amount(row.unit_cost_fils), technique: row.technique })

/** The company's products with their bills of materials, in catalog order. */
async function loadProducts(data: TenantData): Promise<Product[]> {
  const materials = grouped(await data.find("product_materials", {}, ["product_id", "stock_id"]), "product_id", (row) => ({ stockId: row.stock_id as string, qty: row.qty as number }))
  return (await data.find("products", {}, ["position", "name"])).map((row) => ({
    id: row.id, name: row.name, category: row.category, technique: row.technique, qty: row.default_qty,
    unitPrice: amount(row.unit_price_fils), unitCost: amount(row.unit_cost_fils), materials: materials.get(row.id) ?? [],
  }))
}

async function loadStock(data: TenantData) {
  const suppliers: Supplier[] = (await data.find("suppliers", {}, ["name"])).map((row) => ({ id: row.id, name: row.name, contact: row.contact, phone: row.phone, email: row.email, category: row.category }))
  const stocks: StockItem[] = (await data.find("stock_items", {}, ["name"])).map((row) => ({
    id: row.id, sku: row.sku, name: row.name, unit: row.unit, onHand: row.on_hand, onHandEstimated: row.on_hand_estimated === 1, damaged: row.damaged, reorderLevel: row.reorder_level,
    purchasePrice: amount(row.purchase_price_fils), sellingPrice: row.selling_price_fils === null ? null : amount(row.selling_price_fils), supplierId: text(row.supplier_id),
  }))
  const reservations: Reservation[] = (await data.find("stock_reservations", {}, ["order_id", "order_item_id", "stock_id"])).map((row) => ({
    orderId: row.order_id, itemId: row.order_item_id, stockId: row.stock_id, qty: row.qty, status: row.status,
  }))
  const moves: StockMove[] = (await data.find("stock_moves", {}, ["date desc", "seq desc"])).map((row) => ({
    id: row.id, stockId: row.stock_id, date: row.date, kind: row.kind, qty: row.qty, note: row.note, actor: row.actor, orderId: text(row.order_id), purchaseId: text(row.purchase_id),
  }))
  const lines = grouped(await data.find("purchase_lines", {}, ["purchase_id", "position"]), "purchase_id", (row): PurchaseLine => ({ id: row.id, stockId: row.stock_id, qty: row.qty, unitCost: amount(row.unit_cost_fils), received: row.received }))
  const purchases: Purchase[] = (await data.find("purchases", {}, ["created_at desc", "id desc"])).map((row) => ({
    id: row.id, supplierId: row.supplier_id, createdAt: row.created_at, expectedOn: row.expected_on, status: row.status, note: row.note, lines: lines.get(row.id) ?? [],
  }))
  return { suppliers, stocks, reservations, moves, purchases }
}

/**
 * One company's books, in the shape the rules in domain.ts and mutations.ts expect.
 * It is not scoped to a user: never send it to a browser. Expenses and tasks are left empty, and
 * so are activities, so that whatever a mutation adds to them is exactly what is new.
 */
export async function loadBooks(data: TenantData): Promise<Db> {
  const users = await loadUsers(data)
  const customers: Customer[] = (await data.find("customers")).map((row) => ({ id: row.id, company: row.company, contact: row.contact, phone: row.phone, email: row.email, address: row.address, sector: row.sector, salespersonId: row.salesperson_id, active: Boolean(row.active) }))

  const orderItems = grouped(await data.find("order_items", {}, ["order_id", "position"]), "order_id", (row): OrderItem => ({ id: row.id, ...line(row), stage: row.stage, shortage: row.shortage }))
  const orderCharges = grouped(await data.find("order_charges", {}, ["order_id", "position"]), "order_id", charge)
  const orders: Order[] = (await data.find("orders")).map((row) => ({
    id: row.id, customerId: row.customer_id, salespersonId: row.salesperson_id, createdAt: row.created_at, deliveryDate: row.delivery_date, deliveredOn: text(row.delivered_on),
    stage: row.stage, items: orderItems.get(row.id) ?? [], charges: orderCharges.get(row.id) ?? [], discount: amount(row.discount_fils), vatRate: row.vat_rate_bp / 100, instructions: row.instructions, address: row.address,
    artworkStatus: row.artwork_status, artworkNote: row.artwork_note, productionTeam: row.production_team,
    qc: { design: !!row.qc_design, quantity: !!row.qc_quantity, logo: !!row.qc_logo, print: !!row.qc_print, damage: !!row.qc_damage, packaging: !!row.qc_packaging, approvedBy: row.qc_approved_by, approvedAt: text(row.qc_approved_at) },
    quotationId: text(row.quotation_id),
    ...(row.cancelled_at ? { cancelledAt: row.cancelled_at, cancelledBy: row.cancelled_by, cancelReason: row.cancel_reason } : {}),
  }))

  const quoteItems = grouped(await data.find("quotation_items", {}, ["quotation_id", "position"]), "quotation_id", line)
  const quoteCharges = grouped(await data.find("quotation_charges", {}, ["quotation_id", "position"]), "quotation_id", charge)
  const quotations: Quotation[] = (await data.find("quotations")).map((row) => ({
    id: row.id, customerId: row.customer_id, salespersonId: row.salesperson_id, createdAt: row.created_at, validUntil: row.valid_until, status: row.status,
    items: quoteItems.get(row.id) ?? [], charges: quoteCharges.get(row.id) ?? [], discount: amount(row.discount_fils), vatRate: row.vat_rate_bp / 100, notes: row.notes, orderId: text(row.order_id),
  }))

  const payments: Payment[] = (await data.find("payments", {}, ["date desc", "seq desc"])).map((row) => ({
    id: row.id, orderId: row.order_id, amount: amount(row.amount_fils), date: row.date, method: row.method, note: row.note, recordedBy: row.recorded_by,
    ...(row.voided_at ? { voidedAt: row.voided_at, voidedBy: row.voided_by, voidReason: row.void_reason } : {}),
  }))
  const deliveries: Delivery[] = (await data.find("deliveries")).map((row) => ({
    id: row.id, orderId: row.order_id, driver: row.driver, contact: row.contact, phone: row.phone, packages: row.packages, area: row.area, scheduledDate: row.scheduled_date,
    status: row.status, deliveredAt: text(row.delivered_at), proofNote: row.proof_note, signature: row.signature, proofPhoto: row.proof_photo,
  }))

  const numbers = Object.fromEntries((await data.find("counters")).map((row) => [`${row.kind}-${row.year}`, row.value as number]))

  const books: Db = { version: DB_VERSION, revision: 0, settings: await loadSettings(data), numbers, users, customers, orders, quotations, payments, deliveries, activities: [], products: await loadProducts(data), ...(await loadStock(data)), expenses: [], tasks: [] }
  const short = shortagesByLine(books)
  for (const order of books.orders) {
    for (const item of order.items) item.shortage = short.get(item.id) ?? ""
  }
  return books
}
