import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from "express"
import { can, type PermissionKey } from "../src/shared/permissions.ts"
import type { User } from "../src/types.ts"
import { endSession as removeSession, findAccountByEmail, findSession, startSession, type Account } from "./data/accounts.ts"
import { companyView } from "./data/settings.ts"
import { signInSucceeded, signInWait } from "./rate-limit.ts"
import { tenantData, type TenantData } from "./data/tenant.ts"

const SESSION_MS = 7 * 24 * 60 * 60 * 1000
const secure = process.env.NODE_ENV === "production"

/**
 * One app's sign-in. The office and the attendance app each keep their own cookie, and a token from one
 * is stored under a digest the other never looks for, so signing in or out of one leaves the other alone.
 */
export interface SessionKind {
  cookie: string
  salt: string
  options: CookieOptions
}

const OFFICE: SessionKind = { cookie: "gc_session", salt: "", options: { httpOnly: true, sameSite: "lax", secure, path: "/" } }
/** The cookie is sent to the attendance app's own routes and nowhere else. */
export const ATTENDANCE_SESSION: SessionKind = { cookie: "gc_attendance", salt: "attendance:", options: { httpOnly: true, sameSite: "lax", secure, path: "/api/check-in" } }
// Compared against when the email is unknown, so both failures take as long.
const NO_USER_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), 10)

const digest = (token: string, kind: SessionKind) => createHash("sha256").update(kind.salt + token).digest("hex")

function sessionToken(req: Request, kind: SessionKind) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=")
    if (name === kind.cookie && value) return value
  }
  return null
}

async function endSession(req: Request, kind: SessionKind) {
  const token = sessionToken(req, kind)
  if (token) await removeSession(digest(token, kind))
}

/** Why this account may not use the app, or "". */
function barred(account: Account) {
  if (!account.user.active) return "This account is disabled. Ask your administrator."
  if (account.tenant.status !== "active") return "This company's account is suspended."
  return ""
}

/**
 * Puts the signed-in user and a handle on their company's records on res.locals, or answers 401.
 * The company comes from the session alone. Nothing in the request can choose it.
 */
export const sessionAuth = (kind: SessionKind): RequestHandler => async (req, res, next) => {
  const token = sessionToken(req, kind)
  const account = token ? await findSession(digest(token, kind)) : undefined
  if (!account) {
    res.status(401).json({ error: "Sign in to continue." })
    return
  }
  const refusal = barred(account)
  if (refusal) {
    res.status(401).json({ error: refusal })
    return
  }
  // A tab still showing an earlier account must not act as the one that replaced it.
  const viewer = req.get("x-viewer")
  if (viewer && viewer !== account.user.id) {
    res.status(401).json({ error: "Another account signed in on this browser." })
    return
  }
  res.locals.user = account.user
  res.locals.data = tenantData(account.tenant.id)
  res.locals.tokenHash = digest(token!, kind)
  next()
}

export const requireAuth = sessionAuth(OFFICE)

export function currentUser(res: Response) {
  return res.locals.user as User
}

/** The signed-in user's company. Routes reach records through this handle only. */
export function currentData(res: Response) {
  return res.locals.data as TenantData
}

export function currentTokenHash(res: Response) {
  return res.locals.tokenHash as string
}

/** Refuses the request unless the person holds the permission, or one of them when several are given. */
export function requirePermission(permission: PermissionKey | PermissionKey[], message = "Your role cannot do that."): RequestHandler {
  const any = Array.isArray(permission) ? permission : [permission]
  return (_req, res, next) => {
    if (!any.some((key) => can(currentUser(res), key))) {
      res.status(403).json({ error: message })
      return
    }
    next()
  }
}

/**
 * Checks the email and password and starts a session of this kind, or answers why not and returns
 * undefined. Both apps sign in through here, so one limit on tries covers them. `refuse` turns away
 * accounts an app is not for, and is only asked once the password matched.
 */
export async function signIn(req: Request, res: Response, kind: SessionKind, refuse?: (account: Account) => string) {
  const { email, password } = (req.body ?? {}) as { email?: unknown; password?: unknown }
  if (typeof email !== "string" || typeof password !== "string") {
    res.status(400).json({ error: "Enter an email and a password." })
    return
  }
  // Counted per account and device before the password is checked, so tries sent together are counted too.
  const source = `${email.trim().toLowerCase()} ${req.ip}`
  const wait = signInWait(source)
  if (wait) {
    res.status(429).json({ error: `Too many tries. Wait ${wait} seconds and try again.` })
    return
  }
  const account = await findAccountByEmail(email)
  const matches = await bcrypt.compare(password, account?.hash ?? NO_USER_HASH)
  if (!account || !matches) {
    res.status(401).json({ error: "That email or password is not on the staff list." })
    return
  }
  // Said only to someone who knows the password, so it tells a stranger nothing.
  const refusal = barred(account) || refuse?.(account)
  if (refusal) {
    res.status(401).json({ error: refusal })
    return
  }
  signInSucceeded(source)
  const token = randomBytes(32).toString("base64url")
  await endSession(req, kind)
  await startSession(digest(token, kind), account.tenant.id, account.user.id, Date.now() + SESSION_MS)
  res.cookie(kind.cookie, token, { ...kind.options, maxAge: SESSION_MS })
  return account
}

export async function signOut(req: Request, res: Response, kind: SessionKind) {
  await endSession(req, kind)
  res.clearCookie(kind.cookie, kind.options)
}

export const authRoutes = Router()

authRoutes.post("/login", async (req, res) => {
  const account = await signIn(req, res, OFFICE)
  if (account) res.json({ user: account.user, company: await companyView(tenantData(account.tenant.id)) })
})

authRoutes.post("/logout", requireAuth, async (req, res) => {
  await signOut(req, res, OFFICE)
  res.json({ ok: true })
})

authRoutes.get("/me", requireAuth, async (_req, res) => {
  res.json({ user: currentUser(res), company: await companyView(currentData(res)) })
})
