// The attendance app's own routes: its sign-in, and the check in steps. A separate app from the office, with
// its own session. Every route acts only on the person signed in, so none takes a user id. The rules are in
// data/attendance.ts, and the passkey steps in passkeys.ts.
import express, { Router, type Response } from "express"
import { can } from "../src/shared/permissions.ts"
import { reading, secureOnly } from "./attendance.ts"
import { ATTENDANCE_SESSION, currentData, currentTokenHash, currentUser, requirePermission, sessionAuth, signIn, signOut } from "./auth.ts"
import { companyZone, mark, meView, passkeyOf, checkMaySetUp, refused, registerPhone, saveCounter } from "./data/attendance.ts"
import { loadSettings } from "./data/settings.ts"
import { tenantData, type TenantData } from "./data/tenant.ts"
import { authenticationOptions, issueTicket, registrationOptions, takeTicket, verifyAuthentication, verifyRegistration } from "./passkeys.ts"
import { allowTry } from "./rate-limit.ts"
import type { User } from "../src/types.ts"
import { object, oneOf, Problem, text } from "./validate.ts"

const NOT_ALLOWED = "You are not allowed to check in. Ask your administrator."

export const checkInRoutes = Router()
checkInRoutes.use(secureOnly, express.json({ limit: "20kb" }))

/** What the app shows: who is signed in, their company's name, and their own attendance. */
async function viewFor(data: TenantData, user: User) {
  return { ...(await meView(data, user)), userId: user.id, company: (await loadSettings(data)).name }
}
const view = (res: Response) => viewFor(currentData(res), currentUser(res))

checkInRoutes.post("/login", async (req, res) => {
  const account = await signIn(req, res, ATTENDANCE_SESSION, ({ user }) => (user.kind === "staff" && can(user, "attendance.mark") ? "" : NOT_ALLOWED))
  if (account) res.json(await viewFor(tenantData(account.tenant.id), account.user))
})

checkInRoutes.use(sessionAuth(ATTENDANCE_SESSION))

checkInRoutes.post("/logout", async (req, res) => {
  await signOut(req, res, ATTENDANCE_SESSION)
  res.json({ ok: true })
})

// Asked again on every request: a role can lose the permission while its holder is signed in.
const marks = requirePermission("attendance.mark", NOT_ALLOWED)

function limited(res: Response) {
  if (!allowTry(`${currentData(res).tenantId} ${currentUser(res).id}`)) throw new Problem(429, "Too many tries. Wait a few minutes and try again.")
}

async function ownPasskey(res: Response) {
  const passkey = await passkeyOf(currentData(res), currentUser(res).id)
  if (!passkey) throw new Problem(409, "Your phone is not set up. Ask your administrator to allow phone setup.")
  return passkey
}

const action = (value: unknown) => oneOf(value, "Action", ["in", "out"] as const)

checkInRoutes.get("/me", marks, async (_req, res) => {
  res.json(await view(res))
})

checkInRoutes.post("/phone/options", marks, async (_req, res) => {
  limited(res)
  await checkMaySetUp(currentData(res), currentUser(res).id)
  res.json(await registrationOptions(currentTokenHash(res), currentUser(res)))
})

checkInRoutes.post("/phone", marks, async (req, res) => {
  const { response } = object(req.body, "The request", ["response"])
  const data = currentData(res)
  await checkMaySetUp(data, currentUser(res).id)
  await registerPhone(data, currentUser(res), await verifyRegistration(currentTokenHash(res), response))
  res.status(201).json(await view(res))
})

checkInRoutes.post("/check/options", marks, async (req, res) => {
  const chosen = action(object(req.body, "The request", ["action"]).action)
  await companyZone(currentData(res))
  limited(res)
  res.json(await authenticationOptions(currentTokenHash(res), chosen, await ownPasskey(res)))
})

checkInRoutes.post("/check/verify", marks, async (req, res) => {
  const input = object(req.body, "The request", ["action", "response"])
  const chosen = action(input.action)
  const data = currentData(res)
  const user = currentUser(res)
  const passkey = await ownPasskey(res)
  const counter = await verifyAuthentication(currentTokenHash(res), chosen, input.response, passkey).catch(async (error: unknown) => {
    await refused(data, user, chosen, "Passkey check did not pass")
    throw error
  })
  await saveCounter(data, user.id, counter)
  res.json({ ticket: issueTicket(currentTokenHash(res), chosen) })
})

// "Yes, check in now". The time is the server's; anything else sent, such as a time, refuses the request.
checkInRoutes.post("/check", marks, async (req, res) => {
  const input = object(req.body, "The request", ["ticket", "latitude", "longitude", "accuracy"])
  const at = { latitude: reading(input.latitude, "Latitude", -90, 90), longitude: reading(input.longitude, "Longitude", -180, 180), accuracy: reading(input.accuracy, "Accuracy", 0, 10_000_000) }
  const chosen = takeTicket(currentTokenHash(res), text(input.ticket, "Ticket", 100))
  const data = currentData(res)
  const saved = await mark(data, currentUser(res), chosen, at)
  res.json({ message: `Checked ${chosen} at ${saved.time}, ${saved.office}.`, me: await view(res) })
})

// The browser could not give a location. Nothing is saved but the failed try.
checkInRoutes.post("/check/no-location", marks, async (req, res) => {
  const input = object(req.body, "The request", ["ticket", "reason"])
  const reason = oneOf(input.reason, "Reason", ["blocked", "unavailable"] as const)
  const chosen = takeTicket(currentTokenHash(res), text(input.ticket, "Ticket", 100))
  await refused(currentData(res), currentUser(res), chosen, reason === "blocked" ? "Location blocked" : "Location not available")
  res.json({ ok: true })
})
