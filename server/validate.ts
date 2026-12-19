// Input checks for the API. Every message is written to be shown to the person using the app.
import type { Charge } from "../src/types.ts"

/** An error the client should see, word for word. */
export class Problem extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function fail(message: string): never {
  throw new Problem(400, message)
}

export function object(value: unknown, what: string, allowed: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${what} must be a JSON object.`)
  const unknown = Object.keys(value).find((key) => !allowed.includes(key))
  if (unknown !== undefined) fail(`${what} cannot include "${unknown}". Allowed: ${allowed.join(", ")}.`)
  return value as Record<string, unknown>
}

export function text(value: unknown, label: string, max = 2000) {
  if (typeof value !== "string") fail(`${label} must be text.`)
  if (value.length > max) fail(`${label} is too long. The limit is ${max} characters.`)
  return value
}

export function required(value: unknown, label: string, max?: number, missing = `${label} is required.`) {
  const result = text(value ?? "", label, max).trim()
  if (!result) fail(missing)
  return result
}

export function date(value: unknown, label: string) {
  if (value === undefined || value === "") fail(`Choose a ${label.toLowerCase()}.`)
  const [y, m, d] = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").map(Number) : []
  const real = y !== undefined && new Date(Date.UTC(y, m! - 1, d!)).toISOString().startsWith(value as string)
  if (!real) fail(`${label} must be a real date written as YYYY-MM-DD.`)
  return value as string
}

/** An amount with at most two decimals, so it converts to whole hundredths. */
export function money(value: unknown, label: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) fail(`${label} must be a number from 0 to 1,000,000,000.`)
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) fail(`${label} can have at most two decimal places.`)
  return Math.round(value * 100) / 100
}

export function wholeNumber(value: unknown, label: string, max = 1_000_000) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) fail(`${label} must be a whole number from 1 to ${max.toLocaleString("en-US")}.`)
  return value
}

/** A stock quantity that may be nothing. */
export function count(value: unknown, label: string, max = 100_000_000) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) fail(`${label} must be a whole number from 0 to ${max.toLocaleString("en-US")}.`)
  return value
}

export function percent(value: unknown, label: string) {
  const result = money(value, label)
  if (result > 100) fail(`${label} cannot be more than 100.`)
  return result
}

export function oneOf<T extends string>(value: unknown, label: string, choices: readonly T[]) {
  if (typeof value !== "string" || !choices.includes(value as T)) fail(`${label} must be one of: ${choices.join(", ")}.`)
  return value as T
}

export function bool(value: unknown, label: string) {
  if (typeof value !== "boolean") fail(`${label} must be true or false.`)
  return value
}

/** The charges on an order or quotation: none is fine, and each has a description, a whole quantity and a rate. */
export function charges(value: unknown, max = 20): Charge[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max) fail(`The charges must be a list of up to ${max} entries.`)
  return value.map((entry, index) => {
    const label = `Charge ${index + 1}`
    const charge = object(entry, label, ["description", "qty", "rate"])
    return { description: required(charge.description, `${label} description`, 200, `Describe charge ${index + 1}.`), qty: wholeNumber(charge.qty, `${label} quantity`), rate: money(charge.rate, `${label} rate`) }
  })
}

export function list(value: unknown, label: string, max = 100) {
  if (!Array.isArray(value) || !value.length || value.length > max) fail(`${label} must be a list of 1 to ${max} entries.`)
  return value as unknown[]
}
