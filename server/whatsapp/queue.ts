// Turns stage changes into queued WhatsApp notices. Runs inside the change's own transaction, so a
// stage change and its notices are saved together. It never talks to WhatsApp, and it never throws:
// a missing number, an unlinked company, or a fault here cannot stop or slow a stage change.
import { randomUUID } from "node:crypto"
import { customerName } from "../../src/domain.ts"
import type { Db, Order } from "../../src/types.ts"
import type { TenantData } from "../data/tenant.ts"
import { addNotice, loadContacts, loadLink, loadRules, noticedSince } from "../data/whatsapp.ts"
import { recipientsFor, rulesOrDefaults } from "./rules.ts"

const HOUR = 60 * 60 * 1000

/** Orders that are at a new stage, including new orders. Cancelled orders are left out. */
export function movedOrders(before: Db, after: Db): Order[] {
  const was = new Map(before.orders.map((order) => [order.id, order.stage]))
  return after.orders.filter((order) => !order.cancelledAt && was.get(order.id) !== order.stage)
}

/** The message. Fixed wording, no prices, no links. */
export function noticeText(db: Db, order: Order) {
  return `${db.settings.name}: Order ${order.id} for ${customerName(db, order.customerId)} is now at ${db.settings.stages[order.stage].label}.`
}

/** Resolves to how many notices were queued. */
export async function queueStageNotices(data: TenantData, before: Db, after: Db): Promise<number> {
  try {
    const moved = movedOrders(before, after)
    if (!moved.length) return 0
    // Nothing piles up for a company with no linked number. A brief drop still queues.
    const { status } = await loadLink(data)
    if (status !== "connected" && status !== "connecting") return 0
    const rules = rulesOrDefaults(await loadRules(data))
    const contacts = await loadContacts(data)
    const now = new Date()
    const hourAgo = new Date(now.getTime() - HOUR).toISOString()
    let queued = 0
    for (const order of moved) {
      for (const user of recipientsFor(after, contacts, rules, order, order.stage)) {
        // An order moved back and forth is not announced twice within the hour.
        if (await noticedSince(data, order.id, order.stage, user.id, hourAgo)) continue
        await addNotice(data, {
          id: `ntf-${randomUUID()}`, createdAt: now.toISOString(), kind: "stage", orderId: order.id, stage: order.stage, userId: user.id, body: noticeText(after, order),
          status: "queued", attempts: 0, nextAt: now.toISOString(), sentAt: "", error: "",
        })
        queued += 1
      }
    }
    return queued
  } catch (error) {
    console.error(`WhatsApp notices could not be queued for ${data.tenantId}: ${error instanceof Error ? error.message : String(error)}`)
    return 0
  }
}
