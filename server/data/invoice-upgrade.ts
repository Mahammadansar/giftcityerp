// One-time addition of an invoice number and date to orders. Both are new columns, so no record is
// rewritten: every existing order ends up with no invoice yet, and is numbered when its invoice is first
// opened. A copy of the database is saved first. Running it again finds the columns and does nothing.
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"

const columnsOf = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

/** Added in this order. The definitions are the ones schema.sql uses. */
const ADDED = [
  ["invoice_no", "TEXT NOT NULL DEFAULT ''"],
  ["invoice_date", "TEXT NOT NULL DEFAULT ''"],
] as const

const missing = (database: Database.Database) => {
  const have = columnsOf(database, "orders")
  return have.length ? ADDED.filter(([column]) => !have.includes(column)) : []
}

/**
 * One invoice number per company, with any number of orders still without one. It is made after the schema
 * and not in it, because the earlier upgrades run the schema on layouts that do not have the column yet.
 */
export function indexInvoiceNumbers(database: Database.Database) {
  database.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_invoice_no ON orders (tenant_id, invoice_no) WHERE invoice_no <> ''")
}

export interface InvoiceUpgrade {
  backup: string
}

/** Returns what was done, or null when there was nothing to do. */
export function upgradeInvoices(database: Database.Database, backupDir: string): InvoiceUpgrade | null {
  if (!missing(database).length) return null
  fs.mkdirSync(backupDir, { recursive: true })
  const backup = path.join(backupDir, `giftcity-before-invoice-numbers-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.sqlite`)
  database.prepare("VACUUM INTO ?").run(backup)
  database
    .transaction(() => {
      // Another process may have finished while this one waited for the lock.
      for (const [column, definition] of missing(database)) database.exec(`ALTER TABLE orders ADD COLUMN ${column} ${definition}`)
    })
    .immediate()
  return { backup }
}
