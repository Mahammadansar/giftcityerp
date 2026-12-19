// Quotations: written for a customer from the catalog, sent, approved, and turned into an order. The
// rules are in src/mutations.ts. A sales executive reaches only their own; others follow the scope
// their permission gives. Prices are the point of a quotation, so opening one needs prices.view too;
// cost and profit need cost.view. Every change answers with the quotation as the person now sees it.
import express, { Router, type Response } from "express"
import { addQuotation, convertQuotation, editQuotation, setQuoteStatus, type QuoteEdit } from "../src/mutations.ts"
import { chargeAmount, isExpired, personName, quoteMoney, quoteMoves, quoteState, todayISO } from "../src/domain.ts"
import type { QuotationsView, QuotationView, QuoteLineView, QuoteMoney, QuoteOptions, QuoteRow } from "../src/shared/api.ts"
import { can, scopeCustomers, scopeOrders, scopeQuotes } from "../src/shared/permissions.ts"
import type { Db, Quotation, User } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { apply, changeBooks } from "./change.ts"
import { activityFor, loadBooks } from "./data/books.ts"
import { charges, date, fail, list, money, object, oneOf, Problem, text, wholeNumber } from "./validate.ts"

export const quotationRoutes = Router()
quotationRoutes.use(express.json({ limit: "100kb" }))
quotationRoutes.use(
  requirePermission("quotations.view", "Your role cannot open quotations."),
  requirePermission("prices.view", "Quotations show prices, which your role cannot see."),
)

const STATUSES = ["draft", "sent", "approved", "rejected"] as const
const FILTERS = [...STATUSES, "converted", "expired", "all"] as const
const manages = (user: User) => user.grants["quotations.manage"] === "all"
const today = (db: Db) => todayISO(new Date(), db.settings.timezone)
const owners = (db: Db) => db.users.filter((user) => user.active && user.kind === "staff" && can(user, "quotations.manage")).map(({ id, name }) => ({ id, name }))

function rowOf(db: Db, quote: Quotation): QuoteRow {
  const customer = db.customers.find((row) => row.id === quote.customerId)
  return {
    id: quote.id, customerId: quote.customerId, company: customer?.company ?? "Unknown customer", salespersonId: quote.salespersonId, ownerName: personName(db, quote.salespersonId),
    createdAt: quote.createdAt, validUntil: quote.validUntil, status: quote.status, state: quoteState(quote, today(db)), orderId: quote.orderId, lines: quote.items.length, total: quoteMoney(quote).total,
  }
}

export function quotationsView(db: Db, user: User, filters: { q?: string; status?: string; customer?: string; owner?: string } = {}): QuotationsView {
  const words = (filters.q ?? "").toLowerCase().split(/\s+/).filter(Boolean)
  const visible = scopeQuotes(db, user)
  const rows = visible
    .map((quote) => ({ quote, row: rowOf(db, quote) }))
    .filter(({ row }) => !filters.status || filters.status === "all" || row.state === filters.status)
    .filter(({ row }) => !filters.customer || row.customerId === filters.customer)
    .filter(({ row }) => !filters.owner || row.salespersonId === filters.owner)
    .filter(({ quote, row }) => {
      const haystack = `${row.id} ${row.company} ${row.ownerName} ${quote.notes} ${quote.items.map((item) => item.name).join(" ")}`.toLowerCase()
      return words.every((word) => haystack.includes(word))
    })
    .sort((a, b) => b.row.createdAt.localeCompare(a.row.createdAt) || b.row.id.localeCompare(a.row.id))
    .map(({ row }) => row)
  const customers = [...new Map(visible.map((quote) => [quote.customerId, rowOf(db, quote).company])).entries()].map(([id, company]) => ({ id, company })).sort((a, b) => a.company.localeCompare(b.company))
  return { quotations: rows, customers, owners: manages(user) ? owners(db) : [], canAdd: can(user, "quotations.manage"), manageAll: manages(user) }
}

/** Another company's quotation, or one outside this person's book, looks exactly like a missing one. */
function visible(db: Db, user: User, id: string) {
  const quote = scopeQuotes(db, user).find((row) => row.id === id)
  if (!quote) throw new Problem(404, "Quotation not found.")
  return quote
}

export async function quotationView(res: Response, db: Db, user: User, id: string): Promise<QuotationView> {
  const quote = visible(db, user, id)
  const showCost = can(user, "cost.view")
  const sums = quoteMoney(quote)
  const money: QuoteMoney = { gross: sums.gross, discount: quote.discount, net: sums.net, vat: sums.vat, total: sums.total, ...(showCost ? { cost: sums.cost, profit: sums.profit } : {}) }
  const items: QuoteLineView[] = quote.items.map((item) => ({
    productId: item.productId ?? "", name: item.name, category: item.category, technique: item.technique, qty: item.qty, unitPrice: item.unitPrice,
    ...(showCost ? { unitCost: item.unitCost } : {}), total: item.qty * item.unitPrice,
  }))
  const order = quote.orderId ? scopeOrders(db, user).find((row) => row.id === quote.orderId) : undefined
  const mine = can(user, "quotations.manage") && (manages(user) || quote.salespersonId === user.id)
  const moves = mine ? quoteMoves(quote, today(db)) : []
  return {
    quote: { ...rowOf(db, quote), notes: quote.notes, vatRate: quote.vatRate, discount: quote.discount },
    items,
    charges: quote.charges.map((charge) => ({ ...charge, amount: chargeAmount(charge) })),
    money,
    order: order ? { id: order.id, stage: order.stage, cancelled: Boolean(order.cancelledAt) } : null,
    activity: await activityFor(currentData(res), id, true),
    moves,
    canEdit: mine && (quote.status === "draft" || quote.status === "sent" || quote.status === "approved"),
    canConvert: can(user, "quotations.convert") && (manages(user) || quote.salespersonId === user.id) && quote.status === "approved" && !isExpired(quote, today(db)),
    validityOnly: quote.status !== "draft",
    manageAll: manages(user),
    owners: manages(user) ? owners(db) : [],
  }
}

function readLines(value: unknown) {
  return list(value, "items").map((entry, index) => {
    const label = `Product ${index + 1}`
    const line = object(entry, label, ["productId", "qty", "unitPrice"])
    return { productId: text(line.productId, `${label}`, 100), qty: wholeNumber(line.qty, `${label} quantity`), unitPrice: money(line.unitPrice, `${label} unit price`) }
  })
}

function readFields(body: unknown, allowed: readonly string[]): QuoteEdit {
  const input = object(body, "The quotation", allowed)
  const edit: QuoteEdit = {}
  if (input.customerId !== undefined) edit.customerId = text(input.customerId, "Customer", 100).trim()
  if (input.salespersonId !== undefined) edit.salespersonId = text(input.salespersonId, "Salesperson", 100).trim()
  if (input.validUntil !== undefined) edit.validUntil = date(input.validUntil, "Valid until")
  if (input.discount !== undefined) edit.discount = money(input.discount, "Discount")
  if (input.notes !== undefined) edit.notes = text(input.notes, "Notes", 2000)
  if (input.items !== undefined) edit.items = readLines(input.items)
  if (input.charges !== undefined) edit.charges = charges(input.charges)
  return edit
}

const FIELDS = ["customerId", "salespersonId", "validUntil", "discount", "notes", "items", "charges"] as const

// Registered before /:id.
quotationRoutes.get("/options", requirePermission("quotations.manage", "Your role cannot write quotations."), async (_req, res) => {
  const db = await loadBooks(currentData(res))
  const user = currentUser(res)
  const options: QuoteOptions = {
    today: today(db),
    vatRate: db.settings.vatRate,
    customers: scopeCustomers(db, user).filter((customer) => customer.active).map(({ id, company }) => ({ id, company })),
    owners: manages(user) ? owners(db) : [],
    manageAll: manages(user),
    catalog: db.products.map((product) => ({
      productId: product.id, name: product.name, category: product.category, technique: product.technique, qty: product.qty, unitPrice: product.unitPrice,
      ...(can(user, "cost.view") ? { unitCost: product.unitCost } : {}), reserves: product.materials.length > 0,
    })),
  }
  res.json(options)
})

quotationRoutes.get("/", async (req, res) => {
  const one = (value: unknown) => (typeof value === "string" && value ? value : undefined)
  const status = one(req.query.status) === undefined ? "all" : oneOf(req.query.status, "Status", FILTERS)
  res.json(quotationsView(await loadBooks(currentData(res)), currentUser(res), { q: one(req.query.q), status, customer: one(req.query.customer), owner: one(req.query.owner) }))
})

quotationRoutes.get("/:id", async (req, res) => {
  res.json(await quotationView(res, await loadBooks(currentData(res)), currentUser(res), String(req.params.id)))
})

quotationRoutes.post("/", requirePermission("quotations.manage", "Your role cannot write quotations."), async (req, res) => {
  const user = currentUser(res)
  const fields = readFields(req.body, FIELDS)
  if (!fields.customerId) fail("Choose a customer.")
  let id = ""
  const view = await changeBooks(
    res,
    (db) => {
      const made = apply(addQuotation(db, user, { salespersonId: "", validUntil: "", discount: 0, notes: "", items: [], charges: [], ...fields, customerId: fields.customerId! }))
      id = made.quotations[0]!.id
      return made
    },
    (saved) => quotationView(res, saved, user, id),
  )
  res.status(201).json(view)
})

quotationRoutes.patch("/:id", requirePermission("quotations.manage", "Your role cannot write quotations."), async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const fields = readFields(req.body, FIELDS)
  if (!Object.keys(fields).length) fail("Send at least one change.")
  res.json(
    await changeBooks(
      res,
      (db) => {
        // Outside this person's book, a quotation is not found at all, whatever else was sent.
        visible(db, user, id)
        return apply(editQuotation(db, user, id, fields))
      },
      (saved) => quotationView(res, saved, user, id),
    ),
  )
})

quotationRoutes.post("/:id/status", requirePermission("quotations.manage", "Your role cannot write quotations."), async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const status = oneOf(object(req.body, "The change", ["status"]).status, "Status", STATUSES)
  res.json(
    await changeBooks(
      res,
      (db) => {
        visible(db, user, id)
        return apply(setQuoteStatus(db, user, id, status))
      },
      (saved) => quotationView(res, saved, user, id),
    ),
  )
})

quotationRoutes.post("/:id/convert", requirePermission("quotations.convert", "Your role cannot convert quotations."), async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const input = object(req.body ?? {}, "The conversion", ["deliveryDate"])
  const deliveryDate = input.deliveryDate === undefined ? undefined : date(input.deliveryDate, "Delivery date")
  res.json(
    await changeBooks(
      res,
      (db) => {
        visible(db, user, id)
        return apply(convertQuotation(db, user, id, { deliveryDate }))
      },
      (saved) => quotationView(res, saved, user, id),
    ),
  )
})

