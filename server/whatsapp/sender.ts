// Sends queued notices, one company at a time and one message at a time, in ways that keep the number safe:
//
// - a random pause of 8 to 15 seconds between messages,
// - the company's hourly and daily limits, counted from what was sent, so a restart does not reset them,
// - only to active staff who still have a number and agreement and may still see the order, checked again
//   at the moment of sending, and only to numbers WhatsApp confirms exist,
// - up to four tries: again after 1 minute, then 5 minutes, then 30 minutes,
// - and nothing older than 12 hours, because a late stage notice is no use and a burst of them looks like spam.
import { scopeOrders } from "../../src/shared/permissions.ts"
import { loadBooks } from "../data/books.ts"
import { tenantData, type TenantData } from "../data/tenant.ts"
import { listTenants } from "../data/tenants.ts"
import { dueNotices, expireQueued, loadContacts, loadLink, pruneNotices, sentSince, updateNotice, type NoticeRecord } from "../data/whatsapp.ts"
import type { Hub } from "./hub.ts"
import { canReceive } from "./rules.ts"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** The wait before each try after the first. */
const RETRY_AFTER = [1 * MINUTE, 5 * MINUTE, 30 * MINUTE]
export const MAX_ATTEMPTS = RETRY_AFTER.length + 1
export const STALE_AFTER = 12 * HOUR
/** A test message is for someone waiting at the screen, so one that cannot go soon is dropped. */
export const TEST_STALE_AFTER = 10 * MINUTE
/** Finished notices are kept this long for the recent list, then deleted. */
const KEEP_FOR = 30 * 24 * HOUR

export interface SenderOptions {
  /** The pause between two messages, chosen at random between these. */
  gapMs?: [min: number, max: number]
  /** How often every company's queue is looked at, besides being woken by a stage change. */
  everyMs?: number
}

export class Sender {
  private readonly hub: Hub
  private readonly gapMs: [number, number]
  private readonly everyMs: number
  private readonly busy = new Set<string>()
  private readonly again = new Set<string>()
  /** Numbers WhatsApp has confirmed exist, by company. */
  private readonly confirmed = new Map<string, Set<string>>()
  /** When each company's old notices were last deleted. Once an hour is enough. */
  private readonly pruned = new Map<string, number>()
  private timer: NodeJS.Timeout | undefined

  constructor(hub: Hub, options: SenderOptions = {}) {
    this.hub = hub
    this.gapMs = options.gapMs ?? [8000, 15000]
    this.everyMs = options.everyMs ?? 15_000
  }

  start() {
    this.timer = setInterval(() => void this.sweepAll(), this.everyMs)
    this.timer.unref()
  }

  stop() {
    clearInterval(this.timer)
  }

  /** Looks at one company's queue soon, without holding up whoever called. */
  wake(tenantId: string) {
    setImmediate(() => void this.sweep(tenantId))
  }

  async sweepAll() {
    for (const tenant of await listTenants().catch(() => [])) await this.sweep(tenant.id)
  }

  /** Works through one company's queue until it is empty, the number is offline, or a limit is reached. */
  async sweep(tenantId: string) {
    if (this.busy.has(tenantId)) {
      this.again.add(tenantId)
      return
    }
    this.busy.add(tenantId)
    try {
      do {
        this.again.delete(tenantId)
        await this.work(tenantData(tenantId))
      } while (this.again.has(tenantId))
    } catch (error) {
      console.error(`WhatsApp sender (${tenantId}): ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.busy.delete(tenantId)
    }
  }

  private async work(data: TenantData) {
    const now = () => new Date()
    await expireQueued(data, "stage", new Date(Date.now() - STALE_AFTER).toISOString(), "Not sent within 12 hours, so it was dropped.")
    await expireQueued(data, "test", new Date(Date.now() - TEST_STALE_AFTER).toISOString(), "Not sent within 10 minutes, so it was dropped.")
    if (Date.now() - (this.pruned.get(data.tenantId) ?? 0) >= HOUR) {
      this.pruned.set(data.tenantId, Date.now())
      await pruneNotices(data, new Date(Date.now() - KEEP_FOR).toISOString())
    }
    for (;;) {
      const connection = this.hub.connection(data.tenantId)
      if (!connection) return
      const [notice] = await dueNotices(data, now().toISOString())
      if (!notice) return
      const link = await loadLink(data)
      if ((await sentSince(data, new Date(Date.now() - HOUR).toISOString())) >= link.hourlyLimit) return
      if ((await sentSince(data, new Date(Date.now() - 24 * HOUR).toISOString())) >= link.dailyLimit) return

      const phone = await this.recipient(data, notice)
      if (typeof phone !== "string") {
        await updateNotice(data, notice.id, { status: "failed", error: phone.reason })
        continue
      }
      try {
        const known = this.confirmed.get(data.tenantId) ?? new Set<string>()
        this.confirmed.set(data.tenantId, known)
        if (!known.has(phone)) {
          if (!(await connection.isRegistered(phone))) {
            await updateNotice(data, notice.id, { status: "failed", attempts: notice.attempts + 1, error: "This number is not on WhatsApp." })
            continue
          }
          known.add(phone)
        }
        await connection.send(phone, notice.body)
        await updateNotice(data, notice.id, { status: "sent", attempts: notice.attempts + 1, sentAt: now().toISOString(), error: "" })
      } catch (error) {
        const attempts = notice.attempts + 1
        const reason = error instanceof Error ? error.message : "The message could not be sent."
        if (attempts >= MAX_ATTEMPTS) await updateNotice(data, notice.id, { status: "failed", attempts, error: reason })
        else await updateNotice(data, notice.id, { attempts, nextAt: new Date(Date.now() + RETRY_AFTER[attempts - 1]!).toISOString(), error: reason })
      }
      await this.pause()
    }
  }

  /** The number to send to now, or why the notice can no longer go. */
  private async recipient(data: TenantData, notice: NoticeRecord): Promise<string | { reason: string }> {
    const books = await loadBooks(data)
    const user = books.users.find((entry) => entry.id === notice.userId)
    const contact = (await loadContacts(data)).get(notice.userId)
    if (!user || !canReceive(user, contact)) return { reason: "The person no longer has a number, agreement, or an active account." }
    // A test message names no order, so there is nothing more to check. Everything above applies to it.
    if (notice.kind === "test") return contact!.phone
    const order = scopeOrders(books, user).find((entry) => entry.id === notice.orderId)
    if (!order || order.cancelledAt) return { reason: "The person can no longer see this order, or it was cancelled." }
    return contact!.phone
  }

  private pause() {
    const [min, max] = this.gapMs
    const ms = min + Math.random() * (max - min)
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve()
  }
}

// ---- the one sender this process runs ----

let running: Sender | null = null

export const whatsappSender = () => running

export function setWhatsAppSender(sender: Sender | null) {
  running = sender
}
