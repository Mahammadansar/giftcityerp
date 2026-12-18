// What the open orders need of each material, for the production manager and the store manager.
// The rules are here and the screen only shows the answer. No price, cost, or margin is ever part of it.
import { Router } from "express"
import { isOpen, reservedByStock, STAGES } from "../src/domain.ts"
import { scopeOrders } from "../src/shared/permissions.ts"
import type { MaterialNeed, RequiredMaterial, RequiredMaterialsView, UnplannedLine } from "../src/shared/api.ts"
import type { Db, OrderStage, User } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { loadBooks } from "./data/books.ts"
import { queryValue } from "./excel.ts"
import { date, fail } from "./validate.ts"

export interface MaterialFilters {
  q: string
  stage?: OrderStage
  from: string
  to: string
  shortOnly: boolean
}

export function requiredMaterials(db: Db, user: User, filters: MaterialFilters): RequiredMaterialsView {
  const needle = filters.q.trim().toLowerCase()
  const open = scopeOrders(db, user).filter(isOpen)
  const orders = open.filter(
    (order) =>
      (!needle || order.id.toLowerCase().includes(needle)) &&
      (!filters.stage || order.stage === filters.stage) &&
      (!filters.from || order.deliveryDate >= filters.from) &&
      (!filters.to || order.deliveryDate <= filters.to),
  )
  const products = new Map(db.products.map((product) => [product.id, product]))
  // The shortage is measured against every open order, whatever the filters leave on the page.
  const wanted = new Map<string, number>()
  for (const order of open) {
    for (const item of order.items) {
      for (const material of (item.productId ? products.get(item.productId)?.materials : undefined) ?? []) {
        wanted.set(material.stockId, (wanted.get(material.stockId) ?? 0) + item.qty * material.qty)
      }
    }
  }
  const needs = new Map<string, MaterialNeed[]>()
  const unplanned: UnplannedLine[] = []
  for (const order of orders) {
    for (const item of order.items) {
      const bill = item.productId ? products.get(item.productId)?.materials : undefined
      if (!bill?.length) {
        unplanned.push({ orderId: order.id, itemId: item.id, line: item.name, ordered: item.qty, deliveryDate: order.deliveryDate, stage: order.stage, reason: item.productId ? "no_bill" : "typed" })
        continue
      }
      for (const material of bill) {
        const row: MaterialNeed = { orderId: order.id, itemId: item.id, line: item.name, deliveryDate: order.deliveryDate, stage: order.stage, ordered: item.qty, need: item.qty * material.qty }
        needs.set(material.stockId, [...(needs.get(material.stockId) ?? []), row])
      }
    }
  }
  const reserved = reservedByStock(db)
  const materials: RequiredMaterial[] = db.stocks
    .filter((stock) => needs.has(stock.id))
    .map((stock) => {
      const lines = needs.get(stock.id)!.toSorted((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.orderId.localeCompare(b.orderId))
      const required = lines.reduce((sum, line) => sum + line.need, 0)
      const held = reserved.get(stock.id) ?? 0
      return {
        id: stock.id, sku: stock.sku, name: stock.name, unit: stock.unit, required,
        onHand: stock.onHand, onHandEstimated: stock.onHandEstimated, reserved: held, available: stock.onHand - held,
        short: Math.max(0, (wanted.get(stock.id) ?? 0) - stock.onHand),
        needs: lines,
      }
    })
    .filter((row) => !filters.shortOnly || row.short > 0)
    .sort((a, b) => b.short - a.short || a.name.localeCompare(b.name))
  return { orders: orders.length, materials, unplanned }
}

export const requiredMaterialRoutes = Router()

requiredMaterialRoutes.get(
  "/",
  requirePermission("production.materials", "Your role cannot open the required materials page."),
  requirePermission("orders.view", "Your role cannot open the required materials page."),
  async (req, res) => {
    const read = queryValue(req)
    const stage = read("stage")
    if (stage && !STAGES.includes(stage as OrderStage)) fail("That stage does not exist.")
    const from = read("from") ? date(read("from"), "From date") : ""
    const to = read("to") ? date(read("to"), "To date") : ""
    if (from && to && from > to) fail("The From date must not be after the To date.")
    const filters: MaterialFilters = { q: (read("q") ?? "").slice(0, 100), stage: stage as OrderStage | undefined, from, to, shortOnly: read("short") === "1" }
    res.json(requiredMaterials(await loadBooks(currentData(res)), currentUser(res), filters))
  },
)
