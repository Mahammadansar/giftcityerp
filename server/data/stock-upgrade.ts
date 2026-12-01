// One-time move to the stock layout. Products leave the company settings for their own table,
// materials are linked to them by id, and open orders reserve what they need.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"

/** Rebuilt because their columns, checks, or links change. SQLite cannot alter those in place. Parents come first. */
const REBUILT = ["stock_items", "purchases", "order_items", "quotation_items", "purchase_lines", "stock_moves", "expenses"]

const columnsOf = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

export interface StockUpgrade {
  /** Where the earlier database was saved, or "" when an earlier step had just saved one. */
  backup: string
  /** Things the owner should know: links that could not be made or had to be cleared. */
  notes: string[]
}

/** Clears links from expenses to suppliers and purchases that were never recorded. The expense itself stays. */
export function unlinkMissing(database: Database.Database): string[] {
  const notes: string[] = []
  for (const [column, table] of [["supplier_id", "suppliers"], ["purchase_id", "purchases"]] as const) {
    const dangling = `${column} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.tenant_id = expenses.tenant_id AND t.id = expenses.${column})`
    for (const row of database.prepare(`SELECT tenant_id, id, ${column} AS link FROM expenses WHERE ${dangling}`).all() as { tenant_id: string; id: string; link: string }[]) {
      notes.push(`${row.tenant_id}: expense ${row.id} pointed to ${row.link}, which is not on record, so the link was cleared.`)
    }
    database.exec(`UPDATE expenses SET ${column} = NULL WHERE ${dangling}`)
  }
  return notes
}

interface CatalogEntry {
  name: string
  category?: string
  technique?: string
  qty?: number
  unitPrice?: number
  unitCost?: number
}

/** Returns what was done, or null when there was nothing to do. */
export function upgradeToStock(database: Database.Database, schema: string, backupDir: string): StockUpgrade | null {
  const items = columnsOf(database, "order_items")
  if (!columnsOf(database, "tenants").length || !items.length) return null
  const oldLayout = () => !columnsOf(database, "order_items").includes("product_id")
  const waiting = () => database.prepare("SELECT tenant_id, data FROM tenant_settings WHERE json_type(data, '$.catalog') IS NOT NULL").all() as { tenant_id: string; data: string }[]
  if (!oldLayout() && !waiting().length) return null

  let backup = ""
  if (oldLayout()) {
    fs.mkdirSync(backupDir, { recursive: true })
    backup = path.join(backupDir, `giftcity-before-stock-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.sqlite`)
    database.prepare("VACUUM INTO ?").run(backup)
  }

  const notes: string[] = []
  const enforced = database.pragma("foreign_keys", { simple: true })
  database.pragma("foreign_keys = OFF")
  // Keeps other tables' links pointing at a table's name while it is rebuilt under that name.
  database.pragma("legacy_alter_table = ON")
  try {
    database
      .transaction(() => {
        // Another process may have finished while this one waited for the lock.
        const rebuilding = oldLayout()
        const present = rebuilding ? REBUILT.filter((table) => columnsOf(database, table).length) : []
        if (rebuilding) {
          for (const column of ["cancelled_at", "cancelled_by", "cancel_reason"]) {
            if (!columnsOf(database, "orders").includes(column)) database.exec(`ALTER TABLE orders ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`)
          }
          database.exec("DROP INDEX IF EXISTS ix_expenses_date")
          for (const table of present) database.exec(`ALTER TABLE ${table} RENAME TO old_${table}`)
          database.exec(schema)
          const count = (name: string) => (database.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n
          for (const table of present) {
            const wanted = new Set(columnsOf(database, table))
            const columns = columnsOf(database, `old_${table}`).filter((column) => wanted.has(column))
            // rowid kept the order movements were saved in.
            const ordered = table === "stock_moves"
            database.exec(`INSERT INTO ${table} (${columns.join(",")}${ordered ? ",seq" : ""}) SELECT ${columns.join(",")}${ordered ? ",rowid" : ""} FROM old_${table}`)
            if (count(table) !== count(`old_${table}`)) throw new Error(`Not every row of ${table} was copied.`)
          }
        } else {
          database.exec(schema)
        }

        const companies = waiting()
        const addProduct = database.prepare(
          "INSERT OR IGNORE INTO products (tenant_id, id, position, name, category, technique, default_qty, unit_price_fils, unit_cost_fils) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        for (const company of companies) {
          const { catalog, ...settings } = JSON.parse(company.data) as { catalog: CatalogEntry[] }
          for (const [position, entry] of catalog.entries()) {
            addProduct.run(
              company.tenant_id, `prd-${randomUUID().slice(0, 12)}`, position, entry.name, entry.category || "General", entry.technique || "Customization",
              entry.qty || 1, Math.round((entry.unitPrice || 0) * 100), Math.round((entry.unitCost || 0) * 100),
            )
          }
          database.prepare("UPDATE tenant_settings SET data = ? WHERE tenant_id = ?").run(JSON.stringify(settings), company.tenant_id)
          // Names are matched this once. From here on, lines and materials are linked by id.
          for (const table of ["order_items", "quotation_items"]) {
            database
              .prepare(`UPDATE ${table} SET product_id = (SELECT p.id FROM products p WHERE p.tenant_id = ${table}.tenant_id AND p.name = ${table}.name) WHERE tenant_id = ? AND product_id IS NULL`)
              .run(company.tenant_id)
          }
        }

        if (present.includes("stock_items")) {
          database.exec(`INSERT INTO product_materials (tenant_id, product_id, stock_id, qty)
            SELECT s.tenant_id, p.id, s.id, 1 FROM old_stock_items s JOIN products p ON p.tenant_id = s.tenant_id AND p.name = s.covers`)
          const unmatched = database
            .prepare("SELECT s.tenant_id, s.name, s.covers FROM old_stock_items s WHERE s.covers <> '' AND NOT EXISTS (SELECT 1 FROM products p WHERE p.tenant_id = s.tenant_id AND p.name = s.covers)")
            .all() as { tenant_id: string; name: string; covers: string }[]
          for (const row of unmatched) notes.push(`${row.tenant_id}: ${row.name} was for "${row.covers}", which is not a product. Add it to a bill of materials by hand.`)
        }

        for (const company of companies) {
          database
            .prepare(`INSERT OR IGNORE INTO stock_reservations (tenant_id, order_id, order_item_id, stock_id, qty, status)
              SELECT i.tenant_id, i.order_id, i.id, m.stock_id, i.qty * m.qty, 'held'
              FROM order_items i
              JOIN orders o ON o.tenant_id = i.tenant_id AND o.id = i.order_id
              JOIN product_materials m ON m.tenant_id = i.tenant_id AND m.product_id = i.product_id
              WHERE i.tenant_id = ? AND o.stage <> 'delivered' AND o.cancelled_at = ''`)
            .run(company.tenant_id)
        }

        notes.push(...unlinkMissing(database))
        // Children first.
        for (const table of present.toReversed()) database.exec(`DROP TABLE old_${table}`)
        const broken = database.pragma("foreign_key_check") as unknown[]
        if (broken.length) throw new Error(`The upgrade would leave ${broken.length} broken links.`)
      })
      .immediate()
  } finally {
    database.pragma("legacy_alter_table = OFF")
    database.pragma(`foreign_keys = ${enforced ? "ON" : "OFF"}`)
  }
  return { backup, notes }
}
