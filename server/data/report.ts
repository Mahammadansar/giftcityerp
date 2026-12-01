import { FIRST_TENANT } from "./migrate.ts"
import { sql } from "./sqlite.ts"
import { TENANT_TABLES } from "./tenant.ts"

/** Prints row counts for each company and checks the sample order. Reads only. */
export function printReport(checkSample = true) {
  const companies = sql.prepare("SELECT id, name, status FROM tenants ORDER BY created_at, id").all() as { id: string; name: string; status: string }[]
  for (const company of companies) {
    console.log(`\n${company.name} (${company.status})`)
    const count = (table: string) => (sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`).get(company.id) as { n: number }).n
    console.table(Object.fromEntries([...TENANT_TABLES].reverse().map((table) => [table, count(table)])))
  }

  if (!checkSample) return

  const hero = sql.prepare(`
    SELECT o.id,
      (SELECT SUM(qty * unit_price_fils) FROM order_items WHERE tenant_id = o.tenant_id AND order_id = o.id) - o.discount_fils AS net_fils,
      (SELECT COALESCE(SUM(amount_fils), 0) FROM payments WHERE tenant_id = o.tenant_id AND order_id = o.id AND voided_at = '') AS paid_fils
    FROM orders o WHERE o.tenant_id = ? AND o.id LIKE 'GC-%-00125'
  `).get(FIRST_TENANT.id) as { id: string; net_fils: number; paid_fils: number } | undefined
  console.log(hero ? `${hero.id}: ${hero.net_fils} fils ordered, ${hero.paid_fils} fils paid` : "Sample order 00125 is missing.")

  const broken = sql.pragma("foreign_key_check") as unknown[]
  console.log(`Broken links: ${broken.length}`)

  const ok = hero?.net_fils === 1_500_000 && hero.paid_fils === 1_000_000 && broken.length === 0
  console.log(ok ? "Seed check passed." : "Seed check FAILED.")
  if (!ok) process.exitCode = 1
}
