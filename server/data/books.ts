// The one place that translates between rows (minor units, NULL, snake_case) and the app's types.
// Every function takes a tenant handle, so nothing here can reach another company's rows.
import type { Activity, Customer, Db, Delivery, LineDraft, Order, OrderItem, Payment, Quotation } from "../../src/types.ts"
import { DB_VERSION } from "../../src/domain.ts"
import type { Row } from "./driver.ts"
import { mentionsMoney } from "./money.ts"
import { loadUsers } from "./roles.ts"
import { loadSettings } from "./settings.ts"
import { nextSeq, type Fields, type TenantData } from "./tenant.ts"

export const fils = (amount: number) => Math.round(amount * 100)
export const orNull = (value: string | undefined) => value || null

function lineColumns(item: LineDraft) {
  return { name: item.name, category: item.category, qty: item.qty, unit_price_fils: fils(item.unitPrice), unit_cost_fils: fils(item.unitCost), technique: item.technique }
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
  })
  await data.remove("order_items", { order_id: order.id })
  for (const [position, item] of order.items.entries()) {
    await data.insert("order_items", { id: item.id, order_id: order.id, position, ...lineColumns(item), stage: item.stage, shortage: item.shortage })
  }
}

export async function saveQuotation(data: TenantData, quote: Quotation) {
  await data.upsert("quotations", { id: quote.id, customer_id: quote.customerId, salesperson_id: quote.salespersonId, created_at: quote.createdAt, valid_until: quote.validUntil, status: quote.status, discount_fils: fils(quote.discount), notes: quote.notes, order_id: orNull(quote.orderId) })
  await data.remove("quotation_items", { quotation_id: quote.id })
  for (const [position, item] of quote.items.entries()) await data.insert("quotation_items", { quotation_id: quote.id, position, ...lineColumns(item) })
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

const amount = (value: number) => value / 100

/** Stock with its supplier's name. Only the home page reads it until the stock module is built. */
export async function loadStock(data: TenantData) {
  const suppliers = new Map((await data.find("suppliers")).map((row) => [row.id, row.name as string]))
  return (await data.find("stock_items", {}, ["name"])).map((row) => ({
    id: row.id as string, sku: row.sku as string, name: row.name as string, unit: row.unit as string, onHand: row.on_hand as number, reserved: row.reserved as number,
    reorderLevel: row.reorder_level as number, supplier: suppliers.get(row.supplier_id) ?? "", purchasePrice: row.purchase_price_fils / 100,
  }))
}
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

const line = (row: Row): LineDraft => ({ name: row.name, category: row.category, qty: row.qty, unitPrice: amount(row.unit_price_fils), unitCost: amount(row.unit_cost_fils), technique: row.technique })

/**
 * One company's order books, in the shape the rules in domain.ts and mutations.ts expect.
 * It is not scoped to a user: never send it to a browser. Collections outside the built modules
 * are empty, and activities start empty so that whatever a mutation adds is exactly what is new.
 */
export async function loadBooks(data: TenantData): Promise<Db> {
  const users = await loadUsers(data)
  const customers: Customer[] = (await data.find("customers")).map((row) => ({ id: row.id, company: row.company, contact: row.contact, phone: row.phone, email: row.email, address: row.address, sector: row.sector, salespersonId: row.salesperson_id }))

  const orderItems = grouped(await data.find("order_items", {}, ["order_id", "position"]), "order_id", (row): OrderItem => ({ id: row.id, ...line(row), stage: row.stage, shortage: row.shortage }))
  const orders: Order[] = (await data.find("orders")).map((row) => ({
    id: row.id, customerId: row.customer_id, salespersonId: row.salesperson_id, createdAt: row.created_at, deliveryDate: row.delivery_date, deliveredOn: text(row.delivered_on),
    stage: row.stage, items: orderItems.get(row.id) ?? [], discount: amount(row.discount_fils), vatRate: row.vat_rate_bp / 100, instructions: row.instructions, address: row.address,
    artworkStatus: row.artwork_status, artworkNote: row.artwork_note, productionTeam: row.production_team,
    qc: { design: !!row.qc_design, quantity: !!row.qc_quantity, logo: !!row.qc_logo, print: !!row.qc_print, damage: !!row.qc_damage, packaging: !!row.qc_packaging, approvedBy: row.qc_approved_by, approvedAt: text(row.qc_approved_at) },
    quotationId: text(row.quotation_id),
  }))

  const quoteItems = grouped(await data.find("quotation_items", {}, ["quotation_id", "position"]), "quotation_id", line)
  const quotations: Quotation[] = (await data.find("quotations")).map((row) => ({
    id: row.id, customerId: row.customer_id, salespersonId: row.salesperson_id, createdAt: row.created_at, validUntil: row.valid_until, status: row.status,
    items: quoteItems.get(row.id) ?? [], discount: amount(row.discount_fils), notes: row.notes, orderId: text(row.order_id),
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

  return { version: DB_VERSION, revision: 0, settings: await loadSettings(data), numbers, users, customers, orders, quotations, payments, deliveries, activities: [], suppliers: [], stocks: [], moves: [], purchases: [], expenses: [], tasks: [] }
}
