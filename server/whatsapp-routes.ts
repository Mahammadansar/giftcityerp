// The WhatsApp section of Access: link the company's number, set the limits and the stage rules, and see
// recent notices. Everything here needs whatsapp.manage. Changes go to the audit log.
import { Router, type Response } from "express"
import QRCode from "qrcode"
import { STAGES } from "../src/domain.ts"
import type { NotificationRule, NoticeRow, RuleTarget, WhatsAppView } from "../src/shared/api.ts"
import type { OrderStage } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { record, type Change } from "./data/audit.ts"
import { loadRoles, loadUsers } from "./data/roles.ts"
import { loadSettings } from "./data/settings.ts"
import type { TenantData } from "./data/tenant.ts"
import { failedSince, LIMIT_CAPS, loadContacts, loadLink, loadRules, recentNotices, recentTests, saveLink, saveRules } from "./data/whatsapp.ts"
import { bool, fail, object, oneOf, Problem, text } from "./validate.ts"
import { whatsappHub } from "./whatsapp/hub.ts"
import { maskPhone } from "./whatsapp/phone.ts"
import { reach, ruleLabel, rulesOrDefaults } from "./whatsapp/rules.ts"
import { whatsappSender } from "./whatsapp/sender.ts"
import { queueTest, testView } from "./whatsapp/test-message.ts"

const DAY = 24 * 60 * 60 * 1000
const KINDS: readonly RuleTarget[] = ["role", "user", "sales_owner"]

async function view(data: TenantData): Promise<WhatsAppView> {
  const hub = whatsappHub()
  const link = await loadLink(data)
  const users = await loadUsers(data)
  const roles = await loadRoles(data)
  const contacts = await loadContacts(data)
  const { stages } = await loadSettings(data)
  const roleNames = new Map(roles.map((role) => [role.id, role.name]))
  const qr = hub?.qr(data.tenantId) ?? ""
  const names = new Map(users.map((user) => [user.id, user.name]))
  const recent: NoticeRow[] = (await recentNotices(data)).map((notice) => ({
    id: notice.id, createdAt: notice.createdAt, kind: notice.kind, orderId: notice.orderId, stage: notice.stage as OrderStage | "",
    recipient: names.get(notice.userId) ?? "A removed user", number: maskPhone(contacts.get(notice.userId)?.phone ?? ""),
    status: notice.status, attempts: notice.attempts, sentAt: notice.sentAt, error: notice.error,
  }))
  return {
    available: Boolean(hub?.available),
    provider: hub?.provider.name ?? "",
    status: link.status,
    numberHint: link.numberHint,
    linkedAt: link.linkedAt,
    lastError: link.lastError,
    qr: qr ? await QRCode.toString(qr, { type: "svg", margin: 1 }) : "",
    limits: { hourly: link.hourlyLimit, daily: link.dailyLimit, maxHourly: LIMIT_CAPS.hourly, maxDaily: LIMIT_CAPS.daily },
    rules: rulesOrDefaults(await loadRules(data)).map((rule) => ({ ...rule, label: ruleLabel(users, roleNames, rule), ...reach(users, contacts, rule) })),
    targets: {
      roles: roles.filter((role) => role.kind === "staff").map(({ id, name }) => ({ id, name })),
      users: users.filter((user) => user.kind === "staff" && user.active).map(({ id, name }) => ({ id, name })),
    },
    stages: STAGES.map((id) => ({ id, label: stages[id].label })),
    recent,
    failed: await failedSince(data, new Date(Date.now() - 7 * DAY).toISOString()),
  }
}

function runningHub() {
  const hub = whatsappHub()
  if (!hub) throw new Problem(503, "WhatsApp is not running on this server.")
  return hub
}

/** Runs a change in one transaction and writes its audit entries, then answers with the section. */
async function change(res: Response, work: (data: TenantData, log: (entry: Change) => void) => Promise<void>) {
  const data = currentData(res)
  await data.transaction(async () => {
    const entries: Change[] = []
    await work(data, (entry) => entries.push(entry))
    for (const entry of entries) await record(data, currentUser(res), entry)
  })
  res.json(await view(data))
}

function limit(value: unknown, label: string, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) fail(`${label} must be a whole number from 1 to ${max}.`)
  return value
}

function readRules(body: unknown, staffRoles: Set<string>, staffUsers: Set<string>): NotificationRule[] {
  const { rules } = object(body, "The rules", ["rules"])
  if (!Array.isArray(rules) || !rules.length || rules.length > 100) fail("Send the rules as a list of 1 to 100. Turn rules off rather than removing them all.")
  const seen = new Set<string>()
  return rules.map((value, index) => {
    const rule = object(value, `Rule ${index + 1}`, ["stage", "kind", "targetId", "enabled"])
    const stage = oneOf(rule.stage, "Stage", STAGES)
    const kind = oneOf(rule.kind, "Who", KINDS)
    const targetId = kind === "sales_owner" ? "" : text(rule.targetId ?? "", "Who", 100)
    if (kind === "role" && !staffRoles.has(targetId)) fail(`Rule ${index + 1} names a role that is not a staff role.`)
    if (kind === "user" && !staffUsers.has(targetId)) fail(`Rule ${index + 1} names someone who is not an active staff member.`)
    const key = `${stage} ${kind} ${targetId}`
    if (seen.has(key)) fail(`Rule ${index + 1} repeats another rule.`)
    seen.add(key)
    return { stage, kind, targetId, enabled: bool(rule.enabled, "Enabled") }
  })
}

export const whatsappRoutes = Router()
whatsappRoutes.use(requirePermission("whatsapp.manage", "Your role cannot manage WhatsApp."))

whatsappRoutes.get("/", async (_req, res) => {
  res.json(await view(currentData(res)))
})

// Linking and unlinking talk to WhatsApp, so they are not inside a transaction. The hub logs them.
whatsappRoutes.post("/link", async (_req, res) => {
  const data = currentData(res)
  await runningHub().link(data, currentUser(res))
  res.json(await view(data))
})

whatsappRoutes.post("/unlink", async (_req, res) => {
  const data = currentData(res)
  await runningHub().unlink(data, currentUser(res))
  res.json(await view(data))
})

// One test message to one person, through the same queue and sender as a stage notice.
whatsappRoutes.post("/test/:userId", async (req, res) => {
  const data = currentData(res)
  const actor = currentUser(res)
  const hub = whatsappHub()
  const result = await data.transaction(async () => {
    const user = (await loadUsers(data)).find((entry) => entry.id === req.params.userId)
    if (!user) throw new Problem(404, "User not found.")
    const role = (await loadRoles(data)).find((entry) => entry.id === user.role)
    const contact = (await loadContacts(data)).get(user.id)
    const line = { running: Boolean(hub?.available), status: (await loadLink(data)).status }
    const tests = await recentTests(data)
    await queueTest(data, actor, user, role, contact, line, tests, (await loadSettings(data)).name)
    return testView(actor, user, role, contact, line, await recentTests(data), hub?.provider.name === "mock")
  })
  whatsappSender()?.wake(data.tenantId)
  res.status(202).json({ test: result })
})

whatsappRoutes.patch("/limits", async (req, res) => {
  const input = object(req.body, "The limits", ["hourly", "daily"])
  await change(res, async (data, log) => {
    const link = await loadLink(data)
    const hourly = input.hourly === undefined ? link.hourlyLimit : limit(input.hourly, "Messages an hour", LIMIT_CAPS.hourly)
    const daily = input.daily === undefined ? link.dailyLimit : limit(input.daily, "Messages a day", LIMIT_CAPS.daily)
    if (hourly > daily) fail("Messages an hour cannot be more than messages a day.")
    if (hourly === link.hourlyLimit && daily === link.dailyLimit) return
    await saveLink(data, { hourlyLimit: hourly, dailyLimit: daily })
    log({ action: "Changed WhatsApp limits", target: "WhatsApp", old: `${link.hourlyLimit} an hour, ${link.dailyLimit} a day`, new: `${hourly} an hour, ${daily} a day` })
  })
})

whatsappRoutes.put("/rules", async (req, res) => {
  await change(res, async (data, log) => {
    const users = await loadUsers(data)
    const roles = await loadRoles(data)
    const next = readRules(
      req.body,
      new Set(roles.filter((role) => role.kind === "staff").map((role) => role.id)),
      new Set(users.filter((user) => user.kind === "staff" && user.active).map((user) => user.id)),
    )
    const before = rulesOrDefaults(await loadRules(data))
    const { stages } = await loadSettings(data)
    const roleNames = new Map(roles.map((role) => [role.id, role.name]))
    const key = (rule: NotificationRule) => `${rule.stage} ${rule.kind} ${rule.targetId}`
    const describe = (rule: NotificationRule) => `${stages[rule.stage].label}: ${ruleLabel(users, roleNames, rule)}`
    const state = (rule: NotificationRule | undefined) => (rule ? (rule.enabled ? "On" : "Off") : "No rule")
    const old = new Map(before.map((rule) => [key(rule), rule]))
    const now = new Map(next.map((rule) => [key(rule), rule]))
    for (const rule of next) {
      const was = old.get(key(rule))
      if (!was || was.enabled !== rule.enabled) log({ action: "Changed WhatsApp rule", target: describe(rule), old: state(was), new: state(rule) })
    }
    for (const rule of before) if (!now.has(key(rule))) log({ action: "Changed WhatsApp rule", target: describe(rule), old: state(rule), new: "No rule" })
    await saveRules(data, next)
  })
})
