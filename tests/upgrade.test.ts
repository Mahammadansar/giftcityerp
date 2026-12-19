// Moving an existing multi-company database to the stock layout.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import { afterAll, describe, expect, it } from "vitest"
import { upgradeInvoices } from "../server/data/invoice-upgrade.ts"
import { migrateToTenants } from "../server/data/migrate.ts"
import { upgradeQuotations } from "../server/data/quotation-upgrade.ts"
import { upgradeToStock } from "../server/data/stock-upgrade.ts"
import { upgrade } from "../server/upgrade.ts"

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8")
// The layout as it was before the stock module.
const OLD = read("tests/fixtures/multi-company-schema.sql")
const NEW = read("server/data/schema.sql")

const dirs: string[] = []
const opened: Database.Database[] = []
afterAll(() => {
  for (const database of opened) database.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

const SETTINGS = JSON.stringify({
  name: "Acme",
  currency: "QAR",
  catalog: [
    { name: "Mug", category: "Drinkware", qty: 100, unitPrice: 18.5, unitCost: 8, technique: "Pad printing" },
    { name: "Pen", category: "Writing", qty: 50, unitPrice: 10, unitCost: 4, technique: "Engraving" },
  ],
})

function oldDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giftcity-stock-"))
  dirs.push(dir)
  const database = new Database(path.join(dir, "giftcity.sqlite"))
  opened.push(database)
  database.exec(OLD)
  database.pragma("foreign_keys = ON")
  database.prepare("INSERT INTO tenants VALUES ('a','Acme','acme','sample','active',0,'2026-01-01')").run()
  database.prepare("INSERT INTO tenant_settings VALUES ('a', ?)").run(SETTINGS)
  database.exec(`
    BEGIN;
    INSERT INTO roles VALUES ('a','owner','Owner','staff');
    INSERT INTO users VALUES ('a','u-1','Mariam','m@example.com','hash','owner','Owner',NULL,1);
    INSERT INTO customers VALUES ('a','c-1','ABC','Faisal','1','a@b.qa','Doha','Trading','u-1');
    INSERT INTO orders VALUES ('a','GC-2026-00001','c-1','u-1','2026-12-01','2026-12-15',NULL,'confirmed',0,0,'','Doha','awaiting','','Print Bay',0,0,0,0,0,0,'',NULL,NULL);
    INSERT INTO orders VALUES ('a','GC-2026-00002','c-1','u-1','2026-11-01','2026-11-15','2026-11-14','delivered',0,0,'','Doha','locked','','Print Bay',1,1,1,1,1,1,'Mariam','2026-11-14',NULL);
    INSERT INTO order_items VALUES ('a','li-1','GC-2026-00001',0,'Mug','Drinkware',70,1800,800,'Pad printing','pending','Typed note');
    INSERT INTO order_items VALUES ('a','li-2','GC-2026-00001',1,'Special trophy','Awards',1,9000,4000,'Engraving','pending','');
    INSERT INTO order_items VALUES ('a','li-3','GC-2026-00002',0,'Mug','Drinkware',10,1800,800,'Pad printing','ready','');
    INSERT INTO quotations VALUES ('a','QT-2026-00001','c-1','u-1','2026-12-01','2026-12-15','approved',0,'',NULL);
    INSERT INTO quotation_items VALUES ('a','QT-2026-00001',0,'Pen','Writing',5,1000,400,'Engraving');
    INSERT INTO suppliers VALUES ('a','s-1','Blanks Co','','','','Blanks');
    INSERT INTO stock_items VALUES ('a','st-mug','MUG','Mug blank','Mug','pcs',40,999,3,10,800,'s-1');
    INSERT INTO stock_items VALUES ('a','st-ink','INK','Ink','Poster','ml',500,0,0,100,2,NULL);
    INSERT INTO stock_moves VALUES ('a','mov-1','st-mug','2026-11-01','in',40,'Opening','Mariam');
    INSERT INTO purchases VALUES ('a','PO-2026-00001','s-1','2026-11-01','2026-11-05','sent','');
    INSERT INTO purchase_lines VALUES ('a','pl-1','PO-2026-00001','st-mug',100,800,0);
    INSERT INTO expenses VALUES ('a','e-1','2026-11-01','supplier',500,'Kept link',NULL,'s-1','PO-2026-00001','Mariam');
    INSERT INTO expenses VALUES ('a','e-2','2026-11-01','supplier',700,'Lost link',NULL,'s-gone','PO-gone','Mariam');
    COMMIT;
  `)
  return { database, backups: path.join(dir, "backups") }
}

const all = (database: Database.Database, query: string) => database.prepare(query).all()
const KEPT = ["orders", "order_items", "quotation_items", "stock_items", "stock_moves", "purchases", "purchase_lines", "expenses", "suppliers", "customers", "users"]
const counts = (database: Database.Database) => Object.fromEntries(KEPT.map((table) => [table, (database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n]))

describe("moving to the stock layout", () => {
  it("backs up, keeps every record, and links products and materials by id", () => {
    const { database, backups } = oldDatabase()
    const before = counts(database)
    const result = upgradeToStock(database, NEW, backups)!
    database.exec(NEW)

    const saved = new Database(result.backup, { readonly: true })
    opened.push(saved)
    expect(saved.prepare("SELECT shortage FROM order_items WHERE id = 'li-1'").get()).toEqual({ shortage: "Typed note" })

    expect(counts(database)).toEqual(before)
    expect(all(database, "SELECT name, unit_price_fils, default_qty FROM products ORDER BY position")).toEqual([
      { name: "Mug", unit_price_fils: 1850, default_qty: 100 },
      { name: "Pen", unit_price_fils: 1000, default_qty: 50 },
    ])
    expect(JSON.parse((database.prepare("SELECT data FROM tenant_settings").get() as { data: string }).data)).toEqual({ name: "Acme", currency: "QAR" })
    // Lines match by exact name. A typed product stays unlinked.
    expect(all(database, "SELECT i.id, p.name FROM order_items i LEFT JOIN products p ON p.id = i.product_id ORDER BY i.id")).toEqual([
      { id: "li-1", name: "Mug" }, { id: "li-2", name: null }, { id: "li-3", name: "Mug" },
    ])
    expect(all(database, "SELECT p.name FROM quotation_items i JOIN products p ON p.id = i.product_id")).toEqual([{ name: "Pen" }])
    expect(all(database, "SELECT stock_id, qty FROM product_materials")).toEqual([{ stock_id: "st-mug", qty: 1 }])
    // Only the open order reserves, whatever the typed figure said.
    expect(all(database, "SELECT order_id, order_item_id, stock_id, qty, status FROM stock_reservations")).toEqual([
      { order_id: "GC-2026-00001", order_item_id: "li-1", stock_id: "st-mug", qty: 70, status: "held" },
    ])
    expect(all(database, "SELECT id, supplier_id, purchase_id FROM expenses ORDER BY id")).toEqual([
      { id: "e-1", supplier_id: "s-1", purchase_id: "PO-2026-00001" },
      { id: "e-2", supplier_id: null, purchase_id: null },
    ])
    expect(result.notes).toEqual([
      'a: Ink was for "Poster", which is not a product. Add it to a bill of materials by hand.',
      "a: expense e-2 pointed to s-gone, which is not on record, so the link was cleared.",
      "a: expense e-2 pointed to PO-gone, which is not on record, so the link was cleared.",
    ])
    expect(all(database, "SELECT cancelled_at FROM orders")).toEqual([{ cancelled_at: "" }, { cancelled_at: "" }])
    expect(all(database, "SELECT name FROM sqlite_master WHERE name LIKE 'old\\_%' ESCAPE '\\'")).toEqual([])
    expect(all(database, "SELECT name FROM sqlite_master WHERE name = 'ix_expenses_date' AND tbl_name = 'expenses'")).toHaveLength(1)
    expect(database.pragma("foreign_key_check")).toEqual([])
    expect(database.pragma("foreign_keys", { simple: true })).toBe(1)
    expect(database.pragma("legacy_alter_table", { simple: true })).toBe(0)
  })

  it("ends with the same tables as a new database", () => {
    const { database, backups } = oldDatabase()
    upgradeToStock(database, NEW, backups)
    // Startup also adds columns that tables made earlier lack, before the schema runs.
    upgrade(database)
    upgradeQuotations(database, NEW, backups)
    upgradeInvoices(database, backups)
    database.exec(NEW)
    const fresh = new Database(":memory:")
    opened.push(fresh)
    fresh.exec(NEW)
    const shape = (db: Database.Database) =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(({ name }) => [
        name,
        (db.pragma(`table_info(${name})`) as { name: string }[]).map((column) => column.name).sort(),
        (db.pragma(`foreign_key_list(${name})`) as { table: string; from: string }[]).map((link) => `${link.from}>${link.table}`).sort(),
      ])
    expect(shape(database)).toEqual(shape(fresh))
  })

  it("does nothing the second time", () => {
    const { database, backups } = oldDatabase()
    upgradeToStock(database, NEW, backups)
    expect(upgradeToStock(database, NEW, backups)).toBeNull()
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it("leaves the database as it was when a record cannot be moved", () => {
    const { database, backups } = oldDatabase()
    database.pragma("foreign_keys = OFF")
    database.exec("INSERT INTO purchase_lines VALUES ('a','pl-x','PO-missing','st-mug',1,1,0)")
    expect(() => upgradeToStock(database, NEW, backups)).toThrow("broken links")
    expect(all(database, "SELECT name FROM sqlite_master WHERE name IN ('products','stock_reservations')")).toEqual([])
    expect(all(database, "SELECT covers FROM stock_items WHERE id = 'st-mug'")).toEqual([{ covers: "Mug" }])
    expect(database.pragma("legacy_alter_table", { simple: true })).toBe(0)
  })

  it("follows the move from a single-company database", () => {
    const { database, backups } = oldDatabase()
    // Start again from the single-company layout, with an expense whose supplier was never saved.
    const single = new Database(path.join(path.dirname(backups), "single.sqlite"))
    opened.push(single)
    database.close()
    single.exec(read("tests/fixtures/single-company-schema.sql"))
    single.pragma("foreign_keys = ON")
    single.exec(`
      BEGIN;
      INSERT INTO users VALUES ('u-1','Mariam','m@example.com','hash','accountant','Accountant',NULL);
      INSERT INTO customers VALUES ('c-1','ABC','Faisal','1','a@b.qa','Doha','Trading','u-1');
      INSERT INTO orders VALUES ('GC-2026-00133','c-1','u-1','2026-12-01','2026-12-15',NULL,'confirmed',0,0,'','Doha','awaiting','','Print Bay',0,0,0,0,0,0,'',NULL,NULL);
      INSERT INTO order_items VALUES ('li-1','GC-2026-00133',0,'Ceramic mug','Drinkware',70,1800,800,'Pad printing','pending','');
      INSERT INTO expenses VALUES ('e-1','2026-12-01','supplier',700,'Blanks',NULL,'s-print','PO-2026-00012','Mariam');
      COMMIT;
    `)
    migrateToTenants(single, NEW, backups)
    const result = upgradeToStock(single, NEW, backups)!
    expect(result.backup).toBe("")
    expect(all(single, "SELECT p.name FROM order_items i JOIN products p ON p.id = i.product_id")).toEqual([{ name: "Ceramic mug" }])
    expect(all(single, "SELECT id FROM products")).toHaveLength(10)
    expect(all(single, "SELECT supplier_id, purchase_id FROM expenses")).toEqual([{ supplier_id: null, purchase_id: null }])
    expect(single.pragma("foreign_key_check")).toEqual([])
  })

  it("leaves a new database alone", () => {
    const database = new Database(":memory:")
    opened.push(database)
    expect(upgradeToStock(database, NEW, "unused")).toBeNull()
    database.exec(NEW)
    expect(upgradeToStock(database, NEW, "unused")).toBeNull()
  })
})
