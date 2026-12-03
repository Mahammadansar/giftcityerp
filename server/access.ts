// Users, roles, and permissions inside one company, with a log of every change.
import { randomUUID } from "node:crypto"
import bcrypt from "bcrypt"
import express, { Router, type Response } from "express"
import { can, PERMISSION_KEYS, PERMISSIONS, type PermissionKey, type RoleKind, type Scope } from "../src/shared/permissions.ts"
import type { AccessRoles, AccessUsers, ManagedUser } from "../src/shared/api.ts"
import type { User } from "../src/types.ts"
import { currentData, currentTokenHash, currentUser, requirePermission } from "./auth.ts"
import { emailInUse, endUserSessions } from "./data/accounts.ts"
import { auditEntries, record, type Change } from "./data/audit.ts"
import { loadRoles, loadUsers, saveGrant, type RoleRecord } from "./data/roles.ts"
import { loadSettings } from "./data/settings.ts"
import type { TenantData } from "./data/tenant.ts"
import { loadContacts, saveContact } from "./data/whatsapp.ts"
import { maskPhone, phoneNumber } from "./whatsapp/phone.ts"
import { BCRYPT_ROUNDS, email, newPassword } from "./credentials.ts"
import { whatsappRoutes } from "./whatsapp-routes.ts"
import { bool, fail, object, oneOf, Problem, required, text } from "./validate.ts"

const managesUsers = requirePermission("users.manage", "Your role cannot manage users.")
const managesRoles = requirePermission("roles.manage", "Your role cannot manage roles.")

const SCOPE_LABEL = { all: "All records", own: "Own records only" }
const scopeLabel = (scope: Scope | undefined) => (scope ? SCOPE_LABEL[scope] : "Off")
const STATUS = (active: boolean) => (active ? "Active" : "Disabled")

/** Runs a change in one transaction, writes its log entries, and refuses to lock the company out. */
function manage<T>(res: Response, work: (data: TenantData, actor: User, log: (change: Change) => void) => Promise<T>) {
  const data = currentData(res)
  const actor = currentUser(res)
  return data.transaction(async () => {
    const changes: Change[] = []
    const result = await work(data, actor, (change) => changes.push(change))
    const users = await loadUsers(data)
    for (const [key, what] of MANAGING) {
      if (!users.some((user) => user.active && can(user, key))) {
        throw new Problem(409, `At least one active person must be able to manage ${what}.`)
      }
    }
    for (const change of changes) await record(data, actor, change)
    return result
  })
}

/** Without the power to change roles, a person cannot hand out, or take over, more access than their own. */
function reaches(actor: User, role: RoleRecord) {
  if (can(actor, "roles.manage") || role.kind === "customer") return true
  return (Object.entries(role.grants) as [PermissionKey, Scope][]).every(([key, scope]) => actor.grants[key] && !(scope === "all" && actor.grants[key] === "own"))
}

function within(actor: User, role: RoleRecord) {
  if (!reaches(actor, role)) throw new Problem(403, "You can only manage people whose access is within your own.")
}

const MANAGING = [["users.manage", "users"], ["roles.manage", "roles"]] as const

async function findRole(data: TenantData, id: string) {
  const role = (await loadRoles(data)).find((entry) => entry.id === id)
  if (!role) throw new Problem(404, "Role not found.")
  return role
}

/** Another company's user looks exactly like a missing one. */
async function findUser(data: TenantData, id: string) {
  const user = (await loadUsers(data)).find((entry) => entry.id === id)
  if (!user) throw new Problem(404, "User not found.")
  return user
}

async function usersView(data: TenantData, actor: User): Promise<AccessUsers> {
  const users = await loadUsers(data)
  const roles = await loadRoles(data)
  const contacts = await loadContacts(data)
  const reachable = new Set(roles.filter((role) => reaches(actor, role)).map((role) => role.id))
  /** Disabling this person would leave nobody to manage users or roles. */
  const last = (user: User) => MANAGING.some(([key]) => can(user, key) && !users.some((other) => other.id !== user.id && other.active && can(other, key)))
  return {
    users: users.map((user): ManagedUser => {
      const { grants: _grants, kind: _kind, ...shown } = user
      const manageable = reachable.has(user.role)
      const contact = contacts.get(user.id)
      return {
        ...shown, manageable, canDisable: manageable && user.active && !last(user),
        phone: contact?.phone ?? "",
        whatsappConsent: contact?.consentAt ? { at: contact.consentAt, by: contact.consentBy } : null,
      }
    }),
    roles: roles.map(({ id, name, kind }) => ({ id, name, kind, assignable: reachable.has(id) })),
    customers: (await data.find("customers", {}, ["company"])).map((row) => ({ id: row.id, company: row.company })),
  }
}

async function rolesView(data: TenantData): Promise<AccessRoles> {
  const { stages } = await loadSettings(data)
  return {
    roles: await loadRoles(data),
    permissions: PERMISSION_KEYS.map((key) => {
      const info: (typeof PERMISSIONS)[PermissionKey] = PERMISSIONS[key]
      const stage = key.startsWith("orders.advance.") ? stages[key.slice("orders.advance.".length) as keyof typeof stages] : undefined
      return { key, group: info.group, label: stage ? `From “${stage.label}”` : info.label, own: "own" in info, customer: "customer" in info ? info.customer : undefined, customerOnly: "customerOnly" in info }
    }),
  }
}

export const accessRoutes = Router()
accessRoutes.use(express.json({ limit: "100kb" }))

// Linking WhatsApp, the stage rules, and recent notices. Needs whatsapp.manage.
accessRoutes.use("/whatsapp", whatsappRoutes)

// ---- users ----

accessRoutes.get("/users", managesUsers, async (_req, res) => {
  res.json(await usersView(currentData(res), currentUser(res)))
})

accessRoutes.post("/users", managesUsers, async (req, res) => {
  const input = object(req.body, "The user", ["name", "email", "role", "title", "password", "customerId"])
  const name = required(input.name, "Name", 100)
  const address = email(input.email)
  const password = newPassword(input.password)
  const roleId = required(input.role, "Role", 100, "Choose a role.")
  const title = text(input.title ?? "", "Job title", 100).trim()
  const customerId = text(input.customerId ?? "", "Customer", 100)
  // Hashing is slow, so it happens before the transaction.
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)

  const view = await manage(res, async (data, actor, log) => {
    const role = await findRole(data, roleId)
    within(actor, role)
    if (role.kind === "customer" && !(customerId && (await data.one("customers", { id: customerId })))) fail("Choose the customer this account belongs to.")
    if (role.kind === "staff" && customerId) fail("A staff account does not belong to a customer.")
    if (await emailInUse(address)) throw new Problem(409, "That email already has an account.")
    await data.insert("users", { id: `u-${randomUUID()}`, name, email: address, password_hash: hash, role: role.id, title: title || role.name, customer_id: customerId || null, active: 1 })
    log({ action: "Added user", target: `${name} (${address})`, new: role.name })
    return usersView(data, actor)
  })
  res.status(201).json(view)
})

accessRoutes.patch("/users/:id", managesUsers, async (req, res) => {
  const input = object(req.body, "The change", ["name", "role", "title", "active", "phone", "whatsappConsent"])
  if (!Object.keys(input).length) fail("Send at least one change.")
  const phone = input.phone === undefined ? undefined : phoneNumber(input.phone)
  const consent = input.whatsappConsent === undefined ? undefined : bool(input.whatsappConsent, "WhatsApp agreement")
  const name = input.name === undefined ? undefined : required(input.name, "Name", 100)
  const roleId = input.role === undefined ? undefined : required(input.role, "Role", 100, "Choose a role.")
  const title = input.title === undefined ? undefined : required(input.title, "Job title", 100)
  const active = input.active === undefined ? undefined : bool(input.active, "Active")

  const view = await manage(res, async (data, actor, log) => {
    const user = await findUser(data, String(req.params.id))
    const role = await findRole(data, user.role)
    within(actor, role)
    const target = `${user.name} (${user.email})`
    if (name !== undefined && name !== user.name) {
      await data.update("users", { id: user.id }, { name })
      log({ action: "Changed user name", target, old: user.name, new: name })
    }
    if (title !== undefined && title !== user.title) {
      await data.update("users", { id: user.id }, { title })
      log({ action: "Changed job title", target, old: user.title, new: title })
    }
    if (roleId !== undefined && roleId !== user.role) {
      const next = await findRole(data, roleId)
      within(actor, next)
      if (next.kind !== role.kind) fail("A staff account and a customer account cannot be turned into each other.")
      await data.update("users", { id: user.id }, { role: next.id })
      log({ action: "Changed user role", target, old: role.name, new: next.name })
    }
    if (active !== undefined && active !== user.active) {
      await data.update("users", { id: user.id }, { active: Number(active) })
      if (!active) await endUserSessions(data, user.id)
      log({ action: active ? "Enabled user" : "Disabled user", target, old: STATUS(user.active), new: STATUS(active) })
    }
    if (phone !== undefined || consent !== undefined) await changeContact(data, actor, log, user, role.kind, phone, consent)
    return usersView(data, actor)
  })
  res.json(view)
})

/**
 * A staff member's WhatsApp number, and whether they agreed to stage notices. A new number needs the
 * agreement ticked again, because it was given for the old one. Numbers are logged masked.
 */
async function changeContact(data: TenantData, actor: User, log: (change: Change) => void, user: User, kind: RoleKind, phone: string | undefined, consent: boolean | undefined) {
  if (kind !== "staff") fail("WhatsApp notices are for staff accounts only.")
  const was = (await loadContacts(data)).get(user.id)!
  const target = `${user.name} (${user.email})`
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
    next.consentAt = new Date().toISOString()
    next.consentBy = actor.name
  }
  if (!agreed) {
    next.consentAt = ""
    next.consentBy = ""
  }
  if (Boolean(was.consentAt) !== Boolean(next.consentAt)) {
    log({ action: next.consentAt ? "Recorded WhatsApp agreement" : "Removed WhatsApp agreement", target, old: was.consentAt ? "Agreed" : "Not agreed", new: next.consentAt ? "Agreed" : "Not agreed" })
  }
  await saveContact(data, user.id, next)
}

/** The company a customer login belongs to. Never left empty: it moves to another, or the login is disabled. */
async function moveLogin(data: TenantData, actor: User, log: (change: Change) => void, userId: string, customerId: string) {
  const user = await findUser(data, userId)
  const role = await findRole(data, user.role)
  within(actor, role)
  if (role.kind !== "customer") fail("Only a customer login can belong to a company.")
  const customer = await data.one("customers", { id: customerId })
  if (!customer) throw new Problem(404, "Customer not found.")
  if (!customer.active) fail(`${customer.company} is switched off. Switch it on before linking a login to it.`)
  if (user.customerId === customerId) fail(`${user.name} already belongs to ${customer.company}.`)
  const was = user.customerId ? await data.one("customers", { id: user.customerId }) : undefined
  await data.update("users", { id: user.id }, { customer_id: customerId })
  log({ action: was ? "Moved login to another customer" : "Linked login to customer", target: `${user.name} (${user.email})`, old: was?.company ?? "", new: customer.company })
}

// A customer login belongs to one company. This links it, or moves it to another.
accessRoutes.put("/users/:id/customer", managesUsers, async (req, res) => {
  const customerId = required(object(req.body, "The link", ["customerId"]).customerId, "Customer", 100, "Choose a customer.")
  res.json(await manage(res, async (data, actor, log) => {
    await moveLogin(data, actor, log, String(req.params.id), customerId)
    return usersView(data, actor)
  }))
})

// Taking a login off its company needs somewhere for it to go: another company, or no sign-in at all.
// A disabled login keeps its company on record, so enabling it again puts it back.
accessRoutes.post("/users/:id/unlink-customer", managesUsers, async (req, res) => {
  const input = object(req.body, "The request", ["customerId", "disable"])
  const disable = input.disable === undefined ? false : bool(input.disable, "Disable")
  const customerId = input.customerId === undefined ? "" : required(input.customerId, "Customer", 100)
  if (disable === Boolean(customerId)) fail("Move the login to another customer, or disable it. Send one of customerId or disable.")
  res.json(await manage(res, async (data, actor, log) => {
    if (customerId) await moveLogin(data, actor, log, String(req.params.id), customerId)
    else {
      const user = await findUser(data, String(req.params.id))
      const role = await findRole(data, user.role)
      within(actor, role)
      if (role.kind !== "customer" || !user.customerId) fail("Only a customer login belongs to a company.")
      if (user.active) {
        await data.update("users", { id: user.id }, { active: 0 })
        await endUserSessions(data, user.id)
      }
      const company = (await data.one("customers", { id: user.customerId }))?.company ?? ""
      log({ action: "Disabled login instead of unlinking", target: `${user.name} (${user.email})`, old: company, new: "Disabled" })
    }
    return usersView(data, actor)
  }))
})

accessRoutes.post("/users/:id/reset-password", managesUsers, async (req, res) => {
  const password = newPassword(object(req.body, "The request", ["password"]).password)
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
  await manage(res, async (data, actor, log) => {
    const user = await findUser(data, String(req.params.id))
    within(actor, await findRole(data, user.role))
    await data.update("users", { id: user.id }, { password_hash: hash })
    // Every other session for this account ends. Someone resetting their own stays signed in here.
    await endUserSessions(data, user.id, currentTokenHash(res))
    // The password itself is never logged.
    log({ action: "Reset password", target: `${user.name} (${user.email})` })
  })
  res.json({ ok: true })
})

// ---- roles ----

accessRoutes.get("/roles", managesRoles, async (_req, res) => {
  res.json(await rolesView(currentData(res)))
})

/** {"payments.void": "all", "orders.view": "own", "qc.sign": false}. A key left out is unchanged. */
function readGrants(value: unknown, kind: RoleKind) {
  const entries = Object.entries(object(value, "The permissions", PERMISSION_KEYS))
  return entries.map(([key, choice]) => {
    const permission = key as PermissionKey
    const info: (typeof PERMISSIONS)[PermissionKey] = PERMISSIONS[permission]
    if (choice === false) return { permission, scope: undefined }
    const scope = oneOf(choice, `Permission ${key}`, ["all", "own"] as const)
    if (kind === "customer") {
      if (!("customer" in info)) fail(`A customer role cannot be given "${info.label}".`)
      return { permission, scope: info.customer as Scope }
    }
    if ("customerOnly" in info) fail(`"${info.label}" is for customer roles only.`)
    if (scope === "own" && !("own" in info)) fail(`"${info.label}" cannot be limited to own records.`)
    return { permission, scope }
  })
}

function roleName(value: unknown, roles: RoleRecord[], except = "") {
  const name = required(value, "Role name", 60)
  if (roles.some((role) => role.id !== except && role.name.toLowerCase() === name.toLowerCase())) throw new Problem(409, "Another role already has that name.")
  return name
}

async function applyGrants(data: TenantData, role: RoleRecord, changes: ReturnType<typeof readGrants>, log: (change: Change) => void) {
  for (const { permission, scope } of changes) {
    const before = role.grants[permission]
    if (before === scope) continue
    await saveGrant(data, role.id, permission, scope)
    log({ action: "Changed permission", target: `${role.name}: ${permission}`, old: scopeLabel(before), new: scopeLabel(scope) })
  }
}

accessRoutes.post("/roles", managesRoles, async (req, res) => {
  const input = object(req.body, "The role", ["name", "kind", "permissions"])
  const kind = oneOf(input.kind ?? "staff", "Kind", ["staff", "customer"] as const)
  const grants = input.permissions === undefined ? [] : readGrants(input.permissions, kind)
  const view = await manage(res, async (data, _actor, log) => {
    const role: RoleRecord = { id: `role-${randomUUID()}`, name: roleName(input.name, await loadRoles(data)), kind, grants: {} }
    await data.insert("roles", { id: role.id, name: role.name, kind })
    log({ action: "Added role", target: role.name, new: kind === "staff" ? "Staff role" : "Customer role" })
    await applyGrants(data, role, grants, log)
    return rolesView(data)
  })
  res.status(201).json(view)
})

accessRoutes.patch("/roles/:id", managesRoles, async (req, res) => {
  const input = object(req.body, "The change", ["name", "permissions"])
  if (!Object.keys(input).length) fail("Send at least one change.")
  const view = await manage(res, async (data, _actor, log) => {
    const role = await findRole(data, String(req.params.id))
    if (input.name !== undefined) {
      const name = roleName(input.name, await loadRoles(data), role.id)
      if (name !== role.name) {
        await data.update("roles", { id: role.id }, { name })
        log({ action: "Renamed role", target: name, old: role.name, new: name })
        role.name = name
      }
    }
    if (input.permissions !== undefined) await applyGrants(data, role, readGrants(input.permissions, role.kind), log)
    return rolesView(data)
  })
  res.json(view)
})

// ---- activity ----

accessRoutes.get("/activity", requirePermission(["users.manage", "roles.manage"], "Your role cannot see the access log."), async (_req, res) => {
  res.json({ entries: await auditEntries(currentData(res)) })
})
