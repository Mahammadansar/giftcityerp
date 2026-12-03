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

// ---- the session, sealed by server/whatsapp/auth-store.ts before it gets here ----

export async function readAuth(data: TenantData, keys: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (const key of keys) {
    const row = await data.one("whatsapp_auth", { key })
    if (row) found.set(key, row.value)
  }
  return found
}

/** Saves a batch together. A null value removes the entry. */
export function writeAuth(data: TenantData, entries: [key: string, value: string | null][]) {
  return data.transaction(async () => {
    for (const [key, value] of entries) {
      if (value === null) await data.remove("whatsapp_auth", { key })
      else await data.upsert("whatsapp_auth", { key, value }, ["key"])
    }
  })
}

export function clearAuth(data: TenantData) {
  return data.remove("whatsapp_auth")
}
