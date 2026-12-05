// A staff member's WhatsApp number and their agreement to stage notices. One set of rules for
// everyone who changes them, so the Users screen and the person's own profile cannot drift apart.
import type { RoleKind } from "../src/shared/permissions.ts"
import type { User } from "../src/types.ts"
import type { Change } from "./data/audit.ts"
import type { TenantData } from "./data/tenant.ts"
import { loadContacts, saveContact } from "./data/whatsapp.ts"
import { maskPhone } from "./whatsapp/phone.ts"
import { fail, Problem } from "./validate.ts"

/**
 * A staff member's WhatsApp number, and whether they agreed to stage notices. A new number needs the
 * agreement ticked again, because it was given for the old one. Numbers are logged masked.
 * Turning messages off yourself is a withdrawal: from then on nobody else can turn them back on for you.
 */
export async function changeContact(data: TenantData, actor: User, log: (change: Change) => void, user: User, kind: RoleKind, phone: string | undefined, consent: boolean | undefined) {
  if (kind !== "staff") fail("WhatsApp notices are for staff accounts only.")
  const was = (await loadContacts(data)).get(user.id)!
  const target = `${user.name} (${user.email})`
  const self = actor.id === user.id
  const next = { ...was }
  if (phone !== undefined && phone !== was.phone) {
    next.phone = phone
    next.consentAt = ""
    next.consentBy = ""
    log({ action: "Changed WhatsApp number", target, old: maskPhone(was.phone), new: maskPhone(phone) })
  }
  const agreed = consent ?? Boolean(next.consentAt)
  if (agreed && !next.phone) fail("Enter a WhatsApp number before recording the agreement.")
  if (agreed && !next.consentAt) {
    if (next.withdrawnAt && !self) throw new Problem(409, `${user.name} turned off WhatsApp messages. Only they can turn them back on, from their profile.`)
    next.consentAt = new Date().toISOString()
    next.consentBy = actor.name
  }
  if (agreed && self) next.withdrawnAt = ""
  if (!agreed) {
    if (was.consentAt && self) next.withdrawnAt = new Date().toISOString()
    next.consentAt = ""
    next.consentBy = ""
  }
  if (Boolean(was.consentAt) !== Boolean(next.consentAt)) {
    log({ action: next.consentAt ? "Recorded WhatsApp agreement" : "Removed WhatsApp agreement", target, old: was.consentAt ? "Agreed" : "Not agreed", new: next.consentAt ? "Agreed" : "Not agreed" })
  }
  await saveContact(data, user.id, next)
}
