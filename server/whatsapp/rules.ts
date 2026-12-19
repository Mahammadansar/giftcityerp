// Which staff hear about which stage. The rules are data: role ids, user ids, or the order's salesperson.
// Whoever a rule names, a notice goes only to someone who can receive it and may see the order.
import { STAGES } from "../../src/domain.ts"
import type { NotificationRule } from "../../src/shared/api.ts"
import { can, scopeOrders } from "../../src/shared/permissions.ts"
import type { Db, Order, OrderStage, User } from "../../src/types.ts"
import type { Contact } from "../data/whatsapp.ts"
import type { LinkStatus } from "./provider.ts"

/** Where a company starts. Role ids are the template's, so renaming a role changes nothing. */
export const DEFAULT_RULES: NotificationRule[] = [
  { stage: "design", kind: "role", targetId: "designer", enabled: true },
  { stage: "production", kind: "role", targetId: "production_staff", enabled: true },
  { stage: "ready", kind: "role", targetId: "delivery", enabled: true },
  { stage: "out_for_delivery", kind: "role", targetId: "delivery", enabled: true },
  { stage: "delivered", kind: "sales_owner", targetId: "", enabled: true },
]

export const rulesOrDefaults = (rules: NotificationRule[] | null) => rules ?? DEFAULT_RULES

/** Everyone a rule names, before checking whether they can receive it. */
function named(users: User[], rule: NotificationRule, order?: Order): User[] {
  if (rule.kind === "role") return users.filter((user) => user.role === rule.targetId)
  if (rule.kind === "user") return users.filter((user) => user.id === rule.targetId)
  return order ? users.filter((user) => user.id === order.salespersonId) : users.filter((user) => can(user, "orders.salesperson"))
}

/** Active staff with a number who agreed to messages. */
export function canReceive(user: User, contact: Contact | undefined) {
  return user.active && user.kind === "staff" && Boolean(contact?.phone) && Boolean(contact?.consentAt)
}

/** What the company's side looks like for sending: whether this server runs WhatsApp, and the link's state. */
export interface CompanyLine {
  running: boolean
  status: LinkStatus
}

/**
 * Whether this person can be sent a message right now, and if not, why in plain words. The same test the
 * sender makes (canReceive), plus the company's side. The reasons are listed in the order a person would
 * fix them.
 */
export function readiness(user: User, contact: Contact | undefined, line: CompanyLine): { canReceive: boolean; reason: string } {
  const no = (reason: string) => ({ canReceive: false, reason })
  if (user.kind === "customer") return no("This is a customer login. Customers do not get WhatsApp messages.")
  if (!user.active) return no("The account is disabled.")
  if (!contact?.phone) return no("There is no WhatsApp number.")
  if (contact.withdrawnAt) return no("The person turned WhatsApp messages off.")
  if (!contact.consentAt) return no("The person has not agreed to receive WhatsApp messages.")
  if (!line.running) return no("WhatsApp is not running on this server.")
  if (line.status === "connecting") return no("The company's WhatsApp number is reconnecting. Try again in a minute.")
  if (line.status !== "connected") return no("The company's WhatsApp number is not linked yet.")
  // The person's own part must agree with what the sender checks, so the two cannot drift apart.
  if (!canReceive(user, contact)) return no("The person cannot receive WhatsApp messages.")
  return { canReceive: true, reason: "" }
}

/** The people to tell that this order is now at this stage. Each person once. */
export function recipientsFor(db: Db, contacts: Map<string, Contact>, rules: NotificationRule[], order: Order, stage: OrderStage): User[] {
  const people = new Map<string, User>()
  for (const rule of rules) {
    if (!rule.enabled || rule.stage !== stage) continue
    for (const user of named(db.users, rule, order)) {
      // The message names the order and its customer, so only people who may see the order get it.
      if (canReceive(user, contacts.get(user.id)) && scopeOrders(db, user).some((row) => row.id === order.id)) people.set(user.id, user)
    }
  }
  return [...people.values()]
}

/**
 * The stages this person is named for by an enabled rule, as the rules stand. A notice still reaches them
 * only when they can receive messages and may see the order.
 */
export function stagesFor(user: User, rules: NotificationRule[]): OrderStage[] {
  if (!can(user, "orders.view")) return []
  const stages = new Set(rules.filter((rule) => rule.enabled && named([user], rule).length).map((rule) => rule.stage))
  return STAGES.filter((stage) => stages.has(stage))
}

/** How many people a rule names, and how many of them can receive a notice now. */
export function reach(users: User[], contacts: Map<string, Contact>, rule: NotificationRule) {
  const people = named(users, rule).filter((user) => user.active && user.kind === "staff")
  return { people: people.length, reachable: people.filter((user) => canReceive(user, contacts.get(user.id)) && can(user, "orders.view")).length }
}

/** roleNames maps role ids to the company's own names for them. */
export function ruleLabel(users: User[], roleNames: Map<string, string>, rule: Pick<NotificationRule, "kind" | "targetId">) {
  if (rule.kind === "sales_owner") return "The order's salesperson"
  if (rule.kind === "user") return users.find((user) => user.id === rule.targetId)?.name ?? "A removed user"
  return roleNames.get(rule.targetId) ?? "A removed role"
}
