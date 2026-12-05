import type Database from "better-sqlite3"

const VOID_COLUMNS = ["voided_at", "voided_by", "void_reason"]

/** Columns added since a table was first made: the table, the column, and its definition. */
const ADDED: [table: string, column: string, definition: string][] = [
  ...VOID_COLUMNS.map((name): [string, string, string] => ["payments", name, "TEXT NOT NULL DEFAULT ''"]),
  // A customer is never deleted, because orders link to it. It is switched off instead.
  ["customers", "active", "INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))"],
  // WhatsApp stage notices: a staff member's number, and who recorded their agreement and when.
  ["users", "phone", "TEXT NOT NULL DEFAULT ''"],
  ["users", "whatsapp_consent_at", "TEXT NOT NULL DEFAULT ''"],
  ["users", "whatsapp_consent_by", "TEXT NOT NULL DEFAULT ''"],
  // When the person turned WhatsApp messages off themselves. NULL means never.
  ["users", "whatsapp_withdrawn_at", "TEXT"],
]

/**
 * Brings a database made by an earlier version up to date. schema.sql only creates missing tables,
 * so new columns are added here. It never removes or rewrites records, and is safe to run again.
 * A table that does not exist yet is left for the schema to create.
 */
export function upgrade(database: Database.Database) {
  database
    .transaction(() => {
      for (const [table, column, definition] of ADDED) {
        const columns = new Set((database.pragma(`table_info(${table})`) as { name: string }[]).map((entry) => entry.name))
        if (columns.size && !columns.has(column)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
      }
    })
    .immediate()
}
