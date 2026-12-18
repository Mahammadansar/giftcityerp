// Importing stock items (materials) from Excel. A row matches an existing item by its code, capitals aside,
// as the Stock screen does, and updates its details; a blank cell leaves that detail as it is. Anything
// else is added with nothing on hand. Quantities and the Estimate mark are never read: they change only through purchases,
// receipts, counts, and damage. Each row goes through saveMaterial, the screen's own rule.
import { saveMaterial, sameText } from "../src/mutations.ts"
import { can } from "../src/shared/permissions.ts"
import type { Db, StockItem, User } from "../src/types.ts"
import { readIdentifier, readNumber, readText, type CellResult } from "./excel.ts"
import type { FileRow, Importer, RowResult } from "./importer.ts"
import { count, money, Problem } from "./validate.ts"

const loose = (row: FileRow, key: string) => {
  const read = readText(row.cells[key] ?? null, key)
  return "value" in read ? read.value : ""
}

/** Runs one of the screen's checks, turning its refusal into a row problem. */
function check<T>(read: () => T): CellResult<T> {
  try {
    return { value: read() }
  } catch (error) {
    if (error instanceof Problem) return { problem: error.message }
    throw error
  }
}

const DETAILS = [
  ["name", "name"],
  ["unit", "unit"],
  ["reorderLevel", "reorder level"],
  ["supplierId", "supplier"],
  ["purchasePrice", "buying price"],
  ["sellingPrice", "selling price"],
] as const satisfies readonly [keyof StockItem, string][]

function importRow(db: Db, user: User, row: FileRow): { db: Db; result: RowResult } {
  const label = loose(row, "code")
  const refuse = (problem: string) => ({ db, result: { action: "error", label, problem } as RowResult })

  const code = readIdentifier(row.cells.code ?? null, "Code")
  if ("problem" in code) return refuse(code.problem)
  if (!code.value) return refuse("Every row needs a code.")
  const name = readText(row.cells.name ?? null, "Name")
  if ("problem" in name) return refuse(name.problem)
  const unit = readText(row.cells.unit ?? null, "Unit")
  if ("problem" in unit) return refuse(unit.problem)

  const reorderCell = readNumber(row.cells.reorderLevel ?? null, "Reorder level")
  if ("problem" in reorderCell) return refuse(reorderCell.problem)
  const reorder = reorderCell.value === undefined ? undefined : check(() => count(reorderCell.value, "Reorder level"))
  if (reorder && "problem" in reorder) return refuse(reorder.problem)

  const priceCell = readNumber(row.cells.purchasePrice ?? null, "Buying price")
  if ("problem" in priceCell) return refuse(priceCell.problem)
  if (priceCell.value !== undefined && !can(user, "cost.view")) return refuse("Your role cannot set buying prices. Leave the Buying price column empty.")
  const price = priceCell.value === undefined ? undefined : check(() => money(priceCell.value, "Buying price"))
  if (price && "problem" in price) return refuse(price.problem)

  const sellingCell = readNumber(row.cells.sellingPrice ?? null, "Selling price")
  if ("problem" in sellingCell) return refuse(sellingCell.problem)
  if (sellingCell.value !== undefined && !can(user, "prices.view")) return refuse("Your role cannot set selling prices. Leave the Selling price column empty.")
  const selling = sellingCell.value === undefined ? undefined : check(() => money(sellingCell.value, "Selling price"))
  if (selling && "problem" in selling) return refuse(selling.problem)

  const supplierName = readText(row.cells.supplier ?? null, "Supplier")
  if ("problem" in supplierName) return refuse(supplierName.problem)
  let supplierId: string | undefined
  if (supplierName.value) {
    const found = db.suppliers.filter((supplier) => sameText(supplier.name, supplierName.value))
    if (!found.length) return refuse(`No supplier is called “${supplierName.value}”. Add the supplier on the Stock screen first, or leave the cell empty.`)
    if (found.length > 1) return refuse(`More than one supplier is called “${supplierName.value}”. Rename one on the Stock screen first.`)
    supplierId = found[0]!.id
  }

  const current = db.stocks.find((item) => sameText(item.sku, code.value))
  // Excel drops leading zeros from a code typed as a number. Say so rather than add a second item.
  const isNumber = typeof row.cells.code === "object" && row.cells.code !== null && "number" in row.cells.code
  if (!current && isNumber) {
    const padded = db.stocks.find((item) => /^0+\d+$/.test(item.sku) && item.sku.replace(/^0+/, "") === code.value)
    if (padded) return refuse(`Code ${code.value} looks like ${padded.sku} with its leading zeros dropped by Excel. Format the Code column as Text, type it again, and import again.`)
  }

  const input = {
    sku: current?.sku ?? code.value,
    name: name.value || current?.name || "",
    unit: unit.value || current?.unit || "",
    reorderLevel: reorder ? reorder.value : (current?.reorderLevel ?? 0),
    supplierId: supplierId ?? current?.supplierId ?? "",
    purchasePrice: price?.value,
    sellingPrice: selling?.value,
  }
  // Never an opening count: a new item starts with nothing on hand.
  const saved = saveMaterial(db, user, input, current?.id)
  if ("error" in saved) return refuse(saved.error)
  if (!current) return { db: saved.db, result: { action: "new", label: input.sku, changes: [] } }
  const after = saved.db.stocks.find((item) => item.id === current.id)!
  const changes = DETAILS.filter(([key]) => after[key] !== current[key]).map(([, words]) => words)
  if (!changes.length) return { db, result: { action: "unchanged", label: current.sku } }
  return { db: saved.db, result: { action: "update", label: current.sku, changes } }
}

export const stockImporter: Importer = {
  list: "stock items",
  sheet: "Stock items",
  columns: (user) => [
    { key: "code", header: "Code", required: true, help: "The item's code. A row with the code of an existing item updates that item. Format this column as Text to keep leading zeros." },
    { key: "name", header: "Name", required: true, help: "Needed for a new item." },
    { key: "unit", header: "Unit", required: true, help: "Such as pcs, m, or kg. Needed for a new item." },
    { key: "reorderLevel", header: "Reorder level", help: "Optional. A whole number. A new item without one has 0." },
    { key: "supplier", header: "Supplier", help: "Optional. The name of a supplier already on the Stock screen." },
    { key: "purchasePrice", header: "Buying price", notInTemplate: !can(user, "cost.view"), help: "Optional. A number, such as 12.50, without commas or currency." },
    { key: "sellingPrice", header: "Selling price", notInTemplate: !can(user, "prices.view"), help: "Optional. A reference price for the item, a number such as 15.00. Orders use the product's order price, not this. A blank cell leaves it as it is." },
  ],
  notRead: {
    headers: ["On hand", "Estimate", "Reserved", "Damaged"],
    note: "Quantities change only through purchases, receipts and counts, so the On hand, Estimate, Reserved and Damaged columns are not read. New items start with nothing on hand and are not estimates.",
  },
  identity: (_db, row) => {
    const code = loose(row, "code")
    return code ? [`stock:${code.toLowerCase()}`] : []
  },
  apply: (db, user, rows) => {
    const results: RowResult[] = []
    let books = db
    for (const row of rows) {
      const outcome = importRow(books, user, row)
      books = outcome.db
      results.push(outcome.result)
    }
    return { db: books, results }
  },
}
