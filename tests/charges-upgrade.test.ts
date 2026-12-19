// A database made before charges existed. The two tables are new, so nothing is rewritten: the schema
// adds them, and every order and quotation stays as it was, with no charges.
import fs from "node:fs"
import path from "node:path"
import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"

// The schema file is CRLF in a Windows working copy, so line ends are made alike before it is matched.
const NEW = fs.readFileSync(path.join(import.meta.dirname, "..", "server/data/schema.sql"), "utf8").replaceAll("\r\n", "\n")
const BEFORE = NEW.replace(/-- A charge, such as printing[\s\S]*?CREATE TABLE IF NOT EXISTS order_charges \([\s\S]*?\n\);\n\n/, "")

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

describe("adding charges to an older database", () => {
  it("starts from a layout without the tables", () => {
    const tables = layout(oldDatabase()).map((entry) => entry.table)
    expect(tables).not.toContain("order_charges")
    expect(tables).not.toContain("quotation_charges")
  })

  it("ends with the same tables, columns and indexes as a new database", () => {
    const upgraded = oldDatabase()
    upgraded.exec(NEW)
    const fresh = new Database(":memory:")
    fresh.exec(NEW)
    expect(layout(upgraded)).toEqual(layout(fresh))
    expect(layout(upgraded).map((entry) => entry.table)).toEqual(expect.arrayContaining(["order_charges", "quotation_charges"]))
  })

  it("keeps every record that was there, and a second run does nothing", () => {
    const database = oldDatabase()
    database.exec(NEW)
    const once = layout(database)
    database.exec(NEW)
    expect(layout(database)).toEqual(once)
    expect(database.prepare("SELECT name FROM suppliers").all()).toEqual([{ name: "Mug Co" }])
  })

  it("refuses a charge for no quantity", () => {
    const database = new Database(":memory:")
    database.pragma("foreign_keys = OFF")
    database.exec(NEW)
    const insert = (qty: number) => database.exec(`INSERT INTO order_charges VALUES ('a','O-1',0,'Printing charges',${qty},250)`)
    expect(() => insert(0)).toThrow()
    expect(() => insert(5)).not.toThrow()
  })
})
