import bcrypt from "bcrypt"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import { seedDb } from "../src/data/seed.ts"
import { sql } from "./db.ts"
import { fils, insert, orNull, saveActivity, saveDelivery, saveOrder, savePayment, saveQuotation } from "./records.ts"

const BCRYPT_ROUNDS = 10

/** Parents last, so a wipe removes child rows first. */
export const TABLES = ["activities", "tasks", "expenses", "deliveries", "payments", "order_items", "orders", "quotation_items", "quotations", "users", "customers"]

/** Replaces the database records with the sample company. Sessions are kept. */
export function seedAll() {
  const db = seedDb()
  const hashes = new Map(db.users.map((user) => [user.id, bcrypt.hashSync(DEMO_PASSWORD, BCRYPT_ROUNDS)]))

  sql.transaction(() => {
    sql.pragma("defer_foreign_keys = ON")
    for (const table of TABLES) sql.prepare(`DELETE FROM ${table}`).run()
    for (const c of db.customers) {
      insert("customers", { id: c.id, company: c.company, contact: c.contact, phone: c.phone, email: c.email, address: c.address, sector: c.sector, salesperson_id: c.salespersonId })
    }
    for (const u of db.users) {
      insert("users", { id: u.id, name: u.name, email: u.email, password_hash: hashes.get(u.id)!, role: u.role, title: u.title, customer_id: orNull(u.customerId) })
    }
    db.quotations.forEach(saveQuotation)
    db.orders.forEach(saveOrder)
    db.payments.forEach(savePayment)
    db.deliveries.forEach(saveDelivery)
    for (const e of db.expenses) {
      insert("expenses", { id: e.id, date: e.date, category: e.category, amount_fils: fils(e.amount), note: e.note, order_id: orNull(e.orderId), supplier_id: orNull(e.supplierId), purchase_id: orNull(e.purchaseId), recorded_by: e.recordedBy })
    }
    for (const t of db.tasks) {
      insert("tasks", { id: t.id, order_id: orNull(t.orderId), title: t.title, assignee_id: t.assigneeId, due: t.due, status: t.status, created_at: t.createdAt })
    }
    // Reversed, so entries with the same time list in the sample's order.
    for (const entry of db.activities.toReversed()) saveActivity(entry, null)
  })()
}
