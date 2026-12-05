// Importing customers from Excel. A row matches an existing customer the way the Customers screen spots a
// duplicate: the same company name (capitals and spacing aside) or the same email. A match is updated, and
// a blank cell leaves that detail as it is. Anything else is added. Each row goes through addCustomer or
// editCustomer, so it meets the screen's checks, scope, and duplicate rule.
import { addCustomer, editCustomer, sameCompany, type CustomerEdit } from "../src/mutations.ts"
import { isOwnOnly } from "../src/shared/permissions.ts"
import type { Customer, Db, User } from "../src/types.ts"
import { readFields } from "./customer-fields.ts"
import { readIdentifier, readText, type CellResult } from "./excel.ts"
import type { FileRow, Importer, RowResult } from "./importer.ts"
import { Problem } from "./validate.ts"

const DETAILS = ["company", "contact", "phone", "email", "address", "sector"] as const
const LABELS: Record<(typeof DETAILS)[number], string> = { company: "company name", contact: "contact", phone: "phone", email: "email", address: "address", sector: "sector" }

const manages = (user: User) => user.grants["customers.edit"] === "all" || user.grants["customers.create"] === "all"

/** Customers that have this company name, or this email. */
function matches(db: Db, company: string, email: string) {
  const address = email.toLowerCase()
  return db.customers.filter((row) => (company && sameCompany(row.company, company)) || (address && row.email.trim().toLowerCase() === address))
}

const loose = (row: FileRow, key: string) => {
  const read = readText(row.cells[key] ?? null, key)
  return "value" in read ? read.value : ""
}

interface Parsed {
  fields: Record<(typeof DETAILS)[number], string>
  ownerEmail: string
  /** The phone came from a number cell, so a leading zero may be gone. */
  phoneWasNumber: boolean
}

function parse(row: FileRow): Parsed | string {
  const fields = {} as Parsed["fields"]
  for (const key of DETAILS) {
    const label = key[0]!.toUpperCase() + key.slice(1)
    const read: CellResult<string> = key === "phone" ? readIdentifier(row.cells.phone ?? null, label) : readText(row.cells[key] ?? null, label)
    if ("problem" in read) return read.problem
    fields[key] = read.value
  }
  const owner = readText(row.cells.ownerEmail ?? null, "Owner email")
  if ("problem" in owner) return owner.problem
  const phone = row.cells.phone ?? null
  return { fields, ownerEmail: owner.value, phoneWasNumber: typeof phone === "object" && phone !== null && "number" in phone }
}

/** The screen's own checks on lengths and the email, for the details this row fills in. */
function checked(fields: Parsed["fields"]): CustomerEdit | string {
  try {
    return readFields(Object.fromEntries(DETAILS.filter((key) => fields[key]).map((key) => [key, fields[key]])))
  } catch (error) {
    if (error instanceof Problem) return error.message
    throw error
  }
}

function importRow(db: Db, user: User, row: FileRow): { db: Db; result: RowResult } {
  const refuse = (problem: string, label = loose(row, "company")) => ({ db, result: { action: "error", label, problem } as RowResult })
  const parsed = parse(row)
  if (typeof parsed === "string") return refuse(parsed)
  const { fields, ownerEmail } = parsed
  const edit = checked(fields)
  if (typeof edit === "string") return refuse(edit)

  const found = matches(db, fields.company, fields.email)
  if (found.length > 1) {
    const [a, b] = found
    return refuse(`This row matches two customers, “${a!.company}” and “${b!.company}”, by name and by email. Fix the name or the email so it matches one.`)
  }
  const current: Customer | undefined = found[0]

  let salespersonId: string | undefined
  if (ownerEmail) {
    const owner = db.users.find((entry) => entry.kind === "staff" && entry.email.toLowerCase() === ownerEmail.toLowerCase())
    if (!owner) return refuse(`No member of staff has the email ${ownerEmail}.`)
    salespersonId = owner.id
    if (!manages(user) && owner.id !== (current?.salespersonId ?? user.id)) return refuse("Only someone who manages all customers can choose the owner.")
  }

  // Excel drops a leading zero from a phone typed as a number. Say so rather than change the number.
  if (parsed.phoneWasNumber && current) {
    const stored = current.phone.replace(/\D/g, "")
    if (stored === fields.phone) edit.phone = current.phone
    else if (stored.startsWith("0") && stored.replace(/^0+/, "") === fields.phone) {
      return refuse(`Phone ${fields.phone} looks like ${current.phone} with its leading zero dropped by Excel. Format the Phone column as Text, type it again, and import again.`)
    }
  }

  if (!current) {
    if (isOwnOnly(user, "customers.create") && salespersonId && salespersonId !== user.id) return refuse("Only someone who manages all customers can choose the owner.")
    const made = addCustomer(db, user, { ...fields, salespersonId: salespersonId ?? "" })
    if ("error" in made) return refuse(made.error)
    return { db: made.db, result: { action: "new", label: fields.company, changes: [] } }
  }

  const changed = editCustomer(db, user, current.id, { ...edit, ...(salespersonId ? { salespersonId } : {}) })
  const label = `${current.company}${current.active ? "" : " (switched off)"}`
  if ("error" in changed) return refuse(changed.error, label)
  if (changed.db === db) return { db, result: { action: "unchanged", label } }
  const after = changed.db.customers.find((entry) => entry.id === current.id)!
  const changes = [
    ...DETAILS.filter((key) => after[key] !== current[key]).map((key) => LABELS[key]),
    ...(after.salespersonId !== current.salespersonId ? ["owner"] : []),
  ]
  return { db: changed.db, result: { action: "update", label, changes } }
}

export const customerImporter: Importer = {
  list: "customers",
  sheet: "Customers",
  columns: (user) => [
    { key: "company", header: "Company", required: true, help: "The company's name. A row with the same name, or the same email, as an existing customer updates that customer." },
    { key: "contact", header: "Contact", required: true, help: "The person to talk to. Needed for a new customer." },
    { key: "phone", header: "Phone", required: true, help: "With the country code, such as +974 5551 2345. Needed for a new customer." },
    { key: "email", header: "Email", help: "Optional." },
    { key: "address", header: "Address", help: "Optional." },
    { key: "sector", header: "Sector", help: "Optional. A new customer without one is Corporate." },
    ...(manages(user) ? [{ key: "ownerEmail", header: "Owner email", help: "Optional. The email of the member of staff who owns the customer. Left blank, a new customer is yours and an existing one keeps its owner." }] : []),
  ],
  notRead: { headers: ["Owner", "Active", "Orders", "Owed"], note: "Owner, Active, Orders and Owed are not read. Change the owner with Owner email, and switch customers on or off on the screen." },
  identity: (db, row) => {
    const company = loose(row, "company")
    const email = loose(row, "email")
    const found = matches(db, company, email)
    if (found.length) return found.map((customer) => `customer:${customer.id}`)
    return [...(company ? [`company:${company.replace(/\s+/g, " ").toLowerCase()}`] : []), ...(email ? [`email:${email.toLowerCase()}`] : [])]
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
