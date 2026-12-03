// Phone numbers for WhatsApp. Kept out of logs, the activity log, and most screens.
import { fail } from "../validate.ts"

/** International form, such as +97455512345. Spaces, dashes, dots, and brackets are dropped. "" clears it. */
export function phoneNumber(value: unknown, label = "WhatsApp number") {
  if (typeof value !== "string") fail(`${label} must be text.`)
  const compact = value.replace(/[\s\-().]/g, "")
  if (!compact) return ""
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) fail(`${label} must start with + and the country code, such as +974 5551 2345.`)
  return compact
}

/** All but the last four digits hidden, for lists and the audit log. */
export function maskPhone(phone: string) {
  return phone ? `•••• ${phone.slice(-4)}` : ""
}
