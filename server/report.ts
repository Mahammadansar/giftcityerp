import { sql } from "./db.ts"
import { TABLES } from "./seed.ts"

/** Prints row counts and checks the sample order. Reads only. */
export function printReport() {
  const count = (table: string) => (sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
  console.table(Object.fromEntries([...TABLES].reverse().map((table) => [table, count(table)])))

  const hero = sql.prepare(`
    SELECT o.id,
      (SELECT SUM(qty * unit_price_fils) FROM order_items WHERE order_id = o.id) - o.discount_fils AS net_fils,
      (SELECT COALESCE(SUM(amount_fils), 0) FROM payments WHERE order_id = o.id AND voided_at = '') AS paid_fils
    FROM orders o WHERE o.id LIKE 'GC-%-00125'
  `).get() as { id: string; net_fils: number; paid_fils: number } | undefined
  console.log(hero ? `${hero.id}: ${hero.net_fils} fils ordered, ${hero.paid_fils} fils paid` : "Sample order 00125 is missing.")

  const broken = sql.pragma("foreign_key_check") as unknown[]
  console.log(`Broken links: ${broken.length}`)

  const ok = hero?.net_fils === 1_500_000 && hero.paid_fils === 1_000_000 && broken.length === 0
  console.log(ok ? "Seed check passed." : "Seed check FAILED.")
  if (!ok) process.exitCode = 1
}
