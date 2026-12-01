import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import { afterAll, describe, expect, it } from "vitest"
import { migrateToTenants } from "../server/data/migrate.ts"

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8")
const OLD = read("tests/fixtures/single-company-schema.sql")
const NEW = read("server/data/schema.sql")

const dirs: string[] = []
const opened: Database.Database[] = []
afterAll(() => {
  for (const database of opened) database.close()
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

/** A single-company database with one of each linked record. */
function oldDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giftcity-migrate-"))
  dirs.push(dir)
  const database = new Database(path.join(dir, "giftcity.sqlite"))
  opened.push(database)
  database.exec(OLD)
  database.pragma("foreign_keys = ON")
  database.exec(`
    BEGIN;
    INSERT INTO users VALUES ('u-1','Mariam','Mariam@Example.COM','hash','accountant','Accountant',NULL);
    INSERT INTO customers VALUES ('c-1','ABC','Faisal','1','a@b.qa','Doha','Trading','u-1');
    INSERT INTO orders VALUES ('GC-2026-00133','c-1','u-1','2026-12-01','2026-12-15',NULL,'confirmed',0,0,'','Doha','awaiting','','Print Bay',0,0,0,0,0,0,'',NULL,NULL);
    INSERT INTO order_items VALUES ('li-1','GC-2026-00133',0,'Mug','Drinkware',70,1800,800,'Pad printing','pending','');
    INSERT INTO payments VALUES ('P-b','GC-2026-00133',500,'2026-12-01','Cash','','Mariam','','','');
    INSERT INTO payments VALUES ('P-a','GC-2026-00133',700,'2026-12-01','Card','','Mariam','','','');
    INSERT INTO activities VALUES ('act-1','2026-12-01T10:00:00Z','Mariam','u-1','Recorded QAR 5 by Cash.','GC-2026-00133');
    INSERT INTO activities VALUES ('act-2','2026-12-01T10:00:01Z','Mariam','u-1','Artwork is now locked.','GC-2026-00133');
    INSERT INTO sessions VALUES ('t','u-1',9999999999999);
    COMMIT;
  `)
  return { database, backups: path.join(dir, "backups") }
}

const all = (database: Database.Database, query: string) => database.prepare(query).all()

describe("moving a single-company database", () => {
  it("backs it up, then keeps every record under Gift City", () => {
    const { database, backups } = oldDatabase()
    const backup = migrateToTenants(database, NEW, backups)!

    const saved = new Database(backup, { readonly: true })
    opened.push(saved)
    expect(saved.prepare("SELECT id FROM orders").all()).toEqual([{ id: "GC-2026-00133" }])
    expect(saved.prepare("SELECT name FROM pragma_table_info('orders') WHERE name = 'tenant_id'").all()).toEqual([])

    expect(all(database, "SELECT tenant_id, id FROM orders")).toEqual([{ tenant_id: "giftcity", id: "GC-2026-00133" }])
    expect(all(database, "SELECT email, password_hash, active FROM users")).toEqual([{ email: "mariam@example.com", password_hash: "hash", active: 1 }])
    // The order payments were received in survives.
    expect(all(database, "SELECT id FROM payments ORDER BY seq")).toEqual([{ id: "P-b" }, { id: "P-a" }])
    expect(all(database, "SELECT id, is_money FROM activities ORDER BY id")).toEqual([{ id: "act-1", is_money: 1 }, { id: "act-2", is_money: 0 }])
    expect(all(database, "SELECT id FROM roles")).toHaveLength(11)
    expect(all(database, "SELECT * FROM sessions")).toEqual([])
    expect(all(database, "SELECT name FROM sqlite_master WHERE name LIKE 'legacy_%'")).toEqual([])
    expect(database.pragma("foreign_key_check")).toEqual([])
    expect(database.pragma("foreign_keys", { simple: true })).toBe(1)
  })

  it("does nothing the second time", () => {
    const { database, backups } = oldDatabase()
    migrateToTenants(database, NEW, backups)
    expect(migrateToTenants(database, NEW, backups)).toBeNull()
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it("leaves the database as it was when a record cannot be moved", () => {
    const { database, backups } = oldDatabase()
    database.pragma("foreign_keys = OFF")
    database.exec("INSERT INTO payments VALUES ('P-x','GC-missing',100,'2026-12-01','Cash','','Mariam','','','')")
    expect(() => migrateToTenants(database, NEW, backups)).toThrow("broken links")
    expect(all(database, "SELECT name FROM sqlite_master WHERE name = 'tenants' OR name LIKE 'legacy_%'")).toEqual([])
    expect(all(database, "SELECT id FROM payments")).toHaveLength(3)
  })

  it("leaves a new database alone", () => {
    const database = new Database(":memory:")
    opened.push(database)
    expect(migrateToTenants(database, NEW, "unused")).toBeNull()
  })
})
