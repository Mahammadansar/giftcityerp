// The only file that talks to SQLite. A Postgres adapter would replace it and keep the same Driver.
import { AsyncLocalStorage } from "node:async_hooks"
import fs from "node:fs"
import path from "node:path"
import Database from "better-sqlite3"
import type { Driver, Row, Value } from "./driver.ts"
import { migrateToTenants } from "./migrate.ts"
import { upgrade } from "../upgrade.ts"
import { backupBeforeAttendance } from "./attendance-upgrade.ts"
import { indexInvoiceNumbers, upgradeInvoices } from "./invoice-upgrade.ts"
import { upgradeNotices } from "./notice-upgrade.ts"
import { upgradeQuotations } from "./quotation-upgrade.ts"
import { upgradeStockPrices } from "./stock-prices-upgrade.ts"
import { upgradeToStock } from "./stock-upgrade.ts"

const root = path.resolve(import.meta.dirname, "..", "..")

/** GIFTCITY_DATA_DIR lets a test run use a throwaway folder. */
export const DATA_DIR = path.resolve(process.env.GIFTCITY_DATA_DIR || path.join(root, "data"))

fs.mkdirSync(DATA_DIR, { recursive: true })

export const sql = new Database(path.join(DATA_DIR, "giftcity.sqlite"))
sql.pragma("journal_mode = WAL")
sql.pragma("foreign_keys = ON")

const schema = fs.readFileSync(path.join(import.meta.dirname, "schema.sql"), "utf8")
const backups = path.join(DATA_DIR, "backups")
// First, because a later step may run the schema, which would create the tables before the copy is taken.
const attendance = backupBeforeAttendance(sql, backups)
if (attendance) console.log(`Adding attendance. The earlier copy is saved at ${attendance.backup}`)
const backup = migrateToTenants(sql, schema, backups)
if (backup) console.log(`Moved the database to the multi-company layout. The earlier copy is saved at ${backup}`)
// Before the schema runs, because the schema indexes tables this step creates.
const stock = upgradeToStock(sql, schema, backups)
if (stock) {
  console.log(`Moved products and stock to the new layout.${stock.backup ? ` The earlier copy is saved at ${stock.backup}` : ""}`)
  for (const note of stock.notes) console.log(`  ${note}`)
}
// New columns on tables that already exist, before the schema indexes them.
upgrade(sql)
const quotations = upgradeQuotations(sql, schema, backups)
if (quotations) console.log(`Quotations can now be rejected and carry their own VAT rate. The earlier copy is saved at ${quotations.backup}`)
// The selling price and estimate columns, with a copy of the database saved first.
const prices = upgradeStockPrices(sql, backups)
if (prices) console.log(`Stock items can now have a selling price and an estimated quantity. The earlier copy is saved at ${prices.backup}`)
// Notices that can also be a test message, with a copy of the database saved first.
const notices = upgradeNotices(sql, schema, backups)
if (notices) console.log(`WhatsApp notices can now be test messages. The earlier copy is saved at ${notices.backup}`)
// The invoice number and date on an order, with a copy of the database saved first.
const invoices = upgradeInvoices(sql, backups)
if (invoices) console.log(`Orders can now carry an invoice number and date. The earlier copy is saved at ${invoices.backup}`)
sql.exec(schema)
indexInvoiceNumbers(sql)

/**
 * There is one connection, so work is queued. A transaction holds the queue until it ends,
 * which stops another request's statements from running inside it. Calls made from within
 * a transaction run at once, as part of it.
 */
const inTransaction = new AsyncLocalStorage<boolean>()
let tail: Promise<unknown> = Promise.resolve()

function queued<T>(work: () => T | Promise<T>): Promise<T> {
  if (inTransaction.getStore()) return Promise.resolve().then(work)
  const result = tail.then(work)
  tail = result.catch(() => undefined)
  return result
}

export const driver: Driver = {
  all: (query: string, params: Value[] = []) => queued(() => sql.prepare(query).all(...params) as Row[]),
  run: (query: string, params: Value[] = []) => queued(() => sql.prepare(query).run(...params).changes),
  transaction<T>(work: () => Promise<T>): Promise<T> {
    if (inTransaction.getStore()) return work()
    return queued(async () => {
      sql.exec("BEGIN IMMEDIATE")
      try {
        const result = await inTransaction.run(true, work)
        sql.exec("COMMIT")
        return result
      } catch (error) {
        sql.exec("ROLLBACK")
        throw error
      }
    })
  },
}
