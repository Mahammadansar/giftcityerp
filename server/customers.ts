// Customers: who they are, who owns them, and what they have ordered and owe. The rules are in
// src/mutations.ts. A sales executive reaches only their own customers; everyone else follows the
// scope their permission gives. Every change answers with the customer as the person now sees it.
import express, { Router, type Response } from "express"
import { addCustomer, editCustomer, setCustomerActive, type CustomerEdit } from "../src/mutations.ts"
import { collected, orderMoney, pendingOf, personName } from "../src/domain.ts"
import type { CustomerOrderRow, CustomerRow, CustomersView, CustomerView } from "../src/shared/api.ts"
import { can, scopeCustomers, scopeOrders, scopePayments } from "../src/shared/permissions.ts"
import type { Customer, Db, User } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { apply, changeBooks } from "./change.ts"
import { activityFor, fils, loadBooks } from "./data/books.ts"
import { queryValue, sendExport, yesNo, type Column } from "./excel.ts"
import { loadUsers } from "./data/roles.ts"
import { bool, fail, object, oneOf, Problem, required, text } from "./validate.ts"

export const customerRoutes = Router()
customerRoutes.use(express.json({ limit: "20kb" }))

const manages = (user: User) => user.grants["customers.edit"] === "all"
const owners = (db: Db) => db.users.filter((user) => user.active && user.kind === "staff" && can(user, "customers.view")).map(({ id, name }) => ({ id, name }))

/** What this person sees of one customer's orders. Money follows the permission to see prices. */
function ordersOf(db: Db, user: User, customerId: string) {
  return scopeOrders(db, user).filter((order) => order.customerId === customerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
}

function rowOf(db: Db, user: User, customer: Customer): CustomerRow {
  const orders = ordersOf(db, user, customer.id)
  const owed = orders.reduce((sum, order) => sum + fils(pendingOf(db, order)), 0) / 100
  return { ...customer, ownerName: personName(db, customer.salespersonId), orders: orders.length, ...(can(user, "prices.view") ? { owed } : {}) }
}

export function customersView(db: Db, user: User, filters: { q?: string; owner?: string; status?: string } = {}): CustomersView {
  const words = (filters.q ?? "").toLowerCase().split(/\s+/).filter(Boolean)
  const rows = scopeCustomers(db, user)
    .filter((customer) => !filters.owner || customer.salespersonId === filters.owner)
    .filter((customer) => filters.status === "all" || customer.active === (filters.status !== "inactive"))
    .filter((customer) => {
      const haystack = `${customer.company} ${customer.contact} ${customer.email} ${customer.phone} ${customer.sector}`.toLowerCase()
      return words.every((word) => haystack.includes(word))
    })
    .map((customer) => rowOf(db, user, customer))
    .sort((a, b) => a.company.localeCompare(b.company))
  return { customers: rows, owners: manages(user) ? owners(db) : [], canAdd: can(user, "customers.create"), canEdit: can(user, "customers.edit"), manageAll: manages(user) }
}

/** Another company's customer, or one outside this person's book, looks exactly like a missing one. */
function visible(db: Db, user: User, id: string) {
  const customer = scopeCustomers(db, user).find((row) => row.id === id)
  if (!customer) throw new Problem(404, "Customer not found.")
  return customer
}

export async function customerView(res: Response, db: Db, user: User, id: string): Promise<CustomerView> {
  const customer = visible(db, user, id)
  const showMoney = can(user, "prices.view")
  const orders = ordersOf(db, user, id)
  const rows: CustomerOrderRow[] = orders.map((order) => {
    const money = orderMoney(order)
    return {
      id: order.id, createdAt: order.createdAt, deliveryDate: order.deliveryDate, stage: order.stage, cancelled: Boolean(order.cancelledAt),
      ...(showMoney ? { total: money.total, paid: collected(db, order.id), pending: pendingOf(db, order) } : {}),
    }
  })
  const own = new Set(orders.map((order) => order.id))
  const view: CustomerView = {
    customer: rowOf(db, user, customer),
    orders: rows,
    activity: await activityFor(currentData(res), id, showMoney),
    canEdit: can(user, "customers.edit") && (manages(user) || customer.salespersonId === user.id),
    manageAll: manages(user),
    owners: manages(user) ? owners(db) : [],
  }
  if (showMoney) {
    view.payments = scopePayments(db, user).filter((payment) => own.has(payment.orderId))
    view.owed = rows.reduce((sum, row) => sum + fils(row.pending ?? 0), 0) / 100
  }
  if (can(user, "users.manage")) {
    const logins = (await loadUsers(currentData(res))).filter((login) => login.customerId)
    const shown = ({ id: loginId, name, email, active }: User) => ({ id: loginId, name, email, active })
    view.logins = logins.filter((login) => login.customerId === id).map(shown)
    view.otherLogins = logins.filter((login) => login.customerId !== id).map((login) => ({ ...shown(login), company: db.customers.find((entry) => entry.id === login.customerId)?.company ?? "" }))
  }
  return view
}

const FIELDS = ["company", "contact", "phone", "email", "address", "sector"] as const
const LIMITS = { company: 200, contact: 100, phone: 50, email: 200, address: 500, sector: 100 }

function readFields(input: Record<string, unknown>): CustomerEdit {
  const edit: CustomerEdit = {}
  for (const field of FIELDS) {
    if (input[field] === undefined) continue
    const value = text(input[field], field[0]!.toUpperCase() + field.slice(1), LIMITS[field]).trim()
    if (field === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail("Enter a valid email address.")
    edit[field] = value
  }
  if (input.salespersonId !== undefined) edit.salespersonId = required(input.salespersonId, "Owner", 100)
  if (input.allowDuplicate !== undefined) edit.allowDuplicate = bool(input.allowDuplicate, "Allow duplicate")
  return edit
}

const KEYS = [...FIELDS, "salespersonId", "allowDuplicate"]

/** The list's filters, as the screen keeps them in the address. */
function listFilters(req: express.Request) {
  const read = queryValue(req)
  const status = read("status") === undefined ? "active" : oneOf(read("status"), "Status", ["active", "inactive", "all"] as const)
  return { q: read("q"), owner: read("owner"), status }
}

customerRoutes.get("/", requirePermission("customers.view", "Your role cannot open customers."), async (req, res) => {
  res.json(customersView(await loadBooks(currentData(res)), currentUser(res), listFilters(req)))
})

// The customer list as this person sees it, with the screen's own filters. Registered before /:id.
customerRoutes.get("/export.xlsx", requirePermission("customers.view", "Your role cannot open customers."), requirePermission("customers.export", "Your role cannot export customers."), async (req, res) => {
  const user = currentUser(res)
  const db = await loadBooks(currentData(res))
  const { customers } = customersView(db, user, listFilters(req))
  const columns: Column<CustomerRow>[] = [
    { header: "Company", kind: "text", value: (row) => row.company, width: 30 },
    { header: "Contact", kind: "text", value: (row) => row.contact },
    { header: "Phone", kind: "text", value: (row) => row.phone },
    { header: "Email", kind: "text", value: (row) => row.email, width: 26 },
    { header: "Address", kind: "text", value: (row) => row.address, width: 30 },
    { header: "Sector", kind: "text", value: (row) => row.sector },
    { header: "Owner", kind: "text", value: (row) => row.ownerName },
    { header: "Active", kind: "text", value: (row) => yesNo(row.active) },
    { header: "Orders", kind: "number", value: (row) => row.orders },
    ...(can(user, "prices.view") ? [{ header: `Owed (${db.settings.currency})`, kind: "money", value: (row) => row.owed } satisfies Column<CustomerRow>] : []),
  ]
  await sendExport(res, "customers", { name: "Customers", columns, rows: customers }, db.settings.timezone)
})

customerRoutes.get("/:id", requirePermission("customers.view", "Your role cannot open customers."), async (req, res) => {
  res.json(await customerView(res, await loadBooks(currentData(res)), currentUser(res), String(req.params.id)))
})

customerRoutes.post("/", requirePermission("customers.create", "Your role cannot add customers."), async (req, res) => {
  const user = currentUser(res)
  const input = object(req.body, "The customer", KEYS)
  const fields = readFields(input)
  for (const field of ["company", "contact", "phone"] as const) required(fields[field], field[0]!.toUpperCase() + field.slice(1), LIMITS[field])
  let id = ""
  const view = await changeBooks(
    res,
    (db) => {
      const made = apply(addCustomer(db, user, { company: "", contact: "", phone: "", email: "", address: "", sector: "", salespersonId: "", ...fields }))
      id = made.customers[0]!.id
      return made
    },
    (saved) => customerView(res, saved, user, id),
  )
  res.status(201).json(view)
})

customerRoutes.patch("/:id", requirePermission("customers.edit", "Your role cannot edit customers."), async (req, res) => {
  const user = currentUser(res)
  const id = String(req.params.id)
  const input = object(req.body, "The change", [...KEYS, "active"])
  if (!Object.keys(input).length) fail("Send at least one change.")
  const fields = readFields(input)
  const active = input.active === undefined ? undefined : bool(input.active, "Active")
  res.json(
    await changeBooks(
      res,
      (db) => {
        // Outside this person's book, a customer is not found at all, whatever else was sent.
        visible(db, user, id)
        const edited = apply(editCustomer(db, user, id, fields))
        return active === undefined ? edited : apply(setCustomerActive(edited, user, id, active))
      },
      (saved) => customerView(res, saved, user, id),
    ),
  )
})

