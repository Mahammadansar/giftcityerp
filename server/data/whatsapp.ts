// Records for WhatsApp stage notices: staff numbers and agreement, the company's link, its session
// keys, the stage rules, and the outgoing queue. Every function takes a tenant handle.
import type { NotificationRule } from "../../src/shared/api.ts"
import type { LinkStatus } from "../whatsapp/provider.ts"
import { nextSeq, type TenantData } from "./tenant.ts"

// ---- staff numbers and agreement ----

export interface Contact {
  phone: string
  /** When the person's agreement to WhatsApp messages was recorded, or "". */
  consentAt: string
  /** Who recorded it: an admin, or the person themselves. */
  consentBy: string
  /** When the person turned messages off themselves, or "". While set, only they can turn them back on. */
  withdrawnAt: string
}

/** Every user's WhatsApp details, by user id. Read only for the users screen and the sender. */
export async function loadContacts(data: TenantData): Promise<Map<string, Contact>> {
  return new Map((await data.find("users")).map((row) => [row.id as string, { phone: row.phone, consentAt: row.whatsapp_consent_at, consentBy: row.whatsapp_consent_by, withdrawnAt: row.whatsapp_withdrawn_at ?? "" }]))
}

export function saveContact(data: TenantData, userId: string, contact: Contact) {
  return data.update("users", { id: userId }, { phone: contact.phone, whatsapp_consent_at: contact.consentAt, whatsapp_consent_by: contact.consentBy, whatsapp_withdrawn_at: contact.withdrawnAt || null })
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

// ---- the company's link ----

export interface LinkRecord {
  status: LinkStatus
  /** The linked number with all but its last digits hidden. */
  numberHint: string
  linkedAt: string
  lastError: string
  hourlyLimit: number
  dailyLimit: number
}

export const DEFAULT_LIMITS = { hourly: 30, daily: 150 } as const
export const LIMIT_CAPS = { hourly: 60, daily: 300 } as const

export async function loadLink(data: TenantData): Promise<LinkRecord> {
  const row = await data.one("whatsapp_links")
  return {
    status: row?.status ?? "not_linked",
    numberHint: row?.number_hint ?? "",
    linkedAt: row?.linked_at ?? "",
    lastError: row?.last_error ?? "",
    hourlyLimit: row?.hourly_limit ?? DEFAULT_LIMITS.hourly,
    dailyLimit: row?.daily_limit ?? DEFAULT_LIMITS.daily,
  }
}

/** Changes some of the link's fields and keeps the rest. */
export async function saveLink(data: TenantData, changes: Partial<LinkRecord>) {
  const next = { ...(await loadLink(data)), ...changes }
  await data.upsert("whatsapp_links", {
    status: next.status, number_hint: next.numberHint, linked_at: next.linkedAt, last_error: next.lastError, hourly_limit: next.hourlyLimit, daily_limit: next.dailyLimit,
  }, [])
  return next
}

// ---- stage rules ----

/** The company's rules, or null when it has never changed them, which means the defaults. */
export async function loadRules(data: TenantData): Promise<NotificationRule[] | null> {
  const rows = await data.find("notification_rules", {}, ["stage", "target_kind", "target_id"])
  if (!rows.length) return null
  return rows.map((row) => ({ stage: row.stage, kind: row.target_kind, targetId: row.target_id, enabled: Boolean(row.enabled) }))
}

/** Replaces all of the company's rules. */
export async function saveRules(data: TenantData, rules: NotificationRule[]) {
  await data.remove("notification_rules")
  for (const rule of rules) await data.insert("notification_rules", { stage: rule.stage, target_kind: rule.kind, target_id: rule.targetId, enabled: Number(rule.enabled) })
}

// ---- the queue ----

export interface NoticeRecord {
  id: string
  createdAt: string
  /** A stage notice is about an order. A test message is about none, so these two are "" for it. */
  kind: "stage" | "test"
  orderId: string
  stage: string
  userId: string
  body: string
  status: "queued" | "sent" | "failed"
  attempts: number
  nextAt: string
  sentAt: string
  error: string
}

const asNotice = (row: Record<string, any>): NoticeRecord => ({
  id: row.id, createdAt: row.created_at, kind: row.kind, orderId: row.order_id ?? "", stage: row.stage ?? "", userId: row.user_id, body: row.body,
  status: row.status, attempts: row.attempts, nextAt: row.next_at, sentAt: row.sent_at, error: row.error,
})

/** The newest notices first. */
export async function recentNotices(data: TenantData, limit = 50): Promise<NoticeRecord[]> {
  return (await data.find("notifications", {}, ["seq desc"])).slice(0, limit).map(asNotice)
}

/** Failed stage notices. A failed test message is shown in the recent list but is not counted here. */
/** The newest test messages, newest first, for the cooldown and for each person's last result. */
export async function recentTests(data: TenantData, limit = 200): Promise<NoticeRecord[]> {
  return (await data.find("notifications", { kind: "test" }, ["seq desc"])).slice(0, limit).map(asNotice)
}

export async function failedSince(data: TenantData, since: string) {
  return (await data.find("notifications", { status: "failed", kind: "stage" })).filter((row) => row.created_at >= since).length
}

export function addNotice(data: TenantData, notice: NoticeRecord) {
  return data.insert("notifications", {
    id: notice.id, seq: nextSeq(), created_at: notice.createdAt, kind: notice.kind, order_id: notice.orderId || null, stage: notice.stage || null, user_id: notice.userId, body: notice.body,
    status: notice.status, attempts: notice.attempts, next_at: notice.nextAt, sent_at: notice.sentAt, error: notice.error,
  })
}

/** Whether this person was already told about this order reaching this stage since the given time. */
export async function noticedSince(data: TenantData, orderId: string, stage: string, userId: string, since: string) {
  return (await data.find("notifications", { order_id: orderId, stage, user_id: userId })).some((row) => row.created_at >= since)
}

/** Queued notices whose time has come. A test message goes first, because someone is waiting for it; then oldest first. */
export async function dueNotices(data: TenantData, now: string): Promise<NoticeRecord[]> {
  const due = (await data.find("notifications", { status: "queued" }, ["seq"])).filter((row) => row.next_at <= now).map(asNotice)
  return [...due.filter((notice) => notice.kind === "test"), ...due.filter((notice) => notice.kind !== "test")]
}

export function updateNotice(data: TenantData, id: string, changes: Partial<Pick<NoticeRecord, "status" | "attempts" | "nextAt" | "sentAt" | "error">>) {
  const columns: Record<string, string | number> = {}
  if (changes.status !== undefined) columns.status = changes.status
  if (changes.attempts !== undefined) columns.attempts = changes.attempts
  if (changes.nextAt !== undefined) columns.next_at = changes.nextAt
  if (changes.sentAt !== undefined) columns.sent_at = changes.sentAt
  if (changes.error !== undefined) columns.error = changes.error
  return data.update("notifications", { id }, columns)
}

/** How many notices were sent since the given time, for the hourly and daily limits. */
export async function sentSince(data: TenantData, since: string) {
  return (await data.find("notifications", { status: "sent" })).filter((row) => row.sent_at >= since).length
}

/** Fails queued notices of one kind made before the given time. Resolves to how many. */
export async function expireQueued(data: TenantData, kind: NoticeRecord["kind"], before: string, error: string) {
  let count = 0
  for (const row of await data.find("notifications", { status: "queued", kind })) {
    if (row.created_at < before) count += await data.update("notifications", { id: row.id }, { status: "failed", error })
  }
  return count
}

/** Deletes finished notices made before the given time. */
export async function pruneNotices(data: TenantData, before: string) {
  for (const row of await data.find("notifications")) {
    if (row.status !== "queued" && row.created_at < before) await data.remove("notifications", { id: row.id })
  }
}
