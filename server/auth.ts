import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from "express"
import type { Role, User } from "../src/types.ts"
import { sql } from "./db.ts"

const COOKIE = "gc_session"
const SESSION_MS = 7 * 24 * 60 * 60 * 1000
const cookieOptions: CookieOptions = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" }
// Compared against when the email is unknown, so both failures take as long.
const NO_USER_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), 10)

// Columns are named one by one so password_hash cannot leave with a user.
const USER_COLUMNS = "u.id, u.name, u.email, u.role, u.title, u.customer_id AS customerId"

type UserRow = Omit<User, "customerId"> & { customerId: string | null }

function asUser({ customerId, ...row }: UserRow): User {
  return customerId ? { ...row, customerId } : row
}

const digest = (token: string) => createHash("sha256").update(token).digest("hex")

function sessionToken(req: Request) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=")
    if (name === COOKIE && value) return value
  }
  return null
}

function endSession(req: Request) {
  const token = sessionToken(req)
  if (token) sql.prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(token))
}

/** Puts the signed-in user on res.locals.user, or answers 401. */
export const requireAuth: RequestHandler = (req, res, next) => {
  const token = sessionToken(req)
  const row = token
    ? (sql.prepare(`SELECT ${USER_COLUMNS} FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`).get(digest(token), Date.now()) as UserRow | undefined)
    : undefined
  if (!row) {
    res.status(401).json({ error: "Sign in to continue." })
    return
  }
  // A tab still showing an earlier account must not act as the one that replaced it.
  const viewer = req.get("x-viewer")
  if (viewer && viewer !== row.id) {
    res.status(401).json({ error: "Another account signed in on this browser." })
    return
  }
  res.locals.user = asUser(row)
  next()
}

export function currentUser(res: Response) {
  return res.locals.user as User
}

export function requireRole(allowed: (role: Role) => boolean, message = "Your role cannot do that."): RequestHandler {
  return (_req, res, next) => {
    if (!allowed(currentUser(res).role)) {
      res.status(403).json({ error: message })
      return
    }
    next()
  }
}

export const authRoutes = Router()

authRoutes.post("/login", async (req, res) => {
  const { email, password } = (req.body ?? {}) as { email?: unknown; password?: unknown }
  if (typeof email !== "string" || typeof password !== "string") {
    res.status(400).json({ error: "Enter an email and a password." })
    return
  }
  const row = sql.prepare(`SELECT ${USER_COLUMNS}, u.password_hash AS hash FROM users u WHERE u.email = ?`).get(email.trim()) as (UserRow & { hash: string }) | undefined
  const matches = await bcrypt.compare(password, row?.hash ?? NO_USER_HASH)
  if (!row || !matches) {
    res.status(401).json({ error: "That email or password is not on the staff list." })
    return
  }
  const { hash: _hash, ...user } = row
  const token = randomBytes(32).toString("base64url")
  endSession(req)
  sql.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now())
  sql.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(digest(token), user.id, Date.now() + SESSION_MS)
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS }).json({ user: asUser(user) })
})

authRoutes.post("/logout", requireAuth, (req, res) => {
  endSession(req)
  res.clearCookie(COOKIE, cookieOptions).json({ ok: true })
})

authRoutes.get("/me", requireAuth, (_req, res) => {
  res.json({ user: currentUser(res) })
})
