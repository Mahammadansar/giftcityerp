// The signed-in person's own profile. Open to everyone signed in, with no permission needed, because it
// only ever reads and changes the person the session belongs to. No route here takes a user id.
import bcrypt from "bcrypt"
import express, { Router, type Response } from "express"
import { PERMISSION_KEYS, PERMISSIONS, permissionLabel } from "../src/shared/permissions.ts"
import type { ProfileView } from "../src/shared/api.ts"
import { currentData, currentTokenHash, currentUser } from "./auth.ts"
import { changeContact } from "./contact.ts"
import { BCRYPT_ROUNDS, newPassword } from "./credentials.ts"
import { endUserSessions, passwordHash, setPasswordHash } from "./data/accounts.ts"
import { record, type Change } from "./data/audit.ts"
import { loadUsers } from "./data/roles.ts"
import { loadSettings } from "./data/settings.ts"
import type { TenantData } from "./data/tenant.ts"
import { loadContacts, loadLink, loadRules } from "./data/whatsapp.ts"
import { bool, object, Problem, required, text } from "./validate.ts"
import { rulesOrDefaults, stagesFor } from "./whatsapp/rules.ts"

/** The person as they are stored now, not as the session first loaded them. */
async function self(data: TenantData, res: Response) {
  const id = currentUser(res).id
  const user = (await loadUsers(data)).find((entry) => entry.id === id)
  if (!user) throw new Problem(401, "Sign in to continue.")
  return user
}

async function profileView(data: TenantData, res: Response): Promise<ProfileView> {
  const user = await self(data, res)
  if (user.kind !== "staff") return { name: user.name, staff: null }
  const { stages } = await loadSettings(data)
  const contact = (await loadContacts(data)).get(user.id)
  const { status } = await loadLink(data)
  return {
    name: user.name,
    staff: {
      email: user.email,
      title: user.title,
      roleName: user.roleName,
      permissions: PERMISSION_KEYS.filter((key) => user.grants[key]).map((key) => ({
        group: PERMISSIONS[key].group, label: permissionLabel(key, stages), own: user.grants[key] === "own",
      })),
      whatsapp: {
        phone: contact?.phone ?? "",
        consent: contact?.consentAt ? { at: contact.consentAt, by: contact.consentBy } : null,
        withdrawn: Boolean(contact?.withdrawnAt),
        companyLinked: status === "connected",
        stages: stagesFor(user, rulesOrDefaults(await loadRules(data))).map((stage) => ({ stage, label: stages[stage].label })),
      },
    },
  }
}

export const profileRoutes = Router()
profileRoutes.use(express.json({ limit: "10kb" }))

profileRoutes.get("/", async (_req, res) => {
  res.json(await profileView(currentData(res), res))
})

// The display name and the WhatsApp agreement. The number, role, title, email, and anything else are refused.
profileRoutes.patch("/", async (req, res) => {
  const input = object(req.body, "The change", ["name", "whatsappConsent"])
  if (!Object.keys(input).length) throw new Problem(400, "Send at least one change.")
  const name = input.name === undefined ? undefined : required(input.name, "Name", 100)
  const consent = input.whatsappConsent === undefined ? undefined : bool(input.whatsappConsent, "WhatsApp agreement")
  const data = currentData(res)
  const view = await data.transaction(async () => {
    const user = await self(data, res)
    const changes: Change[] = []
    const log = (change: Change) => changes.push(change)
    if (name !== undefined && name !== user.name) {
      await data.update("users", { id: user.id }, { name })
      log({ action: "Changed user name", target: `${name} (${user.email})`, old: user.name, new: name })
    }
    if (consent !== undefined) await changeContact(data, user, log, user, user.kind, undefined, consent)
    // Logged under the name the person had when they made the change.
    for (const change of changes) await record(data, user, change)
    return profileView(data, res)
  })
  res.json(view)
})

profileRoutes.post("/password", async (req, res) => {
  const input = object(req.body, "The request", ["currentPassword", "newPassword"])
  const current = text(input.currentPassword ?? "", "Current password", 200)
  const password = newPassword(input.newPassword)
  const data = currentData(res)
  const user = await self(data, res)
  // 403, not 401: the person is still signed in, and a 401 would sign them out of the app.
  if (!current || !(await bcrypt.compare(current, await passwordHash(data, user.id)))) throw new Problem(403, "Your current password is not right.")
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
  await data.transaction(async () => {
    await setPasswordHash(data, user.id, hash)
    // Anyone else signed in with the old password is signed out. This session stays.
    await endUserSessions(data, user.id, currentTokenHash(res))
    // The password itself is never logged.
    await record(data, user, { action: "Changed own password", target: `${user.name} (${user.email})` })
  })
  res.json({ ok: true })
})
