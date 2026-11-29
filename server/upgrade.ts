import type Database from "better-sqlite3"

const VOID_COLUMNS = ["voided_at", "voided_by", "void_reason"]

/**
 * Brings a database made by an earlier version up to date. schema.sql only creates missing tables,
 * so new columns are added here. It never removes or rewrites records, and is safe to run again.
 */
export function upgrade(database: Database.Database) {
  database
    .transaction(() => {
      const columns = new Set((database.pragma("table_info(payments)") as { name: string }[]).map((column) => column.name))
      for (const name of VOID_COLUMNS) {
        if (!columns.has(name)) database.exec(`ALTER TABLE payments ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`)
      }
    })
    .immediate()
}
