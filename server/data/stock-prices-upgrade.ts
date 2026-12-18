// One-time addition of a selling price and an "estimate" flag to stock items. Both are new columns, so
// no record is rewritten: every item ends up with no selling price and not an estimate. A copy of the
// database is saved first. Running it again finds the columns and does nothing.
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"

const columnsOf = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

/** Added in this order. The definitions are the ones schema.sql uses. */
const ADDED = [
  ["selling_price_fils", "BIGINT CHECK (selling_price_fils >= 0)"],
  ["on_hand_estimated", "INTEGER NOT NULL DEFAULT 0 CHECK (on_hand_estimated IN (0,1))"],
] as const

const missing = (database: Database.Database) => {
  const have = columnsOf(database, "stock_items")
  return have.length ? ADDED.filter(([column]) => !have.includes(column)) : []
}

export interface StockPricesUpgrade {
  backup: string
}

/** Returns what was done, or null when there was nothing to do. */
export function upgradeStockPrices(database: Database.Database, backupDir: string): StockPricesUpgrade | null {
  if (!missing(database).length) return null
  fs.mkdirSync(backupDir, { recursive: true })
  const backup = path.join(backupDir, `giftcity-before-stock-prices-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.sqlite`)
  database.prepare("VACUUM INTO ?").run(backup)
  database
    .transaction(() => {
      // Another process may have finished while this one waited for the lock.
      for (const [column, definition] of missing(database)) database.exec(`ALTER TABLE stock_items ADD COLUMN ${column} ${definition}`)
    })
    .immediate()
  return { backup }
}
