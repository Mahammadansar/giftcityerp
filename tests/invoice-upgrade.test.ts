// A database made before an order could carry an invoice number and date.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import { afterAll, describe, expect, it } from "vitest"
import { indexInvoiceNumbers, upgradeInvoices } from "../server/data/invoice-upgrade.ts"

// The schema file is CRLF in a Windows working copy, so line ends are made alike before it is matched.
const NEW = fs.readFileSync(path.join(import.meta.dirname, "..", "server/data/schema.sql"), "utf8").replaceAll("\r\n", "\n")
// The layout as it was before: the same schema without the two columns.
const BEFORE = NEW.replace(/\s*-- Empty until the invoice is first opened[^\n]*\n[^\n]*invoice_no[^\n]*\n\s*invoice_no[^\n]*\n\s*invoice_date[^\n]*\n/, "\n")

const dirs: string[] = []
const opened: Database.Database[] = []
afterAll(() => {
  for (const database of opened) database.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

const order = (id: string, tenant = "a") =>
  `INSERT INTO orders (tenant_id, id, customer_id, salesperson_id, created_at, delivery_date, stage, discount_fils, vat_rate_bp, instructions, address, artwork_status, artwork_note, production_team,
     qc_design, qc_quantity, qc_logo, qc_print, qc_damage, qc_packaging, qc_approved_by) VALUES ('${tenant}','${id}','c-1','u-1','2026-11-01','2026-11-20','confirmed',0,0,'','','awaiting','','Print Bay',0,0,0,0,0,0,'')`

function before() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giftcity-invoice-"))
  dirs.push(dir)
  const database = new Database(path.join(dir, "giftcity.sqlite"))
  opened.push(database)
  // The people the orders point at are not part of what is being checked.
  database.pragma("foreign_keys = OFF")
  database.exec(BEFORE)
  database.exec(`INSERT INTO tenants VALUES ('a','Acme','acme','sample','active',0,'2026-01-01'); INSERT INTO tenants VALUES ('b','Beta','beta','sample','active',0,'2026-01-01');`)
  database.exec([order("ORD-2026-00001"), order("ORD-2026-00002"), order("ORD-2026-00001", "b")].join(";\n"))
  return { database, backups: path.join(dir, "backups") }
}

const columns = (database: Database.Database, table = "orders") => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)
const orders = (database: Database.Database) => database.prepare("SELECT * FROM orders ORDER BY tenant_id, id").all() as Record<string, unknown>[]
const NEW_COLUMNS = ["invoice_no", "invoice_date"]
const old = (rows: Record<string, unknown>[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !NEW_COLUMNS.includes(key))))

describe("adding the invoice number and date to orders", () => {
  it("starts from a layout without the columns", () => {
    const { database } = before()
    for (const column of NEW_COLUMNS) expect(columns(database)).not.toContain(column)
  })

  it("saves a copy first, keeps every order, and leaves each with no invoice yet", () => {
    const { database, backups } = before()
    const rows = orders(database)
    const result = upgradeInvoices(database, backups)!
    expect(fs.existsSync(result.backup)).toBe(true)
    expect(path.dirname(result.backup)).toBe(backups)
    // The copy is the database as it was.
    const saved = new Database(result.backup, { readonly: true })
    expect(columns(saved)).not.toContain("invoice_no")
    expect((saved.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n).toBe(3)
    saved.close()

    const after = orders(database)
    expect(old(after)).toEqual(rows)
    expect(after.map((row) => [row.invoice_no, row.invoice_date])).toEqual([["", ""], ["", ""], ["", ""]])
  })

  it("ends with the same columns as a new database", () => {
    const { database, backups } = before()
    upgradeInvoices(database, backups)
    const fresh = new Database(":memory:")
    fresh.exec(NEW)
    expect(columns(database).toSorted()).toEqual(columns(fresh).toSorted())
    fresh.close()
  })

  it("indexes the number after the schema, one number per company, and again without harm", () => {
    const { database, backups } = before()
    upgradeInvoices(database, backups)
    database.exec(NEW)
    indexInvoiceNumbers(database)
    indexInvoiceNumbers(database)
    database.prepare("UPDATE orders SET invoice_no = 'INV-2026-00001', invoice_date = '2026-12-01' WHERE tenant_id = 'a' AND id = 'ORD-2026-00001'").run()
    // The same number in another company is fine. In the same company it is not.
    database.prepare("UPDATE orders SET invoice_no = 'INV-2026-00001' WHERE tenant_id = 'b'").run()
    expect(() => database.prepare("UPDATE orders SET invoice_no = 'INV-2026-00001' WHERE tenant_id = 'a' AND id = 'ORD-2026-00002'").run()).toThrow()
    // Any number of orders can still have none.
    database.prepare("UPDATE orders SET invoice_no = '' WHERE tenant_id = 'b'").run()
    database.prepare("UPDATE orders SET invoice_no = '' WHERE tenant_id = 'a' AND id = 'ORD-2026-00001'").run()
    expect(database.prepare("SELECT COUNT(*) AS n FROM orders WHERE invoice_no = ''").get()).toEqual({ n: 3 })
  })

  it("ends with the same tables, columns and indexes as a new database", () => {
    const { database, backups } = before()
    upgradeInvoices(database, backups)
    database.exec(NEW)
    indexInvoiceNumbers(database)
    const fresh = new Database(":memory:")
    fresh.exec(NEW)
    indexInvoiceNumbers(fresh)
    const shape = (db: Database.Database) => ({
      tables: (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(({ name }) => [name, columns(db, name).toSorted()]),
      indexes: (db.prepare("SELECT tbl_name, name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name").all() as object[]),
    })
    expect(shape(database)).toEqual(shape(fresh))
    expect(shape(database).indexes).toContainEqual(expect.objectContaining({ name: "ux_orders_invoice_no", tbl_name: "orders" }))
    fresh.close()
  })

  it("does nothing the second time, and saves no second copy", () => {
    const { database, backups } = before()
    expect(upgradeInvoices(database, backups)).not.toBeNull()
    database.prepare("UPDATE orders SET invoice_no = 'INV-26-00001', invoice_date = '2026-12-01' WHERE tenant_id = 'a' AND id = 'ORD-2026-00001'").run()
    const rows = orders(database)
    expect(upgradeInvoices(database, backups)).toBeNull()
    expect(orders(database)).toEqual(rows)
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it("leaves a database with no orders table alone", () => {
    const database = new Database(":memory:")
    expect(upgradeInvoices(database, path.join(os.tmpdir(), "giftcity-never"))).toBeNull()
    database.close()
  })
})
