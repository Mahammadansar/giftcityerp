// One-time move from the single-company layout to the multi-company one. SQLite cannot change a
// primary key in place, so every table is rebuilt and its rows are copied under the first company.
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"
import { GIFT_CITY_PRODUCTS, GIFT_CITY_SETTINGS } from "../../src/data/giftcity.ts"
import { PERMISSION_KEYS, ROLE_TEMPLATE, templateGrants } from "../../src/shared/permissions.ts"
import { upgrade } from "../upgrade.ts"
import { mentionsMoney } from "./money.ts"
import { assertOneOrderPerQuotation, freezeQuotationVat } from "./quotation-upgrade.ts"
import { unlinkMissing } from "./stock-upgrade.ts"

export const FIRST_TENANT = { id: "giftcity", name: "Gift City", slug: "gift-city", plan: "sample", status: "active", is_sample: 1 }

/** In an order that creates parents first. Sessions are left out on purpose: everyone signs in again. */
const COPIED = ["users", "customers", "quotations", "quotation_items", "orders", "order_items", "payments", "deliveries", "expenses", "activities", "tasks"]

const columnsOf = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

/** Returns the backup's path when a database was moved, and null when there was nothing to do. */
export function migrateToTenants(database: Database.Database, schema: string, backupDir: string): string | null {
  const orders = columnsOf(database, "orders")
  if (!orders.length || orders.includes("tenant_id")) return null

  // Databases older than payment voiding get those columns first.
  upgrade(database)
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-")
  const backup = path.join(backupDir, `giftcity-before-companies-${stamp}.sqlite`)
  database.prepare("VACUUM INTO ?").run(backup)

  const enforced = database.pragma("foreign_keys", { simple: true })
  database.pragma("foreign_keys = OFF")
  try {
    database
      .transaction(() => {
        // Another process may have finished the move while this one waited for the lock.
        if (columnsOf(database, "orders").includes("tenant_id")) return
        database.exec("DROP INDEX IF EXISTS activities_entity")
        const present = COPIED.filter((table) => columnsOf(database, table).length)
        for (const table of [...present, "sessions"]) {
          if (columnsOf(database, table).length) database.exec(`ALTER TABLE ${table} RENAME TO legacy_${table}`)
        }
        assertOneOrderPerQuotation(database, "legacy_orders")
        database.exec(schema)

        database
          .prepare("INSERT INTO tenants (id, name, slug, plan, status, is_sample, created_at) VALUES (@id, @name, @slug, @plan, @status, @is_sample, @created_at)")
          .run({ ...FIRST_TENANT, created_at: new Date().toISOString() })
        database.prepare("INSERT INTO tenant_settings (tenant_id, data) VALUES (?, ?)")// The catalog goes along, for the next step to turn into products.
          .run(FIRST_TENANT.id, JSON.stringify({ ...GIFT_CITY_SETTINGS, catalog: GIFT_CITY_PRODUCTS }))
        const addRole = database.prepare("INSERT INTO roles (tenant_id, id, name, kind) VALUES (?, ?, ?, ?)")
        const addKey = database.prepare("INSERT INTO permissions (tenant_id, key) VALUES (?, ?)")
        for (const key of PERMISSION_KEYS) addKey.run(FIRST_TENANT.id, key)
        const grant = database.prepare("INSERT INTO role_permissions (tenant_id, role_id, permission, scope) VALUES (?, ?, ?, ?)")
        for (const role of ROLE_TEMPLATE) {
          addRole.run(FIRST_TENANT.id, role.id, role.name, role.kind)
          for (const [permission, scope] of Object.entries(templateGrants(role.id))) grant.run(FIRST_TENANT.id, role.id, permission, scope)
        }

        const count = (name: string) => (database.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n
        for (const table of present) {
          // Columns the new layout no longer has are left behind.
          const wanted = new Set(columnsOf(database, table))
          const columns = columnsOf(database, `legacy_${table}`).filter((column) => wanted.has(column))
          const values = columns.map((column) => (table === "users" && column === "email" ? "lower(email)" : column))
          // rowid kept the order of rows saved at the same moment.
          const ordered = table === "payments" || table === "activities"
          database
            .prepare(`INSERT INTO ${table} (tenant_id, ${columns.join(",")}${ordered ? ",seq" : ""}) SELECT ?, ${values.join(",")}${ordered ? ",rowid" : ""} FROM legacy_${table}`)
            .run(FIRST_TENANT.id)
          if (count(table) !== count(`legacy_${table}`)) throw new Error(`Not every row of ${table} was copied.`)
        }

        freezeQuotationVat(database)

        const flag = database.prepare("UPDATE activities SET is_money = 1 WHERE id = ?")
        for (const row of database.prepare("SELECT id, message FROM activities").all() as { id: string; message: string }[]) {
          if (mentionsMoney(row.message, GIFT_CITY_SETTINGS.currency)) flag.run(row.id)
        }

        for (const note of unlinkMissing(database)) console.log(note)

        // Children first.
        for (const table of ["sessions", ...present.toReversed()]) database.exec(`DROP TABLE IF EXISTS legacy_${table}`)
        const broken = database.pragma("foreign_key_check") as unknown[]
        if (broken.length) throw new Error(`The move would leave ${broken.length} broken links.`)
      })
      .immediate()
  } finally {
    database.pragma(`foreign_keys = ${enforced ? "ON" : "OFF"}`)
  }
  return backup
}
