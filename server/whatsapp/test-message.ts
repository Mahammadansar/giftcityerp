// A test message: one short fixed line sent to one person, so an admin can check that person's setup
// without moving an order. It is a notice of kind "test" in the same queue, so the sender's limits, pauses,
// retries and checks apply to it unchanged, and it counts toward the hourly and daily limits once sent.
import { randomUUID } from "node:crypto"
import type { WhatsAppTest } from "../../src/shared/api.ts"
import { can } from "../../src/shared/permissions.ts"
import type { User } from "../../src/types.ts"
import { record } from "../data/audit.ts"
import { reaches, type RoleRecord } from "../data/roles.ts"
import type { TenantData } from "../data/tenant.ts"
import { addNotice, type Contact, type NoticeRecord } from "../data/whatsapp.ts"
import { Problem } from "../validate.ts"
import { maskPhone } from "./phone.ts"
import { readiness, type CompanyLine } from "./rules.ts"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** One test to the same person this often, whether or not the last one got through. */
export const TEST_COOLDOWN = 5 * MINUTE
/** All tests together for one company, in an hour. */
export const TEST_COMPANY_PER_HOUR = 10

/** Fixed wording. It carries the company's name and nothing else: no order, price, link or customer. */
export const testText = (company: string) => `${company}: This is a test message from Order Desk. No action needed.`

const at = (ms: number) => new Date(ms).toISOString()
const minutes = (ms: number) => Math.max(1, Math.ceil(ms / MINUTE))

/**
 * Why this test cannot be sent now, with the status to answer with, or null when it can. The one place that
 * decides, for the screen and for the server.
 */
export function testBlocked(actor: User, user: User, role: RoleRecord | undefined, contact: Contact | undefined, line: CompanyLine, tests: NoticeRecord[], now = Date.now()): { status: number; reason: string } | null {
  if (!can(actor, "whatsapp.manage")) return { status: 403, reason: "Your role cannot send test messages." }
  if (!role || !reaches(actor, role)) return { status: 403, reason: "You can only manage people whose access is within your own." }
  const ready = readiness(user, contact, line)
  if (!ready.canReceive) return { status: 409, reason: ready.reason }
  const mine = tests.find((test) => test.userId === user.id && test.createdAt > at(now - TEST_COOLDOWN))
  if (mine) return { status: 429, reason: `A test message was already sent to ${user.name}. Try again in ${minutes(Date.parse(mine.createdAt) + TEST_COOLDOWN - now)} minutes.` }
  const lately = tests.filter((test) => test.createdAt > at(now - HOUR))
  if (lately.length >= TEST_COMPANY_PER_HOUR) return { status: 429, reason: `${TEST_COMPANY_PER_HOUR} test messages have been sent this hour. Try again in ${minutes(Date.parse(lately[lately.length - 1]!.createdAt) + HOUR - now)} minutes.` }
  return null
}

/** What the Users screen shows for one person: whether to offer the button, and the last result. */
export function testView(actor: User, user: User, role: RoleRecord | undefined, contact: Contact | undefined, line: CompanyLine, tests: NoticeRecord[], mock: boolean): WhatsAppTest | null {
  if (!can(actor, "whatsapp.manage") || user.kind !== "staff") return null
  const last = tests.find((test) => test.userId === user.id)
  const blocked = testBlocked(actor, user, role, contact, line, tests)
  return {
    allowed: !blocked,
    reason: blocked?.reason ?? "",
    mock,
    last: last ? { at: last.createdAt, status: last.status === "queued" ? "waiting" : last.status, error: last.error } : null,
  }
}

/** Queues the test and logs it, inside the caller's transaction. Resolves to the notice. */
export async function queueTest(data: TenantData, actor: User, user: User, role: RoleRecord | undefined, contact: Contact | undefined, line: CompanyLine, tests: NoticeRecord[], company: string) {
  const blocked = testBlocked(actor, user, role, contact, line, tests)
  if (blocked) throw new Problem(blocked.status, blocked.reason)
  const now = new Date().toISOString()
  const notice: NoticeRecord = { id: `ntf-${randomUUID()}`, createdAt: now, kind: "test", orderId: "", stage: "", userId: user.id, body: testText(company), status: "queued", attempts: 0, nextAt: now, sentAt: "", error: "" }
  await addNotice(data, notice)
  await record(data, actor, { action: "Sent WhatsApp test message", target: user.name, new: maskPhone(contact!.phone) })
  return notice
}
