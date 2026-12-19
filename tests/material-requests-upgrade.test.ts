// A database made before material requests existed. The table is new, so nothing is rewritten: the schema
// adds it, and every existing record stays as it was.
import fs from "node:fs"
import path from "node:path"
import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"

// The schema file is CRLF in a Windows working copy, so line ends are made alike before it is matched.
const NEW = fs.readFileSync(path.join(import.meta.dirname, "..", "server/data/schema.sql"), "utf8").replaceAll("\r\n", "\n")
const BEFORE = NEW.replace(/-- A production manager's ask[\s\S]*?CREATE INDEX IF NOT EXISTS ix_material_requests_stock[^\n]*\n\n/, "")

/** Every table with its columns, and every index with its columns and whether it is unique. */
function layout(database: Database.Database) {
  const tables = (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name)
  return tables.map((table) => ({
    table,
    columns: (database.pragma(`table_info(${table})`) as { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }[]).map(({ name, type, notnull, dflt_value, pk }) => [name, type, notnull, dflt_value, pk]),
    indexes: (database.pragma(`index_list(${table})`) as { name: string; unique: number; partial: number }[])
      .map((index) => ({ unique: index.unique, partial: index.partial, columns: (database.pragma(`index_info(${index.name})`) as { name: string }[]).map((column) => column.name) }))
      .sort((a, b) => a.columns.join().localeCompare(b.columns.join())),
  }))
}

function oldDatabase() {
  const database = new Database(":memory:")
  database.pragma("foreign_keys = OFF")
  database.exec(BEFORE)
  database.exec(`INSERT INTO tenants VALUES ('a','Acme','acme','sample','active',0,'2026-01-01')`)
  database.exec(`INSERT INTO suppliers (tenant_id, id, name, contact, phone, email, category) VALUES ('a','s-1','Mug Co','','','','')`)
  return database
}

describe("adding material requests to an older database", () => {
  it("starts from a layout without the table", () => {
    const database = oldDatabase()
    expect(layout(database).map((entry) => entry.table)).not.toContain("material_requests")
  })

  it("ends with the same tables, columns and indexes as a new database", () => {
    const upgraded = oldDatabase()
    upgraded.exec(NEW)
    const fresh = new Database(":memory:")
    fresh.exec(NEW)
    expect(layout(upgraded)).toEqual(layout(fresh))
    expect(layout(upgraded).map((entry) => entry.table)).toContain("material_requests")
  })

  it("keeps every record that was there", () => {
    const database = oldDatabase()
    database.exec(NEW)
    expect(database.prepare("SELECT name FROM suppliers").all()).toEqual([{ name: "Mug Co" }])
  })

  it("does nothing the second time", () => {
    const database = oldDatabase()
    database.exec(NEW)
    const once = layout(database)
    database.exec(NEW)
    expect(layout(database)).toEqual(once)
  })

  it("refuses a request for nothing, or in a status that does not exist", () => {
    const database = new Database(":memory:")
    database.pragma("foreign_keys = OFF")
    database.exec(NEW)
    const insert = (qty: number, status: string) =>
      database.exec(`INSERT INTO material_requests (tenant_id, id, stock_id, qty, needed_by, note, status, requested_by, requested_at) VALUES ('a','MR-1','m-1',${qty},'2026-12-30','','${status}','u-1','2026-12-19')`)
    expect(() => insert(0, "requested")).toThrow()
    expect(() => insert(5, "received")).toThrow()
    expect(() => insert(5, "requested")).not.toThrow()
  })
})
