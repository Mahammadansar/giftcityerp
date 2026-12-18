// What stock looks like to one person. Each part needs its own permission, and costs and prices
// are left out for anyone who may not see them.
import { reservedByStock, supplierName, todayISO } from "../src/domain.ts"
import { can } from "../src/shared/permissions.ts"
import type { StockRow, StockView } from "../src/shared/api.ts"
import type { Db, User } from "../src/types.ts"

/** How many of the latest movements the page lists. */
const RECENT = 50

/** Selling minus buying price, worked out in hundredths, and its share of the selling price. */
export function margin(buying: number, selling: number | null): { margin: number | null; marginPercent: number | null } {
  if (selling === null) return { margin: null, marginPercent: null }
  const hundredths = Math.round(selling * 100) - Math.round(buying * 100)
  const sells = Math.round(selling * 100)
  return { margin: hundredths / 100, marginPercent: sells ? Math.round((hundredths / sells) * 1000) / 10 : null }
}

export function stockRows(db: Db, user: User): StockRow[] {
  const reserved = reservedByStock(db)
  const cost = can(user, "cost.view")
  const prices = can(user, "prices.view")
  return db.stocks.map(({ id, sku, name, unit, onHand, onHandEstimated, damaged, reorderLevel, supplierId, purchasePrice, sellingPrice }) => ({
    id, sku, name, unit, onHand, onHandEstimated, damaged, reorderLevel, supplierId, reserved: reserved.get(id) ?? 0,
    supplier: supplierId ? supplierName(db, supplierId) : "",
    ...(cost ? { purchasePrice } : {}),
    ...(prices ? { sellingPrice } : {}),
    // Only for someone who sees both prices.
    ...(cost && prices ? margin(purchasePrice, sellingPrice) : {}),
  }))
}

export function stockView(db: Db, user: User): StockView {
  const stock = can(user, "stock.view")
  const cost = can(user, "cost.view")
  const materials = new Map(db.stocks.map((item) => [item.id, item]))
  const named = (id: string) => ({ material: materials.get(id)?.name ?? "Material", unit: materials.get(id)?.unit ?? "" })
  const view: StockView = {
    today: todayISO(new Date(), db.settings.timezone),
    products: db.products.map(({ unitPrice, unitCost, materials: needs, ...product }) => ({
      ...product,
      ...(can(user, "prices.view") ? { unitPrice } : {}),
      ...(cost ? { unitCost } : {}),
      // Bills of materials are stock information.
      materials: stock ? needs.map((row) => ({ ...row, ...named(row.stockId) })) : [],
    })),
  }
  if (!stock) return view
  view.materials = stockRows(db, user)
  view.moves = db.moves.slice(0, RECENT).map((move) => ({ ...move, ...named(move.stockId) }))
  view.suppliers = db.suppliers
  view.purchases = db.purchases.map((purchase) => ({
    ...purchase,
    supplier: supplierName(db, purchase.supplierId),
    lines: purchase.lines.map(({ unitCost, ...line }) => ({ ...line, ...named(line.stockId), ...(cost ? { unitCost } : {}) })),
    // Added in hundredths.
    ...(cost ? { total: purchase.lines.reduce((sum, line) => sum + line.qty * Math.round(line.unitCost * 100), 0) / 100 } : {}),
  }))
  return view
}
