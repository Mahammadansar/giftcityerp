import {
  activeDelivery,
  advanceBlocker,
  can,
  canAdvance,
  covers,
  isOwnOnly,
  collected,
  formatDate,
  doneQc,
  emptyQc,
  machineStage,
  nextNumberedId,
  newReservations,
  nextStage,
  orderMoney,
  payState,
  pendingOf,
  personName,
  qcPassed,
  isExpired,
  QUOTE_MOVES,
  formatMoney,
  shiftDate,
  todayISO,
  uid,
} from "./domain.ts"
import type {
  Activity,
  ArtworkStatus,
  Charge,
  Customer,
  Db,
  Delivery,
  ItemStage,
  LineDraft,
  Order,
  OrderStage,
  PayMethod,
  Product,
  Purchase,
  Quotation,
  QcFlag,
  ExpenseCategory,
  QuoteStatus,
  Reservation,
  StockItem,
  StockMove,
  Supplier,
  Task,
  User,
} from "./types.ts"

export type Mutation = { db: Db } | { error: string }

export interface OrderInput {
  charges?: Charge[]
  customerId: string
  salespersonId: string
  deliveryDate: string
  discount: number
  vatRate: number
  instructions: string
  address: string
  productionTeam: string
  items: LineDraft[]
}

export interface CustomerInput {
  company: string
  contact: string
  phone: string
  email: string
  address: string
  sector: string
  salespersonId: string
  /** Honoured only for someone who manages all customers. */
  allowDuplicate?: boolean
}

export type CustomerEdit = Partial<CustomerInput>

/** A quotation line is a product from the catalog. Its name and cost come from the product; the price can be changed. */
export interface QuoteLineInput {
  productId: string
  qty: number
  unitPrice: number
}

export interface QuoteInput {
  customerId: string
  salespersonId: string
  validUntil: string
  discount: number
  notes: string
  items: QuoteLineInput[]
  charges?: Charge[]
}

/** What an edit may change. Anything left out stays as it is. */
export type QuoteEdit = Partial<QuoteInput>

export interface ConvertInput {
  /** Defaults to two weeks from today. */
  deliveryDate?: string
}

export interface PaymentInput {
  orderId: string
  amount: number
  method: PayMethod
  note: string
  date: string
}

export interface DeliveryInput {
  orderId: string
  driver: string
  contact: string
  phone: string
  packages: number
  area: string
  scheduledDate: string
  proofNote: string
  signature: string
  proofPhoto: string
}

function act(db: Db, user: User, entityId: string, message: string): Db {
  const entry: Activity = {
    id: uid("act"),
    at: new Date().toISOString(),
    actor: user.name,
    message,
    entityId,
  }
  return { ...db, activities: [entry, ...db.activities].slice(0, 240) }
}

const today = (db: Db) => todayISO(new Date(), db.settings.timezone)
const cash = (db: Db, value: number) => formatMoney(value, db.settings.currency)
const stageName = (db: Db, stage: OrderStage) => db.settings.stages[stage].label

function replaceOrder(db: Db, order: Order) {
  return { ...db, orders: db.orders.map((row) => (row.id === order.id ? order : row)) }
}

// ---- materials follow orders ----

/** Quantities added up by material. */
function byMaterial(rows: Pick<Reservation, "stockId" | "qty">[]) {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.stockId, (totals.get(row.stockId) ?? 0) + row.qty)
  return totals
}

/** As in "500 pcs Ceramic mug blank and 200 pcs Gift box board". */
function materialList(db: Db, rows: Pick<Reservation, "stockId" | "qty">[]) {
  const parts = [...byMaterial(rows)].map(([id, qty]) => {
    const stock = db.stocks.find((item) => item.id === id)
    return `${qty} ${stock?.unit ?? ""} ${stock?.name ?? "material"}`
  })
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "")
}

/** Holds what the bills of materials call for, on those lines of these orders that hold nothing yet. */
function holdMaterials(db: Db, user: User, orders: Order[], productId?: string): Db {
  const rows = newReservations(db, orders, productId)
  let next: Db = { ...db, reservations: [...db.reservations, ...rows] }
  for (const order of orders) {
    const held = rows.filter((row) => row.orderId === order.id)
    if (held.length) next = act(next, user, order.id, `Reserved ${materialList(next, held)} for ${order.id}.`)
  }
  return next
}

/** Takes an order's reservations from one state to another, moving stock on or off the shelf to match. */
function moveMaterials(db: Db, user: User, order: Order, from: Reservation["status"], to: Reservation["status"]): Db {
  const rows = db.reservations.filter((row) => row.orderId === order.id && row.status === from)
  if (!rows.length) return db
  const reservations = db.reservations.map((row) => (rows.includes(row) ? { ...row, status: to } : row))
  const kind = to === "used" ? "used" : from === "used" ? "returned" : null
  const amounts = byMaterial(rows)
  const change = kind === "used" ? -1 : kind === "returned" ? 1 : 0
  const stocks = db.stocks.map((item) => (change && amounts.has(item.id) ? { ...item, onHand: item.onHand + change * amounts.get(item.id)! } : item))
  const moves: StockMove[] = kind
    ? [...amounts].map(([stockId, qty]) => ({
        id: uid("mov"), stockId, date: today(db), kind, qty, actor: user.name, orderId: order.id, purchaseId: "",
        note: kind === "used" ? `Used on ${order.id}` : `Returned from ${order.id}`,
      }))
    : []
  const list = materialList(db, rows)
  const message =
    kind === "used" ? `Used ${list} on ${order.id}.`
    : kind === "returned" ? `Returned ${list} from ${order.id} to stock.`
    : `Released ${list} held for ${order.id}.`
  return act({ ...db, reservations, stocks, moves: [...moves, ...db.moves] }, user, order.id, message)
}

/**
 * Keeps materials in step with what happened to orders between two sets of books: a new order holds
 * its materials, delivery uses them up, leaving Delivered puts them back, and cancelling releases
 * them. Every rule that creates, delivers, or cancels an order ends here.
 */
function settleStock(before: Db, after: Db, user: User): Db {
  let db = after
  for (const order of after.orders) {
    const was = before.orders.find((row) => row.id === order.id)
    if (was === order) continue
    if (!was) db = holdMaterials(db, user, [order])
    else if (was.stage !== "delivered" && order.stage === "delivered") db = moveMaterials(db, user, order, "held", "used")
    else if (was.stage === "delivered" && order.stage !== "delivered") db = moveMaterials(db, user, order, "used", "held")
    else if (!was.cancelledAt && order.cancelledAt) db = moveMaterials(db, user, order, "held", "released")
  }
  return db
}

function ownCustomer(db: Db, user: User, customerId: string, permission: "orders.create" | "quotations.manage" | "quotations.convert"): Customer | string {
  const customer = db.customers.find((row) => row.id === customerId)
  if (!customer) return "Choose a customer."
  if (!covers(user, permission, customer.salespersonId)) {
    return "That customer is on another salesperson's book."
  }
  return customer
}

/** The customer a new quotation or order is for: on this person's book, and not switched off. */
function openCustomer(db: Db, user: User, customerId: string, permission: "orders.create" | "quotations.manage" | "quotations.convert"): Customer | string {
  const customer = ownCustomer(db, user, customerId, permission)
  return typeof customer !== "string" && !customer.active ? `${customer.company} is switched off. Switch it on to add new work.` : customer
}

function cleanLines(items: LineDraft[]): LineDraft[] | string {
  const lines = items
    .map((item) => ({
      ...item,
      name: item.name.trim(),
      category: item.category.trim() || "General",
      technique: item.technique.trim() || "Customization",
      qty: Number(item.qty),
      unitPrice: Number(item.unitPrice),
      unitCost: Number(item.unitCost),
    }))
    .filter((item) => item.name)
  if (!lines.length) return "Add at least one product."
  if (lines.some((item) => !Number.isFinite(item.qty) || item.qty <= 0)) return "Every product needs a quantity."
  if (lines.some((item) => !Number.isFinite(item.unitPrice) || item.unitPrice < 0)) return "Check the unit prices."
  return lines
}

/** A charge has a description, a whole quantity and a rate. */
function cleanCharges(charges: Charge[]): Charge[] | string {
  const cleaned = charges.map((charge) => ({ description: charge.description.trim(), qty: Number(charge.qty), rate: Number(charge.rate) }))
  if (cleaned.some((charge) => !charge.description)) return "Describe each charge."
  if (cleaned.some((charge) => !Number.isInteger(charge.qty) || charge.qty <= 0)) return "Every charge needs a whole quantity."
  if (cleaned.some((charge) => !Number.isFinite(charge.rate) || charge.rate < 0)) return "Check the charge rates."
  return cleaned
}

const sameCharges = (a: Charge[], b: Charge[]) => a.length === b.length && a.every((charge, index) => charge.description === b[index]!.description && charge.qty === b[index]!.qty && charge.rate === b[index]!.rate)

/** One plain line of history for each charge on an order. */
function noteCharges(db: Db, user: User, entityId: string, charges: Charge[]): Db {
  return charges.reduce((now, charge) => act(now, user, entityId, `Added charge ${charge.description}, ${charge.qty} at ${charge.rate.toFixed(2)}`), db)
}

/** Companies are the same when they differ only in capitals or spacing. */
export const sameCompany = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase()

/**
 * Another customer with this company name or email, switched off ones included, or null. Only
 * someone who manages all customers may go ahead anyway; a salesperson limited to their own book
 * could otherwise hide a customer another salesperson already holds.
 */
function duplicateOf(db: Db, user: User, permission: "customers.create" | "customers.edit", mine: Pick<Customer, "id" | "company" | "email">, allow: boolean | undefined): string | null {
  const email = mine.email.trim().toLowerCase()
  const other = db.customers.find((row) => row.id !== mine.id && (sameCompany(row.company, mine.company) || (email !== "" && row.email.trim().toLowerCase() === email)))
  if (!other) return null
  if (allow) return user.grants[permission] === "all" ? null : "Only someone who manages all customers can keep a duplicate."
  const why = sameCompany(other.company, mine.company) ? `a customer called “${other.company}”` : `a customer with the email ${other.email}`
  const owner = personName(db, other.salespersonId)
  return `There is already ${why}${other.active ? "" : " (switched off)"}, on ${owner}'s book. Use that customer${user.grants[permission] === "all" ? ", or add this one anyway" : ""}.`
}

/** An owner is an active staff member who can see customers, so they can see what they own. */
function ownerProblem(db: Db, ownerId: string): string | null {
  const owner = db.users.find((row) => row.id === ownerId)
  return owner && owner.active && owner.kind === "staff" && can(owner, "customers.view") ? null : "Choose an active member of staff who works with customers as the owner."
}

export function addCustomer(db: Db, user: User, input: CustomerInput): Mutation {
  if (!can(user, "customers.create")) return { error: "Your role cannot add customers." }
  const company = input.company.trim()
  const contact = input.contact.trim()
  const phone = input.phone.trim()
  if (!company || !contact || !phone) return { error: "Company, contact, and phone are required." }
  const salespersonId = isOwnOnly(user, "customers.create") ? user.id : input.salespersonId || user.id
  if (salespersonId !== user.id) {
    const problem = ownerProblem(db, salespersonId)
    if (problem) return { error: problem }
  }
  const customer: Customer = {
    id: uid("cus"),
    company,
    contact,
    phone,
    email: input.email.trim(),
    address: input.address.trim(),
    sector: input.sector.trim() || "Corporate",
    salespersonId,
    active: true,
  }
  const duplicate = duplicateOf(db, user, "customers.create", customer, input.allowDuplicate)
  if (duplicate) return { error: duplicate }
  return { db: act({ ...db, customers: [customer, ...db.customers] }, user, customer.id, `Added customer ${company}.`) }
}

const CUSTOMER_FIELDS = ["company", "contact", "phone", "email", "address", "sector"] as const
const FIELD_LABELS = { company: "company name", contact: "contact", phone: "phone", email: "email", address: "address", sector: "sector" }

/** Changes details, and the owner for someone who manages all customers. Fields left out stay as they are. */
export function editCustomer(db: Db, user: User, customerId: string, input: CustomerEdit): Mutation {
  if (!can(user, "customers.edit")) return { error: "Your role cannot edit customers." }
  const was = db.customers.find((row) => row.id === customerId)
  if (!was) return { error: "Customer not found." }
  if (!covers(user, "customers.edit", was.salespersonId)) return { error: "That customer is on another salesperson's book." }
  const next: Customer = { ...was }
  for (const field of CUSTOMER_FIELDS) {
    if (input[field] !== undefined) next[field] = input[field].trim()
  }
  if (!next.company || !next.contact || !next.phone) return { error: "Company, contact, and phone are required." }
  if (!next.sector) next.sector = was.sector
  if (input.salespersonId !== undefined && input.salespersonId !== was.salespersonId) {
    if (isOwnOnly(user, "customers.edit")) return { error: "Only someone who manages all customers can change the owner." }
    const problem = ownerProblem(db, input.salespersonId)
    if (problem) return { error: problem }
    next.salespersonId = input.salespersonId
  }
  const changed: string[] = CUSTOMER_FIELDS.filter((field) => next[field] !== was[field]).map((field) => FIELD_LABELS[field])
  const moved = next.salespersonId !== was.salespersonId
  if (!changed.length && !moved) return { db }
  // Only a change to what makes two customers the same needs checking again.
  if (next.company !== was.company || next.email !== was.email) {
    const duplicate = duplicateOf(db, user, "customers.edit", next, input.allowDuplicate)
    if (duplicate) return { error: duplicate }
  }
  const said = [
    ...(changed.length ? [`Changed ${changed.join(", ")} for customer ${was.company}.`] : []),
    ...(moved ? [`Moved customer ${next.company} from ${personName(db, was.salespersonId)} to ${personName(db, next.salespersonId)}.`] : []),
  ].join(" ")
  return { db: act({ ...db, customers: db.customers.map((row) => (row === was ? next : row)) }, user, customerId, said) }
}

/** A customer is switched off, never deleted: orders, payments and logins still point to it. */
export function setCustomerActive(db: Db, user: User, customerId: string, active: boolean): Mutation {
  if (!can(user, "customers.edit")) return { error: "Your role cannot edit customers." }
  const was = db.customers.find((row) => row.id === customerId)
  if (!was) return { error: "Customer not found." }
  if (!covers(user, "customers.edit", was.salespersonId)) return { error: "That customer is on another salesperson's book." }
  if (was.active === active) return { db }
  const customers = db.customers.map((row) => (row === was ? { ...row, active } : row))
  return { db: act({ ...db, customers }, user, customerId, `${active ? "Switched on" : "Switched off"} customer ${was.company}.`) }
}

const QUOTE_LABELS: Record<QuoteStatus | "expired", string> = { draft: "draft", sent: "sent", approved: "approved", rejected: "rejected", converted: "converted", expired: "expired" }

/** Whoever holds a quotation must be an active member of staff who can write them. */
function quoteOwnerProblem(db: Db, ownerId: string): string | null {
  const owner = db.users.find((row) => row.id === ownerId)
  return owner && owner.active && owner.kind === "staff" && can(owner, "quotations.manage") ? null : "Choose an active salesperson who writes quotations."
}

/** Lines picked from the catalog by id. Name, category, technique and cost are the product's own, so a price can be changed but not the cost. */
function quoteLines(db: Db, items: QuoteLineInput[]): LineDraft[] | string {
  if (!items.length) return "Add at least one product."
  const lines: LineDraft[] = []
  for (const item of items) {
    const product = db.products.find((row) => row.id === item.productId)
    if (!product) return "Choose each product from the catalog."
    const qty = Number(item.qty)
    const unitPrice = Number(item.unitPrice)
    if (!Number.isInteger(qty) || qty <= 0) return "Every product needs a whole quantity."
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return "Check the unit prices."
    lines.push({ productId: product.id, name: product.name, category: product.category, technique: product.technique, qty, unitPrice, unitCost: product.unitCost })
  }
  return lines
}

function sameLines(a: LineDraft[], b: LineDraft[]) {
  return a.length === b.length && a.every((line, index) => (["productId", "name", "category", "technique", "qty", "unitPrice", "unitCost"] as const).every((key) => line[key] === b[index]![key]))
}

function discountProblem(items: LineDraft[], charges: Charge[], discount: number): string | null {
  if (!Number.isFinite(discount) || discount < 0) return "Check the discount."
  return discount > orderMoney({ items, charges, discount: 0, vatRate: 0 }).gross ? "The discount cannot be more than the value of the products and charges." : null
}

function checkDate(db: Db, value: string): string | null {
  return value < today(db) ? "The validity date cannot be in the past." : null
}

/** A quotation this person may change: found, and on their book. */
function ownQuote(db: Db, user: User, quoteId: string): Quotation | string {
  const quote = db.quotations.find((row) => row.id === quoteId)
  if (!quote) return "Quotation not found."
  return covers(user, "quotations.manage", quote.salespersonId) ? quote : "That quotation is on another salesperson's book."
}

export function addQuotation(db: Db, user: User, input: QuoteInput): Mutation {
  if (!can(user, "quotations.manage")) return { error: "Your role cannot write quotations." }
  const owned = openCustomer(db, user, input.customerId, "quotations.manage")
  if (typeof owned === "string") return { error: owned }
  const lines = quoteLines(db, input.items)
  if (typeof lines === "string") return { error: lines }
  const charges = cleanCharges(input.charges ?? [])
  if (typeof charges === "string") return { error: charges }
  const discount = Number(input.discount) || 0
  const problem = discountProblem(lines, charges, discount) ?? checkDate(db, input.validUntil || shiftDate(14, today(db)))
  if (problem) return { error: problem }
  const salespersonId = isOwnOnly(user, "quotations.manage") ? user.id : input.salespersonId || user.id
  if (salespersonId !== user.id) {
    const owner = quoteOwnerProblem(db, salespersonId)
    if (owner) return { error: owner }
  }
  const quote: Quotation = {
    id: nextNumberedId(db, db.quotations.map((row) => row.id), db.settings.quotePrefix),
    customerId: owned.id,
    salespersonId,
    createdAt: today(db),
    validUntil: input.validUntil || shiftDate(14, today(db)),
    status: "draft",
    items: lines,
    charges,
    discount,
    // Frozen here, and taken again each time the draft is edited. It does not change once sent.
    vatRate: db.settings.vatRate,
    notes: input.notes.trim(),
    orderId: "",
  }
  return { db: noteCharges(act({ ...db, quotations: [quote, ...db.quotations] }, user, quote.id, `Drafted quotation ${quote.id} for ${owned.company}.`), user, quote.id, charges) }
}

/**
 * Changes a draft's customer, lines, discount, notes, and owner, and refreshes its VAT rate. A quotation
 * that has been sent keeps all of that, but its validity can still be extended.
 */
export function editQuotation(db: Db, user: User, quoteId: string, input: QuoteEdit): Mutation {
  if (!can(user, "quotations.manage")) return { error: "Your role cannot write quotations." }
  const was = ownQuote(db, user, quoteId)
  if (typeof was === "string") return { error: was }
  if (was.status === "converted") return { error: "This quotation is already an order." }
  if (was.status === "rejected") return { error: "Reopen the quotation to change it." }
  const next: Quotation = { ...was }
  const changed: string[] = []

  if (input.customerId !== undefined && input.customerId !== was.customerId) {
    const customer = openCustomer(db, user, input.customerId, "quotations.manage")
    if (typeof customer === "string") return { error: customer }
    next.customerId = customer.id
    changed.push("customer")
  }
  if (input.items !== undefined) {
    const lines = quoteLines(db, input.items)
    if (typeof lines === "string") return { error: lines }
    if (!sameLines(lines, was.items)) {
      next.items = lines
      changed.push("lines")
    }
  }
  if (input.charges !== undefined) {
    const charges = cleanCharges(input.charges)
    if (typeof charges === "string") return { error: charges }
    if (!sameCharges(charges, was.charges)) {
      next.charges = charges
      changed.push("charges")
    }
  }
  if (input.discount !== undefined && Number(input.discount) !== was.discount) {
    next.discount = Number(input.discount)
    changed.push("discount")
  }
  if (input.notes !== undefined && input.notes.trim() !== was.notes) {
    next.notes = input.notes.trim()
    changed.push("notes")
  }
  if (input.salespersonId !== undefined && input.salespersonId !== was.salespersonId) {
    if (isOwnOnly(user, "quotations.manage")) return { error: "Only someone who manages all quotations can change the salesperson." }
    const owner = quoteOwnerProblem(db, input.salespersonId)
    if (owner) return { error: owner }
    next.salespersonId = input.salespersonId
    changed.push("salesperson")
  }
  if (changed.length && was.status !== "draft") return { error: "Take the quotation back to draft to change it. Only its validity can change now." }
  const problem = discountProblem(next.items, next.charges, next.discount)
  if (problem) return { error: problem }
  if (input.validUntil !== undefined && input.validUntil !== was.validUntil) {
    const late = checkDate(db, input.validUntil)
    if (late) return { error: late }
    next.validUntil = input.validUntil
    changed.push("validity")
  }
  if (!changed.length) return { db }
  // Only a draft takes the company's current rate.
  if (was.status === "draft") next.vatRate = db.settings.vatRate
  const quotations = db.quotations.map((row) => (row === was ? next : row))
  return { db: act({ ...db, quotations }, user, quoteId, `Changed ${changed.join(", ")} on quotation ${quoteId}.`) }
}

export function setQuoteStatus(db: Db, user: User, quoteId: string, status: QuoteStatus): Mutation {
  if (!can(user, "quotations.manage")) return { error: "Your role cannot update quotations." }
  if (status === "converted") return { error: "Convert the quotation into an order instead." }
  const quote = ownQuote(db, user, quoteId)
  if (typeof quote === "string") return { error: quote }
  if (quote.status === "converted") return { error: "This quotation is already an order." }
  if (quote.status === status) return { db }
  if (!QUOTE_MOVES[quote.status].includes(status)) {
    return { error: `A ${QUOTE_LABELS[quote.status]} quotation cannot become ${QUOTE_LABELS[status]}.` }
  }
  // A quotation that has run out can only be closed, or have its validity extended.
  if (isExpired(quote, today(db)) && status !== "rejected" && status !== "draft") {
    return { error: `This quotation expired on ${formatDate(quote.validUntil)}. Extend its validity first.` }
  }
  const next = { ...db, quotations: db.quotations.map((row) => (row === quote ? { ...quote, status } : row)) }
  return { db: act(next, user, quoteId, `Quotation ${quoteId} marked ${status}.`) }
}

/** Turns an approved quotation into an order that starts at Design and holds its materials. It can happen once. */
export function convertQuotation(db: Db, user: User, quoteId: string, input: ConvertInput = {}): Mutation {
  if (!can(user, "quotations.convert")) return { error: "Your role cannot convert quotations." }
  const quote = db.quotations.find((row) => row.id === quoteId)
  if (!quote) return { error: "Quotation not found." }
  if (!covers(user, "quotations.convert", quote.salespersonId)) return { error: "That quotation is on another salesperson's book." }
  if (quote.status === "converted" || quote.orderId || db.orders.some((row) => row.quotationId === quote.id)) return { error: "This quotation is already an order." }
  if (quote.status !== "approved") return { error: "Approve the quotation before it becomes an order." }
  if (isExpired(quote, today(db))) return { error: `This quotation expired on ${formatDate(quote.validUntil)}. Extend its validity before converting it.` }
  const owned = openCustomer(db, user, quote.customerId, "quotations.convert")
  if (typeof owned === "string") return { error: owned }
  if (quote.items.some((item) => item.productId && !db.products.some((product) => product.id === item.productId))) return { error: "A product on this quotation is no longer in the catalog." }
  const deliveryDate = input.deliveryDate || shiftDate(14, today(db))
  if (deliveryDate < today(db)) return { error: "The delivery date cannot be in the past." }
  const orderId = nextNumberedId(db, db.orders.map((row) => row.id), db.settings.orderPrefix)
  const order: Order = {
    id: orderId,
    customerId: quote.customerId,
    salespersonId: quote.salespersonId,
    createdAt: today(db),
    deliveryDate,
    deliveredOn: "",
    stage: "design",
    items: quote.items.map((item) => ({ ...item, id: uid("li"), stage: "design", shortage: "" })),
    charges: quote.charges.map((charge) => ({ ...charge })),
    discount: quote.discount,
    // The rate the customer was quoted, so the order total is the quotation total.
    vatRate: quote.vatRate,
    instructions: quote.notes,
    address: owned.address,
    artworkStatus: "awaiting",
    artworkNote: "",
    productionTeam: db.settings.quoteTeam,
    qc: emptyQc(),
    quotationId: quote.id,
  }
  const quotations = db.quotations.map((row) => (row.id === quote.id ? { ...row, status: "converted" as const, orderId } : row))
  const next = { ...db, orders: [order, ...db.orders], quotations }
  const settled = act(settleStock(db, next, user), user, order.id, `Converted ${quote.id} into order ${order.id}.`)
  return { db: act(noteCharges(settled, user, order.id, order.charges), user, quote.id, `Converted into order ${order.id}.`) }
}

export function addOrder(db: Db, user: User, input: OrderInput): Mutation {
  if (!can(user, "orders.create")) return { error: "Your role cannot open orders." }
  const owned = openCustomer(db, user, input.customerId, "orders.create")
  if (typeof owned === "string") return { error: owned }
  const cleaned = cleanLines(input.items)
  if (typeof cleaned === "string") return { error: cleaned }
  if (cleaned.some((item) => item.productId && !db.products.some((product) => product.id === item.productId))) return { error: "Choose a product from the catalog, or type the product's name." }
  const charges = cleanCharges(input.charges ?? [])
  if (typeof charges === "string") return { error: charges }
  if (!input.deliveryDate) return { error: "Choose a delivery date." }
  const order: Order = {
    id: nextNumberedId(db, db.orders.map((row) => row.id), db.settings.orderPrefix),
    customerId: owned.id,
    salespersonId: isOwnOnly(user, "orders.create") ? user.id : input.salespersonId || user.id,
    createdAt: today(db),
    deliveryDate: input.deliveryDate,
    deliveredOn: "",
    stage: "confirmed",
    items: cleaned.map((item) => ({ ...item, id: uid("li"), stage: "pending", shortage: "" })),
    charges,
    discount: Math.max(0, Number(input.discount) || 0),
    vatRate: Math.max(0, Number(input.vatRate) || 0),
    instructions: input.instructions.trim(),
    address: input.address.trim() || owned.address,
    artworkStatus: "awaiting",
    artworkNote: "",
    productionTeam: input.productionTeam.trim() || "Unassigned",
    qc: emptyQc(),
    quotationId: "",
  }
  return { db: noteCharges(act(settleStock(db, { ...db, orders: [order, ...db.orders] }, user), user, order.id, `Opened order ${order.id} for ${owned.company}.`), user, order.id, charges) }
}

export type OrderDetails = Partial<Pick<Order, "deliveryDate" | "discount" | "vatRate" | "instructions" | "address" | "productionTeam">>

const DETAIL_LABEL: Record<keyof OrderDetails, string> = {
  deliveryDate: "delivery date",
  discount: "discount",
  vatRate: "VAT rate",
  instructions: "instructions",
  address: "address",
  productionTeam: "production team",
}

export function updateOrderDetails(db: Db, user: User, orderId: string, input: OrderDetails): Mutation {
  if (!can(user, "orders.edit")) return { error: "Your role cannot edit order details." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (!covers(user, "orders.edit", order.salespersonId)) return { error: "This order is not on your book." }
  if (order.stage === "delivered") return { error: "This order is delivered, so its details can no longer change." }
  const updated: Order = { ...order, ...input }
  updated.instructions = updated.instructions.trim()
  updated.address = updated.address.trim()
  updated.productionTeam = updated.productionTeam.trim() || "Unassigned"
  if (!updated.deliveryDate) return { error: "Choose a delivery date." }
  if (!updated.address) return { error: "Enter the delivery address." }
  const changes = (Object.keys(DETAIL_LABEL) as (keyof OrderDetails)[]).filter((key) => updated[key] !== order[key])
  if (!changes.length) return { db }
  if (changes.includes("discount") || changes.includes("vatRate")) {
    const money = orderMoney(updated)
    if (updated.discount > money.gross) return { error: "The discount cannot be more than the value of the products and charges." }
    const paid = collected(db, order.id)
    if (money.total < paid) return { error: `${cash(db, paid)} is already collected, so the total cannot drop below that.` }
  }
  // Long text is named in the log, short values are shown before and after.
  const summary = changes.map((key) => (key === "instructions" || key === "address" ? DETAIL_LABEL[key] : `${DETAIL_LABEL[key]} from ${order[key]} to ${updated[key]}`)).join(", ")
  return { db: act(replaceOrder(db, updated), user, order.id, `Changed ${summary} on ${order.id}.`) }
}

export function addPayment(db: Db, user: User, input: PaymentInput): Mutation {
  if (!can(user, "payments.record")) return { error: "Your role cannot record payments." }
  const order = db.orders.find((row) => row.id === input.orderId)
  if (!order) return { error: "Order not found." }
  if (!covers(user, "payments.record", order.salespersonId)) return { error: "This order is not on your book." }
  if (order.cancelledAt) return { error: "This order is cancelled, so it cannot take a payment." }
  const amount = Number(input.amount)
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter a payment amount." }
  const due = pendingOf(db, order)
  if (!db.settings.paymentMethods.includes(input.method)) return { error: "Choose a payment method." }
  if (amount > due) return { error: `The pending balance is ${cash(db, due)}.` }
  const date = input.date || today(db)
  if (date > today(db)) return { error: "The payment date cannot be in the future." }
  const payment = {
    id: uid("pay"),
    orderId: order.id,
    amount,
    date,
    method: input.method,
    note: input.note.trim(),
    recordedBy: user.name,
  }
  const next = { ...db, payments: [payment, ...db.payments] }
  const state = payState(next, order)
  const label = state === "paid" ? "fully paid" : "partially paid"
  return { db: act(next, user, order.id, `Recorded ${cash(db, amount)} by ${input.method}. Order is ${label}.`) }
}

export function voidPayment(db: Db, user: User, orderId: string, paymentId: string, reason: string): Mutation {
  if (!can(user, "payments.void")) return { error: "Your role cannot void payments." }
  const payment = db.payments.find((row) => row.id === paymentId && row.orderId === orderId)
  if (!payment) return { error: "Payment not found." }
  if (payment.voidedAt) return { error: "This payment is already void." }
  const why = reason.trim()
  if (!why) return { error: "Give a reason for voiding this payment." }
  const voided = { ...payment, voidedAt: new Date().toISOString(), voidedBy: user.name, voidReason: why }
  const next = { ...db, payments: db.payments.map((row) => (row.id === payment.id ? voided : row)) }
  return { db: act(next, user, orderId, `Voided the ${cash(db, payment.amount)} ${payment.method} payment dated ${formatDate(payment.date)} on ${orderId}. Reason: ${why}`) }
}

export function setArtwork(db: Db, user: User, orderId: string, status: ArtworkStatus, note?: string): Mutation {
  const customer = user.kind === "customer"
  if (!can(user, customer ? "artwork.approve" : "artwork.edit")) return { error: "Your role cannot update artwork." }
  if (customer && status !== "approved") return { error: "You can approve the artwork. The studio locks it after that." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (!customer && !covers(user, "artwork.edit", order.salespersonId)) return { error: "This order is not on your book." }
  if (customer && order.customerId !== user.customerId) return { error: "This order belongs to another company." }
  if (customer && (order.artworkStatus === "locked" || order.artworkStatus === "approved")) {
    return { error: "This artwork is already approved." }
  }
  if (status === "locked" && order.artworkStatus !== "approved" && order.artworkStatus !== "locked") {
    return { error: "The customer has to approve the artwork before it is locked." }
  }
  if (!customer && status === "locked" && !can(user, "artwork.lock")) {
    return { error: "The studio locks artwork after the customer approves it." }
  }
  const updated: Order = {
    ...order,
    artworkStatus: status,
    artworkNote: note === undefined ? order.artworkNote : note.trim(),
  }
  return { db: act(replaceOrder(db, updated), user, order.id, `Artwork on ${order.id} is now ${status.replaceAll("_", " ")}.`) }
}

export function setItemStage(db: Db, user: User, orderId: string, itemId: string, stage: ItemStage): Mutation {
  const designs = can(user, "items.stage.design")
  const produces = can(user, "items.stage.production")
  if (!designs && !produces) return { error: "Your role cannot update product progress." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  const inDesign = stage === "design" || stage === "pending"
  if (!inDesign && !produces) return { error: "Designers hand the line back once it leaves the studio." }
  if (inDesign && !designs) return { error: "Your role cannot update product progress." }
  const item = order.items.find((row) => row.id === itemId)
  if (!item) return { error: "Product line not found." }
  const updated: Order = { ...order, items: order.items.map((row) => (row.id === itemId ? { ...row, stage } : row)) }
  return { db: act(replaceOrder(db, updated), user, order.id, `${item.name} on ${order.id} moved to ${stage}.`) }
}

export function toggleQc(db: Db, user: User, orderId: string, flag: QcFlag): Mutation {
  if (!can(user, "qc.sign")) return { error: "A production supervisor has to sign the quality check." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  const qc = { ...order.qc, [flag]: !order.qc[flag] }
  if (qcPassed(qc)) {
    qc.approvedBy = user.name
    qc.approvedAt = today(db)
  } else {
    qc.approvedBy = ""
    qc.approvedAt = ""
  }
  return { db: act(replaceOrder(db, { ...order, qc }), user, order.id, `Updated the quality checklist on ${order.id}.`) }
}

export function advanceOrder(db: Db, user: User, orderId: string): Mutation {
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (!canAdvance(user, order.stage) && order.stage !== "delivered") return { error: "Your role cannot move this stage." }
  const blocker = advanceBlocker(order, db)
  if (blocker) return { error: blocker }
  const upcoming = nextStage(order.stage)
  if (!upcoming) return { error: "This order is already delivered." }
  let items = order.items
  if (upcoming === "production") {
    items = items.map((item) => (item.stage === "pending" || item.stage === "design" ? { ...item, stage: machineStage(item.technique, db.settings.manufacturingTechniques) } : item))
  }
  if (upcoming === "packing") {
    items = items.map((item) => (item.stage === "ready" ? item : { ...item, stage: "packing" }))
  }
  if (upcoming === "ready" || upcoming === "out_for_delivery" || upcoming === "delivered") {
    items = items.map((item) => ({ ...item, stage: "ready" as const }))
  }
  let artworkStatus = order.artworkStatus
  if (upcoming === "artwork_approved" && artworkStatus !== "locked") artworkStatus = "approved"
  if (upcoming === "materials") artworkStatus = "locked"
  const updated: Order = {
    ...order,
    stage: upcoming,
    items,
    artworkStatus,
    deliveredOn: upcoming === "delivered" ? today(db) : order.deliveredOn,
    qc: upcoming === "packing" && !qcPassed(order.qc) ? order.qc : order.qc,
  }
  let deliveries = db.deliveries
  if (upcoming === "out_for_delivery") {
    deliveries = deliveries.map((delivery) => (delivery.orderId === order.id && delivery.status !== "delivered" ? { ...delivery, status: "out" } : delivery))
  }
  if (upcoming === "delivered") {
    deliveries = deliveries.map((delivery) =>
      delivery.orderId === order.id && delivery.status !== "delivered"
        ? { ...delivery, status: "delivered", deliveredAt: new Date().toISOString() }
        : delivery,
    )
  }
  const from = stageName(db, order.stage)
  const to = stageName(db, upcoming)
  return { db: act(settleStock(db, { ...replaceOrder(db, updated), deliveries }, user), user, order.id, `${order.id} moved from ${from} to ${to}.`) }
}

export function overrideStage(db: Db, user: User, orderId: string, stage: OrderStage): Mutation {
  if (!can(user, "orders.override")) return { error: "Only the owner or admin can jump a stage." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (order.cancelledAt) return { error: "This order is cancelled and can no longer change." }
  const updated: Order = {
    ...order,
    stage,
    deliveredOn: stage === "delivered" ? order.deliveredOn || today(db) : "",
    qc: stage === "delivered" || stage === "ready" ? doneQc(today(db), user.name) : order.qc,
  }
  return { db: act(settleStock(db, replaceOrder(db, updated), user), user, order.id, `Stage on ${order.id} set to ${stageName(db, stage)}.`) }
}

export function cancelOrder(db: Db, user: User, orderId: string, reason: string): Mutation {
  if (!can(user, "orders.cancel")) return { error: "Your role cannot cancel orders." }
  const order = db.orders.find((row) => row.id === orderId)
  if (!order) return { error: "Order not found." }
  if (order.cancelledAt) return { error: "This order is already cancelled." }
  if (order.stage === "delivered") return { error: "A delivered order cannot be cancelled." }
  const why = reason.trim()
  if (!why) return { error: "Give a reason for cancelling this order." }
  // Refunds are not recorded yet, so money received must stay with a live order.
  if (db.payments.some((payment) => payment.orderId === order.id && !payment.voidedAt)) return { error: "This order has payments, so it cannot be cancelled." }
  const updated: Order = { ...order, cancelledAt: new Date().toISOString(), cancelledBy: user.name, cancelReason: why }
  return { db: act(settleStock(db, replaceOrder(db, updated), user), user, order.id, `Cancelled ${order.id}. Reason: ${why}`) }
}

export function saveDelivery(db: Db, user: User, input: DeliveryInput): Mutation {
  if (!can(user, "delivery.manage")) return { error: "Your role cannot schedule deliveries." }
  const order = db.orders.find((row) => row.id === input.orderId)
  if (!order) return { error: "Order not found." }
  if (!input.driver.trim()) return { error: "Enter the driver." }
  if (!Number.isFinite(input.packages) || input.packages <= 0) return { error: "Enter the number of packages." }
  const current = activeDelivery(db, order.id)
  const record: Delivery = {
    id: current?.id ?? uid("dlv"),
    orderId: order.id,
    driver: input.driver.trim(),
    contact: input.contact.trim(),
    phone: input.phone.trim(),
    packages: Math.round(input.packages),
    area: input.area.trim(),
    scheduledDate: input.scheduledDate || order.deliveryDate,
    status: current?.status === "out" ? "out" : "scheduled",
    deliveredAt: "",
    proofNote: input.proofNote.trim(),
    signature: input.signature.trim(),
    proofPhoto: input.proofPhoto,
  }
  const deliveries = current ? db.deliveries.map((delivery) => (delivery.id === current.id ? record : delivery)) : [record, ...db.deliveries]
  return { db: act({ ...db, deliveries }, user, order.id, `Delivery for ${order.id} assigned to ${record.driver}.`) }
}

export function confirmDelivery(db: Db, user: User, input: DeliveryInput): Mutation {
  if (!can(user, "delivery.manage")) return { error: "Your role cannot confirm delivery." }
  const order = db.orders.find((row) => row.id === input.orderId)
  if (!order) return { error: "Order not found." }
  if (order.cancelledAt) return { error: "This order is cancelled and cannot be delivered." }
  if (order.stage !== "ready" && order.stage !== "out_for_delivery") {
    return { error: "The order has to be ready before it can be delivered." }
  }
  if (!input.driver.trim()) return { error: "Assign a driver." }
  if (!input.proofNote.trim() && !input.signature.trim()) return { error: "Add a receiver note or a signature name." }
  const current = activeDelivery(db, order.id)
  const record: Delivery = {
    id: current?.id ?? uid("dlv"),
    orderId: order.id,
    driver: input.driver.trim(),
    contact: input.contact.trim(),
    phone: input.phone.trim(),
    packages: Math.max(1, Math.round(Number(input.packages) || 1)),
    area: input.area.trim(),
    scheduledDate: input.scheduledDate || today(db),
    status: "delivered",
    deliveredAt: new Date().toISOString(),
    proofNote: input.proofNote.trim(),
    signature: input.signature.trim(),
    proofPhoto: input.proofPhoto,
  }
  const deliveries = current ? db.deliveries.map((delivery) => (delivery.id === current.id ? record : delivery)) : [record, ...db.deliveries]
  const updated: Order = { ...order, stage: "delivered", deliveredOn: today(db), items: order.items.map((item) => ({ ...item, stage: "ready" })) }
  return { db: act(settleStock(db, { ...replaceOrder(db, updated), deliveries }, user), user, order.id, `${order.id} delivered by ${record.driver}.`) }
}

// ---- stock, products, suppliers, and purchases ----

export interface MaterialInput {
  sku: string
  name: string
  unit: string
  reorderLevel: number
  supplierId: string
  /** Kept as it was when the person may not see costs. */
  purchasePrice?: number
  /** Left as it was when the person may not see prices. Null clears it. */
  sellingPrice?: number | null
  /** Only for a new material. Later changes are made by counting. */
  openingCount?: number
  /** Only for a new material: the opening quantity is a guess, until a count confirms it. */
  openingEstimate?: boolean
}

export type SupplierInput = Omit<Supplier, "id">

export interface ProductInput {
  name: string
  category: string
  technique: string
  qty: number
  /** Money the person may not see is left as it was. */
  unitPrice?: number
  unitCost?: number
}

export interface PurchaseInput {
  supplierId: string
  expectedOn: string
  note: string
  lines: { stockId: string; qty: number; unitCost: number }[]
}

const whole = (value: number) => Number.isInteger(value) && value > 0
export const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

function move(db: Db, user: User, entry: Pick<StockMove, "stockId" | "kind" | "qty" | "note"> & { purchaseId?: string }): StockMove {
  return { orderId: "", purchaseId: "", ...entry, id: uid("mov"), date: today(db), actor: user.name }
}

/** Adds a material, or changes the one with this id. */
export function saveMaterial(db: Db, user: User, input: MaterialInput, id?: string): Mutation {
  if (!can(user, "stock.edit")) return { error: "Your role cannot change stock." }
  const current = db.stocks.find((item) => item.id === id)
  if (id && !current) return { error: "Material not found." }
  const sku = input.sku.trim()
  const name = input.name.trim()
  const unit = input.unit.trim()
  if (!sku || !name || !unit) return { error: "Code, name, and unit are required." }
  if (db.stocks.some((item) => item.id !== id && sameText(item.sku, sku))) return { error: `Another material already uses the code ${sku}.` }
  if (!Number.isInteger(input.reorderLevel) || input.reorderLevel < 0) return { error: "The reorder level must be a whole number." }
  if (input.supplierId && !db.suppliers.some((supplier) => supplier.id === input.supplierId)) return { error: "Choose a supplier from the list." }
  const price = can(user, "cost.view") && input.purchasePrice !== undefined ? input.purchasePrice : (current?.purchasePrice ?? 0)
  if (!Number.isFinite(price) || price < 0) return { error: "Enter the buying price." }
  const selling = can(user, "prices.view") && input.sellingPrice !== undefined ? input.sellingPrice : (current?.sellingPrice ?? null)
  if (selling !== null && (!Number.isFinite(selling) || selling < 0)) return { error: "Enter the selling price, or leave it empty." }
  const opening = current ? 0 : (input.openingCount ?? 0)
  if (!Number.isInteger(opening) || opening < 0) return { error: "The opening count must be a whole number." }
  const estimated = current ? current.onHandEstimated : Boolean(input.openingEstimate)
  const item: StockItem = {
    id: current?.id ?? uid("stk"), sku, name, unit, reorderLevel: input.reorderLevel, supplierId: input.supplierId, purchasePrice: price, sellingPrice: selling,
    onHand: current?.onHand ?? opening, onHandEstimated: estimated, damaged: current?.damaged ?? 0,
  }
  const stocks = current ? db.stocks.map((row) => (row.id === item.id ? item : row)) : [...db.stocks, item]
  const moves = opening ? [move(db, user, { stockId: item.id, kind: "count", qty: opening, note: estimated ? `Opening estimate of ${opening}` : "Opening count" }), ...db.moves] : db.moves
  const message = current ? `Changed the material ${name} (${sku}).` : `Added the material ${name} (${sku}) with ${opening} ${unit} on hand${estimated ? " (an estimate)" : ""}.`
  return { db: act({ ...db, stocks, moves }, user, item.id, message) }
}

/** Records what a stock count found on the shelf. */
export function countStock(db: Db, user: User, stockId: string, counted: number, note: string): Mutation {
  if (!can(user, "stock.edit")) return { error: "Your role cannot change stock." }
  const stock = db.stocks.find((item) => item.id === stockId)
  if (!stock) return { error: "Material not found." }
  if (!Number.isInteger(counted) || counted < 0) return { error: "Enter the quantity counted, as a whole number." }
  const difference = counted - stock.onHand
  const why = note.trim()
  const estimated = stock.onHandEstimated
  const message = `Counted ${counted} ${stock.unit} of ${stock.name}. The record said ${stock.onHand}${estimated ? " (an estimate). Estimate cleared." : "."}${why ? ` ${why}` : ""}`
  // A count that agrees with the record is still worth logging, but moves nothing. It still ends an estimate.
  if (!difference && !estimated) return { db: act(db, user, stock.id, message) }
  const stocks = db.stocks.map((item) => (item.id === stock.id ? { ...item, onHand: counted, onHandEstimated: false } : item))
  const text = estimated ? `Counted ${counted}, estimate cleared${why ? `. ${why}` : ""}` : why || "Stock count"
  const moves = difference ? [move(db, user, { stockId, kind: "count", qty: difference, note: text }), ...db.moves] : db.moves
  return { db: act({ ...db, stocks, moves }, user, stock.id, message) }
}

/**
 * Records a quantity that is a guess, for a company that does not know its stock yet. It is the same
 * on-hand number, marked as an estimate until a stock count confirms it. Reservations and shortages
 * work from it as from any quantity.
 */
export function estimateStock(db: Db, user: User, stockId: string, qty: number, note: string): Mutation {
  if (!can(user, "stock.edit")) return { error: "Your role cannot change stock." }
  const stock = db.stocks.find((item) => item.id === stockId)
  if (!stock) return { error: "Material not found." }
  if (!Number.isInteger(qty) || qty < 0) return { error: "Enter the estimated quantity, as a whole number." }
  const why = note.trim()
  const difference = qty - stock.onHand
  const message = `Set the estimated quantity of ${stock.name} to ${qty} ${stock.unit}. The record said ${stock.onHand}.${why ? ` ${why}` : ""}`
  const stocks = db.stocks.map((item) => (item.id === stock.id ? { ...item, onHand: qty, onHandEstimated: true } : item))
  const moves = difference ? [move(db, user, { stockId, kind: "count", qty: difference, note: `Set estimated quantity to ${qty}${why ? `. ${why}` : ""}` }), ...db.moves] : db.moves
  return { db: act({ ...db, stocks, moves }, user, stock.id, message) }
}

export function recordDamage(db: Db, user: User, stockId: string, qty: number, note: string): Mutation {
  if (!can(user, "stock.edit")) return { error: "Your role cannot change stock." }
  const stock = db.stocks.find((item) => item.id === stockId)
  if (!stock) return { error: "Material not found." }
  if (!whole(qty)) return { error: "Enter the damaged quantity, as a whole number." }
  if (qty > stock.onHand) return { error: `Only ${Math.max(0, stock.onHand)} ${stock.unit} are on hand.` }
  const stocks = db.stocks.map((item) => (item.id === stockId ? { ...item, onHand: item.onHand - qty, damaged: item.damaged + qty } : item))
  const moves = [move(db, user, { stockId, kind: "damage", qty, note: note.trim() || "Damaged in the workshop" }), ...db.moves]
  return { db: act({ ...db, stocks, moves }, user, stockId, `Recorded ${qty} ${stock.unit} of ${stock.name} as damaged.`) }
}

export function saveSupplierDetails(db: Db, user: User, input: SupplierInput, id?: string): Mutation {
  if (!can(user, "purchases.manage")) return { error: "Your role cannot manage suppliers." }
  const current = db.suppliers.find((row) => row.id === id)
  if (id && !current) return { error: "Supplier not found." }
  const name = input.name.trim()
  if (!name) return { error: "Enter the supplier's name." }
  if (db.suppliers.some((row) => row.id !== id && sameText(row.name, name))) return { error: `${name} is already a supplier.` }
  const supplier: Supplier = {
    id: current?.id ?? uid("sup"), name, contact: input.contact.trim(), phone: input.phone.trim(), email: input.email.trim(), category: input.category.trim(),
  }
  const suppliers = current ? db.suppliers.map((row) => (row.id === supplier.id ? supplier : row)) : [...db.suppliers, supplier]
  return { db: act({ ...db, suppliers }, user, supplier.id, `${current ? "Changed" : "Added"} the supplier ${name}.`) }
}

/** Adds a product to the catalog, or changes the one with this id. Its bill of materials is kept. */
export function saveProductDetails(db: Db, user: User, input: ProductInput, id?: string): Mutation {
  if (!can(user, "settings.manage")) return { error: "Your role cannot change products." }
  const current = db.products.find((row) => row.id === id)
  if (id && !current) return { error: "Product not found." }
  const name = input.name.trim()
  if (!name) return { error: "Enter the product's name." }
  if (db.products.some((row) => row.id !== id && sameText(row.name, name))) return { error: `There is already a product called ${name}.` }
  if (!whole(input.qty)) return { error: "The usual quantity must be a whole number." }
  const unitPrice = can(user, "prices.view") && input.unitPrice !== undefined ? input.unitPrice : (current?.unitPrice ?? 0)
  const unitCost = can(user, "cost.view") && input.unitCost !== undefined ? input.unitCost : (current?.unitCost ?? 0)
  if (![unitPrice, unitCost].every((value) => Number.isFinite(value) && value >= 0)) return { error: "Check the price and the cost." }
  const product: Product = {
    id: current?.id ?? uid("prd"), name, category: input.category.trim() || "General", technique: input.technique.trim() || "Customization",
    qty: input.qty, unitPrice, unitCost, materials: current?.materials ?? [],
  }
  const products = current ? db.products.map((row) => (row.id === product.id ? product : row)) : [...db.products, product]
  return { db: act({ ...db, products }, user, product.id, `${current ? "Changed" : "Added"} the product ${name}.`) }
}

/**
 * Sets what one unit of a product takes. Order lines that already hold material keep it. Open
 * orders holding nothing for this product start holding it.
 */
export function saveBillOfMaterials(db: Db, user: User, productId: string, materials: Product["materials"]): Mutation {
  if (!can(user, "stock.edit")) return { error: "Your role cannot change bills of materials." }
  const product = db.products.find((row) => row.id === productId)
  if (!product) return { error: "Product not found." }
  if (materials.some((row) => !db.stocks.some((item) => item.id === row.stockId))) return { error: "Choose materials from the stock list." }
  if (new Set(materials.map((row) => row.stockId)).size !== materials.length) return { error: "List each material once." }
  if (materials.some((row) => !whole(row.qty))) return { error: "Every quantity must be a whole number above zero." }
  const products = db.products.map((row) => (row.id === product.id ? { ...row, materials } : row))
  const list = materials.length ? materialList(db, materials) : "nothing"
  const next = act({ ...db, products }, user, product.id, `One ${product.name} now takes ${list}.`)
  return { db: holdMaterials(next, user, db.orders, product.id) }
}

export function addPurchase(db: Db, user: User, input: PurchaseInput): Mutation {
  if (!can(user, "purchases.manage")) return { error: "Your role cannot raise a purchase." }
  if (!can(user, "cost.view")) return { error: "Raising a purchase needs permission to see costs." }
  const supplier = db.suppliers.find((row) => row.id === input.supplierId)
  if (!supplier) return { error: "Choose a supplier." }
  if (!input.lines.length) return { error: "Add at least one material." }
  if (input.lines.some((line) => !db.stocks.some((item) => item.id === line.stockId))) return { error: "Choose materials from the stock list." }
  if (input.lines.some((line) => !whole(line.qty))) return { error: "Every quantity must be a whole number above zero." }
  if (input.lines.some((line) => !Number.isFinite(line.unitCost) || line.unitCost < 0)) return { error: "Check the unit costs." }
  const purchase: Purchase = {
    id: nextNumberedId(db, db.purchases.map((row) => row.id), db.settings.purchasePrefix),
    supplierId: supplier.id,
    createdAt: today(db),
    expectedOn: input.expectedOn || today(db),
    status: "sent",
    note: input.note.trim(),
    lines: input.lines.map((line) => ({ id: uid("pl"), stockId: line.stockId, qty: line.qty, unitCost: line.unitCost, received: 0 })),
  }
  const list = materialList(db, input.lines)
  return { db: act({ ...db, purchases: [purchase, ...db.purchases] }, user, purchase.id, `Sent ${purchase.id} to ${supplier.name} for ${list}.`) }
}

/**
 * Takes in some or all of what a purchase is still waiting for. The supplier expense covers only
 * what arrives now, so the same goods are never charged twice.
 */
export function receivePurchase(db: Db, user: User, purchaseId: string, receipts: { lineId: string; qty: number }[]): Mutation {
  if (!can(user, "purchases.manage")) return { error: "Your role cannot receive goods." }
  const purchase = db.purchases.find((row) => row.id === purchaseId)
  if (!purchase) return { error: "Purchase not found." }
  if (purchase.status === "cancelled") return { error: "This purchase is cancelled." }
  if (purchase.status === "received") return { error: "Everything on this purchase has already been received." }
  if (!receipts.length) return { error: "Enter what arrived." }
  if (new Set(receipts.map((row) => row.lineId)).size !== receipts.length) return { error: "List each line once." }
  for (const receipt of receipts) {
    const line = purchase.lines.find((row) => row.id === receipt.lineId)
    if (!line) return { error: "That line is not on this purchase." }
    if (!whole(receipt.qty)) return { error: "Enter the quantity that arrived, as a whole number." }
    const waiting = line.qty - line.received
    if (receipt.qty > waiting) {
      const stock = db.stocks.find((item) => item.id === line.stockId)
      return { error: `Only ${waiting} ${stock?.unit ?? ""} of ${stock?.name ?? "this material"} are still to come.` }
    }
  }
  const arriving = new Map(receipts.map((row) => [row.lineId, row.qty]))
  const taken = purchase.lines.filter((line) => arriving.has(line.id)).map((line) => ({ stockId: line.stockId, qty: arriving.get(line.id)!, unitCost: line.unitCost }))
  const amounts = byMaterial(taken)
  const stocks = db.stocks.map((item) => (amounts.has(item.id) ? { ...item, onHand: item.onHand + amounts.get(item.id)! } : item))
  const moves = [...amounts].map(([stockId, qty]) => move(db, user, { stockId, kind: "in", qty, note: `Received on ${purchase.id}`, purchaseId: purchase.id }))
  const lines = purchase.lines.map((line) => ({ ...line, received: line.received + (arriving.get(line.id) ?? 0) }))
  const status = lines.every((line) => line.received === line.qty) ? ("received" as const) : ("partly_received" as const)
  const purchases = db.purchases.map((row) => (row.id === purchase.id ? { ...row, lines, status } : row))
  // Added in hundredths.
  const value = taken.reduce((sum, line) => sum + line.qty * Math.round(line.unitCost * 100), 0) / 100
  const expenses = value > 0
    ? [{ id: uid("exp"), date: today(db), category: "supplier" as const, amount: value, note: `Goods received on ${purchase.id}`, orderId: "", supplierId: purchase.supplierId, purchaseId: purchase.id, recordedBy: user.name }, ...db.expenses]
    : db.expenses
  const message = `Received ${materialList(db, taken)} on ${purchase.id}.${status === "received" ? " Nothing more is due." : ""}`
  return { db: act({ ...db, stocks, moves: [...moves, ...db.moves], purchases, expenses }, user, purchase.id, message) }
}

/** Stops waiting for the rest. What already arrived stays in stock, with its expense. */
export function cancelPurchase(db: Db, user: User, purchaseId: string): Mutation {
  if (!can(user, "purchases.manage")) return { error: "Your role cannot cancel purchases." }
  const purchase = db.purchases.find((row) => row.id === purchaseId)
  if (!purchase) return { error: "Purchase not found." }
  if (purchase.status === "cancelled") return { error: "This purchase is already cancelled." }
  if (purchase.status === "received") return { error: "Everything on this purchase has arrived, so it cannot be cancelled." }
  const purchases = db.purchases.map((row) => (row.id === purchase.id ? { ...row, status: "cancelled" as const } : row))
  const kept = purchase.lines.filter((line) => line.received > 0).map((line) => ({ stockId: line.stockId, qty: line.received }))
  const message = `Cancelled ${purchase.id}.${kept.length ? ` Already received and kept in stock: ${materialList(db, kept)}.` : ""}`
  return { db: act({ ...db, purchases }, user, purchase.id, message) }
}

export function addExpense(db: Db, user: User, input: { category: ExpenseCategory; amount: number; date: string; note: string; orderId: string }): Mutation {
  if (!can(user, "expenses.record")) return { error: "Your role cannot record expenses." }
  if (input.category === "supplier") return { error: "Supplier invoices are recorded when a purchase is received." }
  const amount = Number(input.amount)
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter the amount." }
  if (input.orderId && !db.orders.some((order) => order.id === input.orderId)) return { error: "That order does not exist." }
  const expense = {
    id: uid("exp"),
    date: input.date || today(db),
    category: input.category,
    amount,
    note: input.note.trim(),
    orderId: input.orderId.trim(),
    supplierId: "",
    purchaseId: "",
    recordedBy: user.name,
  }
  return { db: act({ ...db, expenses: [expense, ...db.expenses] }, user, expense.orderId || expense.id, `Recorded ${cash(db, amount)} ${input.category} expense.`) }
}

export function addTask(db: Db, user: User, input: { title: string; assigneeId: string; orderId: string; due: string }): Mutation {
  if (!can(user, "tasks.create")) return { error: "Your role cannot assign workshop tasks." }
  const title = input.title.trim()
  if (!title) return { error: "Describe the task." }
  if (!db.users.some((row) => row.id === input.assigneeId)) return { error: "Choose who will do it." }
  const task: Task = {
    id: uid("task"),
    title,
    assigneeId: input.assigneeId,
    orderId: input.orderId.trim(),
    due: input.due || today(db),
    status: "open",
    createdAt: today(db),
  }
  return { db: act({ ...db, tasks: [task, ...db.tasks] }, user, task.orderId || task.id, `Assigned “${title}”.`) }
}

export function setTaskStatus(db: Db, user: User, taskId: string, status: Task["status"]): Mutation {
  const task = db.tasks.find((row) => row.id === taskId)
  if (!task) return { error: "Task not found." }
  if (!covers(user, "tasks.update", task.assigneeId)) return { error: "Only the assignee or a manager can update this task." }
  const tasks = db.tasks.map((row) => (row.id === taskId ? { ...row, status } : row))
  return { db: act({ ...db, tasks }, user, task.orderId || task.id, `${task.title} is ${status}.`) }
}
