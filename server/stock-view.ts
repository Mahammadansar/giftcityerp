// What stock looks like to one person. Costs are left out for anyone who may not see them.
import { reservedByStock, supplierName } from "../src/domain.ts"
import { can } from "../src/shared/permissions.ts"
import type { StockRow } from "../src/shared/api.ts"
import type { Db, User } from "../src/types.ts"

export function stockRows(db: Db, user: User): StockRow[] {
  const reserved = reservedByStock(db)
  return db.stocks.map(({ id, sku, name, unit, onHand, reorderLevel, supplierId, purchasePrice }) => ({
    id, sku, name, unit, onHand, reorderLevel, reserved: reserved.get(id) ?? 0,
    supplier: supplierId ? supplierName(db, supplierId) : "",
    ...(can(user, "cost.view") ? { purchasePrice } : {}),
  }))
}
