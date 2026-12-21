// The sample companies. Restoring one touches only that company's rows.
import bcrypt from "bcrypt"
import { DEMO_PASSWORD } from "../../src/data/demo.ts"
import { pearlDb } from "../../src/data/pearl.ts"
import { seedDb } from "../../src/data/seed.ts"
import type { Db } from "../../src/types.ts"
import { orNull, saveActivity, saveCustomer, saveDelivery, saveExpense, saveMove, saveOrder, savePayment, saveProduct, savePurchase, saveQuotation, saveReservation, saveStockItem, saveSupplier } from "./books.ts"
import { FIRST_TENANT } from "./migrate.ts"
import { loadSettings, saveSettings } from "./settings.ts"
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

/**
 * Sessions stay, so nobody is signed out. The audit log stays, because it is a record of what happened.
 * The WhatsApp link stays, so restoring the sample does not unlink the phone under a live connection.
 * Offices and attendance rules stay, because they are the company's setup. Registered phones and records go with the users.
 */
const KEPT: string[] = ["sessions", "audit_log", "whatsapp_links", "whatsapp_auth", "attendance_rules", "attendance_offices"]

async function writeBooks(data: TenantData, db: Db, hashes: Map<string, string>) {
  await saveSettings(data, db.settings)
  await writeTemplateRoles(data)
  for (const customer of db.customers) await saveCustomer(data, customer)
  for (const u of db.users) {
    await data.insert("users", { id: u.id, name: u.name, email: u.email.toLowerCase(), password_hash: hashes.get(u.id)!, role: u.role, title: u.title, customer_id: orNull(u.customerId), active: 1 })
  }
  for (const supplier of db.suppliers) await saveSupplier(data, supplier)
  for (const item of db.stocks) await saveStockItem(data, item)
  for (const [position, product] of db.products.entries()) await saveProduct(data, product, position)
  for (const quote of db.quotations) await saveQuotation(data, quote)
  for (const order of db.orders) await saveOrder(data, order)
  // Oldest first, so the newest ends up first when listed.
  for (const payment of db.payments.toReversed()) await savePayment(data, payment)
  for (const delivery of db.deliveries) await saveDelivery(data, delivery)
  for (const row of db.reservations) await saveReservation(data, row)
  for (const purchase of db.purchases) await savePurchase(data, purchase)
  // Oldest first, so the newest ends up first when listed.
  for (const move of db.moves.toReversed()) await saveMove(data, move)
  for (const expense of db.expenses) await saveExpense(data, expense)
  for (const t of db.tasks) {
    await data.insert("tasks", { id: t.id, order_id: orNull(t.orderId), title: t.title, assignee_id: t.assigneeId, due: t.due, status: t.status, created_at: t.createdAt })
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
    // The logo is the company's own upload, not part of the sample, so a restore leaves it.
    const logo = existing && (await data.one("tenant_settings")) ? (await loadSettings(data)).branding.logo : ""
    if (existing) await updateTenant(sample.id, { name: sample.name, plan: "sample", status: "active" })
    else await insertTenant({ id: sample.id, name: sample.name, slug: sample.slug, plan: "sample", status: "active", isSample: true, createdAt: new Date().toISOString() })
    for (const table of TENANT_TABLES) if (!KEPT.includes(table)) await data.remove(table)
    db.settings.branding.logo = logo
    await writeBooks(data, db, hashes)
    return true
  })
}

export async function seedAll() {
  for (const sample of SAMPLES) await restoreSample(sample.id)
}
