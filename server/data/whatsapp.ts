// Records for WhatsApp stage notices: staff numbers and agreement, the company's link, its session
// keys, the stage rules, and the outgoing queue. Every function takes a tenant handle.
import type { TenantData } from "./tenant.ts"

// ---- staff numbers and agreement ----

export interface Contact {
  phone: string
  /** When an admin recorded that the person agreed to WhatsApp messages, or "". */
  consentAt: string
  /** The admin who recorded it. */
  consentBy: string
}

/** Every user's WhatsApp details, by user id. Read only for the users screen and the sender. */
export async function loadContacts(data: TenantData): Promise<Map<string, Contact>> {
  return new Map((await data.find("users")).map((row) => [row.id as string, { phone: row.phone, consentAt: row.whatsapp_consent_at, consentBy: row.whatsapp_consent_by }]))
}

export function saveContact(data: TenantData, userId: string, contact: Contact) {
  return data.update("users", { id: userId }, { phone: contact.phone, whatsapp_consent_at: contact.consentAt, whatsapp_consent_by: contact.consentBy })
}
