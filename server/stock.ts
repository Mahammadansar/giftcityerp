// Stock, products, suppliers, and purchases. The rules are in src/mutations.ts. Every change
// answers with the page as the person now sees it.
import express, { Router, type Response } from "express"
import {
  addPurchase,
  cancelPurchase,
  countStock,
  estimateStock,
  receivePurchase,
  recordDamage,
  saveBillOfMaterials,
  saveMaterial,
  saveProductDetails,
  saveSupplierDetails,
} from "../src/mutations.ts"
import { can } from "../src/shared/permissions.ts"
import type { StockRow } from "../src/shared/api.ts"
import type { Db, User } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { apply, changeBooks } from "./change.ts"
import { loadBooks } from "./data/books.ts"
import { sendExport, yesNo, type Column } from "./excel.ts"
import { importRoutes } from "./importer.ts"
import { stockImporter } from "./stock-import.ts"
import { stockRows, stockView } from "./stock-view.ts"
import { bool, count, date, fail, list, money, object, Problem, required, text, wholeNumber } from "./validate.ts"

const LARGEST = 100_000_000

export const stockRoutes = Router()
stockRoutes.use(express.json({ limit: "200kb" }))

// Someone who only manages products sees the products and nothing else.
stockRoutes.get("/", requirePermission(["stock.view", "settings.manage"], "Your role cannot open stock."), async (_req, res) => {
  res.json(stockView(await loadBooks(currentData(res)), currentUser(res)))
})

// Materials as this person sees them. Buying prices only for someone who may see costs, selling prices only for someone who may see prices.
stockRoutes.get("/export.xlsx", requirePermission("stock.view", "Your role cannot open stock."), requirePermission("stock.export", "Your role cannot export stock."), async (_req, res) => {
  const user = currentUser(res)
  const db = await loadBooks(currentData(res))
  const columns: Column<StockRow>[] = [
    { header: "Code", kind: "text", value: (row) => row.sku },
    { header: "Name", kind: "text", value: (row) => row.name, width: 30 },
    { header: "Unit", kind: "text", value: (row) => row.unit },
    { header: "On hand", kind: "number", value: (row) => row.onHand },
    { header: "Estimate", kind: "text", value: (row) => yesNo(row.onHandEstimated) },
    { header: "Reserved", kind: "number", value: (row) => row.reserved },
    { header: "Damaged", kind: "number", value: (row) => row.damaged },
    { header: "Reorder level", kind: "number", value: (row) => row.reorderLevel },
    { header: "Supplier", kind: "text", value: (row) => row.supplier, width: 26 },
    ...(can(user, "cost.view") ? [{ header: `Buying price (${db.settings.currency})`, kind: "money", value: (row) => row.purchasePrice } satisfies Column<StockRow>] : []),
    ...(can(user, "prices.view") ? [{ header: `Selling price (${db.settings.currency})`, kind: "money", value: (row) => row.sellingPrice } satisfies Column<StockRow>] : []),
  ]
  await sendExport(res, "stock", { name: "Stock", columns, rows: stockRows(db, user) }, db.settings.timezone)
})

// Template, preview, problems file, and confirm. Each row still needs stock.edit, checked by the same
// rule as the screen. No quantity is ever read.
stockRoutes.use(
  "/import",
  importRoutes(
    stockImporter,
    requirePermission("stock.view", "Your role cannot open stock."),
    requirePermission("stock.edit", "Your role cannot change stock."),
    requirePermission("stock.import", "Your role cannot import stock items."),
  ),
)

async function change(res: Response, work: (db: Db, user: User) => Db, status = 200) {
  const user = currentUser(res)
  const view = await changeBooks(res, (db) => work(db, user), (saved) => stockView(saved, user))
  res.status(status).json(view)
}

/** Refuses an id in the address that is not one of the company's own records. */
function known<T extends { id: string }>(rows: T[], id: string, what: string) {
  const row = rows.find((entry) => entry.id === id)
  if (!row) throw new Problem(404, `${what} not found.`)
  return row
}

const optional = <T>(value: unknown, read: (value: unknown) => T) => (value === undefined ? undefined : read(value))

const needsStock = requirePermission("stock.edit", "Your role cannot change stock.")
const needsPurchases = requirePermission("purchases.manage", "Your role cannot manage purchases.")
const needsSettings = requirePermission("settings.manage", "Your role cannot change products.")
const needsCost = requirePermission("cost.view", "Raising a purchase needs permission to see costs.")

// ---- materials ----

function readMaterial(body: unknown, isNew: boolean) {
  const input = object(body, "The material", ["sku", "name", "unit", "reorderLevel", "supplierId", "purchasePrice", "sellingPrice", ...(isNew ? ["openingCount", "openingEstimate"] : [])])
  return {
    sku: required(input.sku, "Code", 40),
    name: required(input.name, "Name", 200),
    unit: required(input.unit, "Unit", 20),
    reorderLevel: count(input.reorderLevel ?? 0, "Reorder level"),
    supplierId: text(input.supplierId ?? "", "Supplier", 100),
    purchasePrice: optional(input.purchasePrice, (value) => money(value, "Buying price")),
    sellingPrice: input.sellingPrice === null ? null : optional(input.sellingPrice, (value) => money(value, "Selling price")),
    openingCount: optional(input.openingCount, (value) => count(value, "Opening count")),
    openingEstimate: optional(input.openingEstimate, (value) => bool(value, "Opening estimate")),
  }
}

stockRoutes.post("/materials", needsStock, async (req, res) => {
  const input = readMaterial(req.body, true)
  await change(res, (db, user) => apply(saveMaterial(db, user, input)), 201)
})

stockRoutes.patch("/materials/:id", needsStock, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    known(db.stocks, id, "Material")
    return apply(saveMaterial(db, user, readMaterial(req.body, false), id))
  })
})

stockRoutes.post("/materials/:id/count", needsStock, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    const stock = known(db.stocks, id, "Material")
    const input = object(req.body, "The count", ["counted", "from", "note"])
    // "from" is what the person saw on record, so stock that moved meanwhile is not overwritten unseen.
    if (input.from !== stock.onHand) throw new Problem(409, `The record now says ${stock.onHand} ${stock.unit}. Check the count and try again.`)
    return apply(countStock(db, user, id, count(input.counted, "Counted quantity"), text(input.note ?? "", "Note", 500)))
  })
})

// A quantity that is a guess. Only a count takes the Estimate flag off.
stockRoutes.post("/materials/:id/estimate", needsStock, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    const stock = known(db.stocks, id, "Material")
    const input = object(req.body, "The estimate", ["qty", "from", "note"])
    if (input.from !== stock.onHand) throw new Problem(409, `The record now says ${stock.onHand} ${stock.unit}. Check the estimate and try again.`)
    return apply(estimateStock(db, user, id, count(input.qty, "Estimated quantity"), text(input.note ?? "", "Note", 500)))
  })
})

stockRoutes.post("/materials/:id/damage", needsStock, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    known(db.stocks, id, "Material")
    const input = object(req.body, "The damage", ["qty", "note"])
    return apply(recordDamage(db, user, id, wholeNumber(input.qty, "Quantity", LARGEST), text(input.note ?? "", "Note", 500)))
  })
})

// ---- products and their bills of materials ----

function readProduct(body: unknown) {
  const input = object(body, "The product", ["name", "category", "technique", "qty", "unitPrice", "unitCost"])
  return {
    name: required(input.name, "Name", 200),
    category: text(input.category ?? "", "Category", 100),
    technique: text(input.technique ?? "", "Technique", 100),
    qty: wholeNumber(input.qty, "Usual quantity"),
    unitPrice: optional(input.unitPrice, (value) => money(value, "Price")),
    unitCost: optional(input.unitCost, (value) => money(value, "Cost")),
  }
}

stockRoutes.post("/products", needsSettings, async (req, res) => {
  const input = readProduct(req.body)
  await change(res, (db, user) => apply(saveProductDetails(db, user, input)), 201)
})

stockRoutes.patch("/products/:id", needsSettings, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    known(db.products, id, "Product")
    return apply(saveProductDetails(db, user, readProduct(req.body), id))
  })
})

stockRoutes.put("/products/:id/materials", needsStock, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    known(db.products, id, "Product")
    const { materials } = object(req.body, "The bill of materials", ["materials"])
    // An empty list is allowed: the product then takes nothing.
    if (!Array.isArray(materials) || materials.length > 100) fail("materials must be a list of up to 100 entries.")
    const rows = materials.map((value) => {
      const row = object(value, "Each material", ["stockId", "qty"])
      return { stockId: required(row.stockId, "Material", 100), qty: wholeNumber(row.qty, "Quantity") }
    })
    return apply(saveBillOfMaterials(db, user, id, rows))
  })
})

// ---- suppliers ----

function readSupplier(body: unknown) {
  const input = object(body, "The supplier", ["name", "contact", "phone", "email", "category"])
  return {
    name: required(input.name, "Name", 200),
    contact: text(input.contact ?? "", "Contact", 200),
    phone: text(input.phone ?? "", "Phone", 50),
    email: text(input.email ?? "", "Email", 200),
    category: text(input.category ?? "", "Category", 100),
  }
}

stockRoutes.post("/suppliers", needsPurchases, async (req, res) => {
  const input = readSupplier(req.body)
  await change(res, (db, user) => apply(saveSupplierDetails(db, user, input)), 201)
})

stockRoutes.patch("/suppliers/:id", needsPurchases, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    known(db.suppliers, id, "Supplier")
    return apply(saveSupplierDetails(db, user, readSupplier(req.body), id))
  })
})

// ---- purchases ----

/** A purchase as sent by the screen, checked. A purchase raised from a material request is the same one. */
export function readPurchase(body: unknown) {
  const input = object(body, "The purchase", ["supplierId", "expectedOn", "note", "lines"])
  return {
    supplierId: required(input.supplierId, "Supplier", 100, "Choose a supplier."),
    expectedOn: input.expectedOn === undefined || input.expectedOn === "" ? "" : date(input.expectedOn, "Expected date"),
    note: text(input.note ?? "", "Note", 500),
    lines: list(input.lines, "lines").map((value) => {
      const line = object(value, "Each line", ["stockId", "qty", "unitCost"])
      return { stockId: required(line.stockId, "Material", 100), qty: wholeNumber(line.qty, "Quantity", LARGEST), unitCost: money(line.unitCost, "Unit cost") }
    }),
  }
}

stockRoutes.post("/purchases", needsPurchases, needsCost, async (req, res) => {
  const purchase = readPurchase(req.body)
  await change(res, (db, user) => apply(addPurchase(db, user, purchase)), 201)
})

stockRoutes.post("/purchases/:id/receive", needsPurchases, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    const purchase = known(db.purchases, id, "Purchase")
    const { lines } = object(req.body, "The receipt", ["lines"])
    const receipts = list(lines, "lines").map((value) => {
      const row = object(value, "Each line", ["lineId", "qty", "from"])
      const lineId = required(row.lineId, "Line", 100)
      // "from" is how much had arrived when the person looked, so sending twice cannot take goods in twice.
      const from = count(row.from, "Already received")
      const line = purchase.lines.find((entry) => entry.id === lineId)
      if (line && line.received !== from) throw new Problem(409, "This purchase has changed since you opened it. Check what has arrived and try again.")
      return { lineId, qty: wholeNumber(row.qty, "Quantity", LARGEST) }
    })
    return apply(receivePurchase(db, user, id, receipts))
  })
})

stockRoutes.post("/purchases/:id/cancel", needsPurchases, async (req, res) => {
  const id = String(req.params.id)
  await change(res, (db, user) => {
    known(db.purchases, id, "Purchase")
    return apply(cancelPurchase(db, user, id))
  })
})
