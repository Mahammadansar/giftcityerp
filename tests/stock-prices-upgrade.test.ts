// A database made before stock items had a selling price and an estimate flag.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import { afterAll, describe, expect, it } from "vitest"
import { upgradeStockPrices } from "../server/data/stock-prices-upgrade.ts"

const NEW = fs.readFileSync(path.join(import.meta.dirname, "..", "server/data/schema.sql"), "utf8")
// The layout as it was before: the same schema without the two new columns.
const BEFORE = NEW.replace(/\s*-- A reference price[^\n]*\n\s*selling_price_fils[^\n]*\n\s*-- 1 while[^\n]*\n\s*on_hand_estimated[^\n]*\n/, "\n")

const dirs: string[] = []
const opened: Database.Database[] = []
afterAll(() => {
  for (const database of opened) database.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

function before() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giftcity-prices-"))
  dirs.push(dir)
  const database = new Database(path.join(dir, "giftcity.sqlite"))
  opened.push(database)
  database.pragma("foreign_keys = ON")
  database.exec(BEFORE)
  database.exec(`
    INSERT INTO tenants VALUES ('a','Acme','acme','sample','active',0,'2026-01-01');
    INSERT INTO suppliers (tenant_id, id, name, contact, phone, email, category) VALUES ('a','s-1','Blanks Co','','','','Blanks');
    INSERT INTO stock_items (tenant_id, id, sku, name, unit, on_hand, damaged, reorder_level, purchase_price_fils, supplier_id) VALUES ('a','st-mug','MUG','Mug blank','pcs',40,3,10,800,'s-1');
    INSERT INTO stock_items (tenant_id, id, sku, name, unit, on_hand, damaged, reorder_level, purchase_price_fils, supplier_id) VALUES ('a','st-ink','INK','Ink','ml',-5,0,0,200,NULL);
    INSERT INTO stock_moves (tenant_id, id, stock_id, date, kind, qty, note, actor) VALUES ('a','mov-1','st-mug','2026-11-01','in',40,'Opening','Mariam');
  `)
  return { database, backups: path.join(dir, "backups") }
}

const columns = (database: Database.Database) => (database.pragma("table_info(stock_items)") as { name: string }[]).map((column) => column.name)
const items = (database: Database.Database) => database.prepare("SELECT * FROM stock_items ORDER BY id").all() as Record<string, unknown>[]

describe("adding the selling price and the estimate flag", () => {
  it("starts from a layout without the columns", () => {
    expect(columns(before().database)).not.toContain("selling_price_fils")
    expect(columns(before().database)).not.toContain("on_hand_estimated")
  })

  it("saves a copy first, keeps every record, and leaves each item with no price and no estimate", () => {
    const { database, backups } = before()
    const rows = items(database)
    const result = upgradeStockPrices(database, backups)!
    expect(fs.existsSync(result.backup)).toBe(true)
    expect(path.dirname(result.backup)).toBe(backups)
    // The copy is the database as it was.
    const saved = new Database(result.backup, { readonly: true })
    expect(columns(saved)).not.toContain("selling_price_fils")
    expect((saved.prepare("SELECT COUNT(*) AS n FROM stock_items").get() as { n: number }).n).toBe(2)
    saved.close()

    const after = items(database)
    expect(after.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !["selling_price_fils", "on_hand_estimated"].includes(key))))).toEqual(rows)
    expect(after.map((row) => [row.selling_price_fils, row.on_hand_estimated])).toEqual([[null, 0], [null, 0]])
    expect((database.prepare("SELECT COUNT(*) AS n FROM stock_moves").get() as { n: number }).n).toBe(1)
    expect(database.pragma("foreign_key_check")).toEqual([])
  })

  it("ends with the same columns as a new database", () => {
    const { database, backups } = before()
    upgradeStockPrices(database, backups)
    const fresh = new Database(":memory:")
    fresh.exec(NEW)
    expect(columns(database).toSorted()).toEqual(columns(fresh).toSorted())
    fresh.close()
  })

  it("does nothing the second time, and saves no second copy", () => {
    const { database, backups } = before()
    expect(upgradeStockPrices(database, backups)).not.toBeNull()
    database.prepare("UPDATE stock_items SET selling_price_fils = 1250, on_hand_estimated = 1 WHERE id = 'st-mug'").run()
    const rows = items(database)
    expect(upgradeStockPrices(database, backups)).toBeNull()
    expect(items(database)).toEqual(rows)
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it("refuses a negative price and a flag other than 0 or 1", () => {
    const { database, backups } = before()
    upgradeStockPrices(database, backups)
    expect(() => database.prepare("UPDATE stock_items SET selling_price_fils = -1").run()).toThrow()
    expect(() => database.prepare("UPDATE stock_items SET on_hand_estimated = 2").run()).toThrow()
  })

  it("leaves a database with no stock items alone", () => {
    const database = new Database(":memory:")
    expect(upgradeStockPrices(database, path.join(os.tmpdir(), "giftcity-never"))).toBeNull()
    database.close()
  })
})
