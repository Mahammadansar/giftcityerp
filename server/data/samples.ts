// The sample companies. Restoring one touches only that company's rows.
import bcrypt from "bcrypt"
import { DEMO_PASSWORD } from "../../src/data/demo.ts"
import { pearlDb } from "../../src/data/pearl.ts"
import { seedDb } from "../../src/data/seed.ts"
import type { Db } from "../../src/types.ts"
import { fils, orNull, saveActivity, saveDelivery, saveOrder, savePayment, saveQuotation } from "./books.ts"
import { FIRST_TENANT } from "./migrate.ts"
import { saveSettings } from "./settings.ts"
import { writeTemplateRoles } from "./roles.ts"
import { TENANT_TABLES, tenantData, type TenantData } from "./tenant.ts"
import { findTenant, insertTenant, updateTenant } from "./tenants.ts"

const BCRYPT_ROUNDS = 10

interface Sample {
  id: string
  name: string
  slug: string
  books: () => Db
}

export const SAMPLES: Sample[] = [
  { id: FIRST_TENANT.id, name: FIRST_TENANT.name, slug: FIRST_TENANT.slug, books: seedDb },
  { id: "pearl", name: "Pearl Prints", slug: "pearl-prints", books: pearlDb },
]

/** Sessions stay, so nobody is signed out. The audit log stays, because it is a record of what happened. */
const KEPT: string[] = ["sessions", "audit_log"]

async function writeBooks(data: TenantData, db: Db, hashes: Map<string, string>) {
  await saveSettings(data, db.settings)
  await writeTemplateRoles(data)
  for (const c of db.customers) {
    await data.insert("customers", { id: c.id, company: c.company, contact: c.contact, phone: c.phone, email: c.email, address: c.address, sector: c.sector, salesperson_id: c.salespersonId })
  }
  for (const u of db.users) {
    await data.insert("users", { id: u.id, name: u.name, email: u.email.toLowerCase(), password_hash: hashes.get(u.id)!, role: u.role, title: u.title, customer_id: orNull(u.customerId), active: 1 })
  }
  for (const quote of db.quotations) await saveQuotation(data, quote)
  for (const order of db.orders) await saveOrder(data, order)
  // Oldest first, so the newest ends up first when listed.
  for (const payment of db.payments.toReversed()) await savePayment(data, payment)
  for (const delivery of db.deliveries) await saveDelivery(data, delivery)
  for (const e of db.expenses) {
    await data.insert("expenses", { id: e.id, date: e.date, category: e.category, amount_fils: fils(e.amount), note: e.note, order_id: orNull(e.orderId), supplier_id: orNull(e.supplierId), purchase_id: orNull(e.purchaseId), recorded_by: e.recordedBy })
  }
  for (const t of db.tasks) {
    await data.insert("tasks", { id: t.id, order_id: orNull(t.orderId), title: t.title, assignee_id: t.assigneeId, due: t.due, status: t.status, created_at: t.createdAt })
  }
  for (const s of db.suppliers) {
    await data.insert("suppliers", { id: s.id, name: s.name, contact: s.contact, phone: s.phone, email: s.email, category: s.category })
  }
  for (const s of db.stocks) {
    await data.insert("stock_items", { id: s.id, sku: s.sku, name: s.name, covers: s.covers, unit: s.unit, on_hand: s.onHand, reserved: s.reserved, damaged: s.damaged, reorder_level: s.reorderLevel, purchase_price_fils: fils(s.purchasePrice), supplier_id: orNull(s.supplierId) })
  }
  for (const entry of db.activities.toReversed()) await saveActivity(data, entry, null, db.settings.currency)
}

/**
 * Replaces one sample company's records. Resolves false, changing nothing, for a company that is
 * not a sample. The transaction is queued before the first await, so later requests see its result.
 */
export function restoreSample(tenantId: string): Promise<boolean> {
  const sample = SAMPLES.find((entry) => entry.id === tenantId)
  if (!sample) return Promise.resolve(false)
  const db = sample.books()
  const hashes = new Map(db.users.map((user) => [user.id, bcrypt.hashSync(DEMO_PASSWORD, BCRYPT_ROUNDS)]))
  const data = tenantData(sample.id)

  return data.transaction(async () => {
    const existing = await findTenant(sample.id)
    if (existing && !existing.isSample) return false
    if (existing) await updateTenant(sample.id, { name: sample.name, plan: "sample", status: "active" })
    else await insertTenant({ id: sample.id, name: sample.name, slug: sample.slug, plan: "sample", status: "active", isSample: true, createdAt: new Date().toISOString() })
    for (const table of TENANT_TABLES) if (!KEPT.includes(table)) await data.remove(table)
    await writeBooks(data, db, hashes)
    return true
  })
}

export async function seedAll() {
  for (const sample of SAMPLES) await restoreSample(sample.id)
}
