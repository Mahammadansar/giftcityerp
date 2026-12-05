// The checks on a customer's details, shared by the Customers screen and the Excel import, so both refuse
// the same things with the same words.
import type { CustomerEdit } from "../src/mutations.ts"
import { bool, fail, required, text } from "./validate.ts"

export const FIELDS = ["company", "contact", "phone", "email", "address", "sector"] as const
export const LIMITS = { company: 200, contact: 100, phone: 50, email: 200, address: 500, sector: 100 }

export function readFields(input: Record<string, unknown>): CustomerEdit {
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

export const CUSTOMER_KEYS = [...FIELDS, "salespersonId", "allowDuplicate"]
