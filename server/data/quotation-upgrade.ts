// One-time move to quotations that can be rejected and carry their own VAT rate. SQLite cannot change
// a column's allowed values in place, so the quotation tables are rebuilt, with a backup first.
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"

const columnsOf = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

/** The rate the company charges, in hundredths of a percent, as its settings say. */
const COMPANY_RATE = "CAST(ROUND(COALESCE((SELECT json_extract(s.data, '$.vatRate') FROM tenant_settings s WHERE s.tenant_id = q.tenant_id), 0) * 100) AS INTEGER)"

export interface QuotationUpgrade {
  backup: string
}

/**
 * Stops, changing nothing, when one quotation already has more than one order. An order can come from
 * a quotation only once, and the database now says so. The orders table is named so the check can
 * also run on the table a move to companies has just put aside.
 */
export function assertOneOrderPerQuotation(database: Database.Database, orders = "orders") {
  if (!columnsOf(database, orders).includes("quotation_id")) return
  const rows = database
    .prepare(`SELECT quotation_id AS quote, group_concat(id, ', ') AS ids FROM ${orders} WHERE quotation_id IS NOT NULL AND quotation_id <> '' GROUP BY ${columnsOf(database, orders).includes("tenant_id") ? "tenant_id, " : ""}quotation_id HAVING COUNT(*) > 1`)
    .all() as { quote: string; ids: string }[]
  if (rows.length) {
    throw new Error(
      `Quotations with more than one order, which is not allowed: ${rows.map((row) => `${row.quote} (${row.ids})`).join("; ")}. ` +
        "No quotation or order was changed. Clear the quotation on all but one of those orders, then start again.",
    )
  }
}

/** Gives every quotation the company's VAT rate, for a database that has none yet. Converted ones keep their order's rate. */
export function freezeQuotationVat(database: Database.Database) {
  database.exec(`UPDATE quotations AS q SET vat_rate_bp = COALESCE((SELECT o.vat_rate_bp FROM orders o WHERE o.tenant_id = q.tenant_id AND o.id = q.order_id), ${COMPANY_RATE})`)
}

/** Returns what was done, or null when there was nothing to do. */
export function upgradeQuotations(database: Database.Database, schema: string, backupDir: string): QuotationUpgrade | null {
  if (!columnsOf(database, "tenants").length || !columnsOf(database, "quotations").length) return null
  const old = () => !columnsOf(database, "quotations").includes("vat_rate_bp")
  assertOneOrderPerQuotation(database)
  if (!old()) return null

  fs.mkdirSync(backupDir, { recursive: true })
  const backup = path.join(backupDir, `giftcity-before-quotations-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.sqlite`)
  database.prepare("VACUUM INTO ?").run(backup)

  const enforced = database.pragma("foreign_keys", { simple: true })
  database.pragma("foreign_keys = OFF")
  // Keeps other tables' links pointing at a table's name while it is rebuilt under that name.
  database.pragma("legacy_alter_table = ON")
  try {
    database
      .transaction(() => {
        // Another process may have finished while this one waited for the lock.
        if (!old()) return
        database.exec("DROP INDEX IF EXISTS ix_quotations_customer")
        for (const table of ["quotation_items", "quotations"]) database.exec(`ALTER TABLE ${table} RENAME TO old_${table}`)
        database.exec(schema)
        const count = (name: string) => (database.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n
        for (const table of ["quotations", "quotation_items"]) {
          const wanted = new Set(columnsOf(database, table))
          const columns = columnsOf(database, `old_${table}`).filter((column) => wanted.has(column))
          database.exec(`INSERT INTO ${table} (${columns.join(",")}) SELECT ${columns.join(",")} FROM old_${table}`)
          if (count(table) !== count(`old_${table}`)) throw new Error(`Not every row of ${table} was copied.`)
        }
        freezeQuotationVat(database)
        // Children first.
        for (const table of ["quotation_items", "quotations"]) database.exec(`DROP TABLE old_${table}`)
        const broken = database.pragma("foreign_key_check") as unknown[]
        if (broken.length) throw new Error(`The upgrade would leave ${broken.length} broken links.`)
      })
      .immediate()
  } finally {
    database.pragma("legacy_alter_table = OFF")
    database.pragma(`foreign_keys = ${enforced ? "ON" : "OFF"}`)
  }
  return { backup }
}
