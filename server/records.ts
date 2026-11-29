// The one place that translates between SQLite rows (fils, NULL, snake_case) and the app's types (QAR, "", camelCase).
import type { Activity, Customer, Db, Delivery, LineDraft, Order, OrderItem, Payment, Quotation, User } from "../src/types.ts"
import { DB_VERSION } from "../src/domain.ts"
import { sql } from "./db.ts"

type Value = string | number | null

export const fils = (qar: number) => Math.round(qar * 100)
export const orNull = (value: string | undefined) => value || null

/** Inserts a row, or replaces the columns of the row with the same key. */
export function upsert(table: string, row: Record<string, Value>, key = "id") {
  const columns = Object.keys(row)
  const updates = columns.filter((name) => name !== key).map((name) => `${name} = excluded.${name}`)
  sql.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((name) => `@${name}`).join(",")}) ON CONFLICT (${key}) DO UPDATE SET ${updates.join(",")}`).run(row)
}

export function insert(table: string, row: Record<string, Value>) {
  const columns = Object.keys(row)
  sql.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((name) => `@${name}`).join(",")})`).run(row)
}

function lineColumns(item: LineDraft) {
  return { name: item.name, category: item.category, qty: item.qty, unit_price_fils: fils(item.unitPrice), unit_cost_fils: fils(item.unitCost), technique: item.technique }
}

export function saveOrder(order: Order) {
  upsert("orders", {
    id: order.id, customer_id: order.customerId, salesperson_id: order.salespersonId, created_at: order.createdAt, delivery_date: order.deliveryDate, delivered_on: orNull(order.deliveredOn),
    stage: order.stage, discount_fils: fils(order.discount), vat_rate_bp: Math.round(order.vatRate * 100), instructions: order.instructions, address: order.address,
    artwork_status: order.artworkStatus, artwork_note: order.artworkNote, production_team: order.productionTeam,
    qc_design: Number(order.qc.design), qc_quantity: Number(order.qc.quantity), qc_logo: Number(order.qc.logo), qc_print: Number(order.qc.print), qc_damage: Number(order.qc.damage), qc_packaging: Number(order.qc.packaging),
    qc_approved_by: order.qc.approvedBy, qc_approved_at: orNull(order.qc.approvedAt), quotation_id: orNull(order.quotationId),
  })
  sql.prepare("DELETE FROM order_items WHERE order_id = ?").run(order.id)
  order.items.forEach((item, position) => insert("order_items", { id: item.id, order_id: order.id, position, ...lineColumns(item), stage: item.stage, shortage: item.shortage }))
}

export function saveQuotation(quote: Quotation) {
  upsert("quotations", { id: quote.id, customer_id: quote.customerId, salesperson_id: quote.salespersonId, created_at: quote.createdAt, valid_until: quote.validUntil, status: quote.status, discount_fils: fils(quote.discount), notes: quote.notes, order_id: orNull(quote.orderId) })
  sql.prepare("DELETE FROM quotation_items WHERE quotation_id = ?").run(quote.id)
  quote.items.forEach((item, position) => insert("quotation_items", { quotation_id: quote.id, position, ...lineColumns(item) }))
}

export function saveDelivery(d: Delivery) {
  upsert("deliveries", { id: d.id, order_id: d.orderId, driver: d.driver, contact: d.contact, phone: d.phone, packages: d.packages, area: d.area, scheduled_date: d.scheduledDate, status: d.status, delivered_at: orNull(d.deliveredAt), proof_note: d.proofNote, signature: d.signature, proof_photo: d.proofPhoto })
}

export function savePayment(p: Payment) {
  upsert("payments", {
    id: p.id, order_id: p.orderId, amount_fils: fils(p.amount), date: p.date, method: p.method, note: p.note, recorded_by: p.recordedBy,
    voided_at: p.voidedAt ?? "", voided_by: p.voidedBy ?? "", void_reason: p.voidReason ?? "",
  })
}

export function saveActivity(entry: Activity, actorId: string | null) {
  insert("activities", { id: entry.id, at: entry.at, actor: entry.actor, actor_id: actorId, message: entry.message, entity_id: entry.entityId })
}

export function activityFor(entityId: string): Activity[] {
  return sql.prepare("SELECT id, at, actor, message, entity_id AS entityId FROM activities WHERE entity_id = ? ORDER BY at DESC, rowid DESC").all(entityId) as Activity[]
}

type Row = Record<string, any>

const rows = (query: string) => sql.prepare(query).all() as Row[]
const qar = (value: number) => value / 100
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

const line = (row: Row): LineDraft => ({ name: row.name, category: row.category, qty: row.qty, unitPrice: qar(row.unit_price_fils), unitCost: qar(row.unit_cost_fils), technique: row.technique })

/**
 * The order module's slice of the books, in the shape the rules in domain.ts and mutations.ts expect.
 * It is unscoped: never send it to a browser. Collections outside this module are empty,
 * and activities start empty so that whatever a mutation adds is exactly what is new.
 */
export function loadBooks(): Db {
  // Columns are named so password_hash is never loaded.
  const users: User[] = rows("SELECT id, name, email, role, title, customer_id FROM users").map(({ customer_id, ...user }) => ({ ...user, ...(customer_id ? { customerId: customer_id } : {}) }) as User)
  const customers: Customer[] = rows("SELECT id, company, contact, phone, email, address, sector, salesperson_id AS salespersonId FROM customers") as Customer[]

  const orderItems = grouped(rows("SELECT * FROM order_items ORDER BY order_id, position"), "order_id", (row): OrderItem => ({ id: row.id, ...line(row), stage: row.stage, shortage: row.shortage }))
  const orders: Order[] = rows("SELECT * FROM orders").map((row) => ({
    id: row.id, customerId: row.customer_id, salespersonId: row.salesperson_id, createdAt: row.created_at, deliveryDate: row.delivery_date, deliveredOn: text(row.delivered_on),
    stage: row.stage, items: orderItems.get(row.id) ?? [], discount: qar(row.discount_fils), vatRate: row.vat_rate_bp / 100, instructions: row.instructions, address: row.address,
    artworkStatus: row.artwork_status, artworkNote: row.artwork_note, productionTeam: row.production_team,
    qc: { design: !!row.qc_design, quantity: !!row.qc_quantity, logo: !!row.qc_logo, print: !!row.qc_print, damage: !!row.qc_damage, packaging: !!row.qc_packaging, approvedBy: row.qc_approved_by, approvedAt: text(row.qc_approved_at) },
    quotationId: text(row.quotation_id),
  }))

  const quoteItems = grouped(rows("SELECT * FROM quotation_items ORDER BY quotation_id, position"), "quotation_id", line)
  const quotations: Quotation[] = rows("SELECT * FROM quotations").map((row) => ({
    id: row.id, customerId: row.customer_id, salespersonId: row.salesperson_id, createdAt: row.created_at, validUntil: row.valid_until, status: row.status,
    items: quoteItems.get(row.id) ?? [], discount: qar(row.discount_fils), notes: row.notes, orderId: text(row.order_id),
  }))

  const payments: Payment[] = rows("SELECT * FROM payments ORDER BY date DESC, rowid DESC").map((row) => ({ id: row.id, orderId: row.order_id, amount: qar(row.amount_fils), date: row.date, method: row.method, note: row.note, recordedBy: row.recorded_by,
    ...(row.voided_at ? { voidedAt: row.voided_at, voidedBy: row.voided_by, voidReason: row.void_reason } : {}),
  }))
  const deliveries: Delivery[] = rows("SELECT * FROM deliveries").map((row) => ({
    id: row.id, orderId: row.order_id, driver: row.driver, contact: row.contact, phone: row.phone, packages: row.packages, area: row.area, scheduledDate: row.scheduled_date,
    status: row.status, deliveredAt: text(row.delivered_at), proofNote: row.proof_note, signature: row.signature, proofPhoto: row.proof_photo,
  }))

  return { version: DB_VERSION, revision: 0, users, customers, orders, quotations, payments, deliveries, activities: [], suppliers: [], stocks: [], moves: [], purchases: [], expenses: [], tasks: [] }
}
