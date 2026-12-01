// The level above companies: list, create, rename, suspend, and reactivate them. It has its own
// accounts and cookie, and no route here reaches a company's business records.
import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import express, { Router, type CookieOptions, type Request, type RequestHandler } from "express"
import { BCRYPT_ROUNDS, email, newPassword } from "./credentials.ts"
import { createCompany, endPlatformSession, findAdminByEmail, findPlatformSession, startPlatformSession } from "./data/platform.ts"
import { findTenant, listTenants, updateTenant } from "./data/tenants.ts"
import { currencyCode } from "./settings.ts"
import { fail, object, oneOf, Problem, required } from "./validate.ts"

const COOKIE = "od_platform"
const SESSION_MS = 12 * 60 * 60 * 1000
const cookieOptions: CookieOptions = { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/api/platform" }
const NO_ADMIN_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), BCRYPT_ROUNDS)
const digest = (token: string) => createHash("sha256").update(token).digest("hex")

function token(req: Request) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=")
    if (name === COOKIE && value) return value
  }
  return null
}

const requirePlatform: RequestHandler = async (req, res, next) => {
  const held = token(req)
  const admin = held ? await findPlatformSession(digest(held)) : undefined
  if (!admin) {
    res.status(401).json({ error: "Sign in as a platform administrator." })
    return
  }
  res.locals.admin = admin
  next()
}

export const platformRoutes = Router()
platformRoutes.use(express.json({ limit: "10kb" }))

platformRoutes.post("/login", async (req, res) => {
  const { email: address, password } = (req.body ?? {}) as { email?: unknown; password?: unknown }
  if (typeof address !== "string" || typeof password !== "string") fail("Enter an email and a password.")
  const found = await findAdminByEmail(address)
  const matches = await bcrypt.compare(password, found?.hash ?? NO_ADMIN_HASH)
  if (!found || !matches) throw new Problem(401, "That email or password is not a platform account.")
  const held = randomBytes(32).toString("base64url")
  await startPlatformSession(digest(held), found.admin.id, Date.now() + SESSION_MS)
  res.cookie(COOKIE, held, { ...cookieOptions, maxAge: SESSION_MS }).json({ admin: found.admin })
})

platformRoutes.use(requirePlatform)

platformRoutes.post("/logout", async (req, res) => {
  await endPlatformSession(digest(token(req)!))
  res.clearCookie(COOKIE, cookieOptions).json({ ok: true })
})

platformRoutes.get("/me", (_req, res) => {
  res.json({ admin: res.locals.admin })
})

platformRoutes.get("/tenants", async (_req, res) => {
  res.json({ tenants: await listTenants() })
})

platformRoutes.post("/tenants", async (req, res) => {
  const input = object(req.body, "The company", ["name", "slug", "plan", "currency", "owner"])
  const owner = object(input.owner, "The owner", ["name", "email", "password"])
  const name = required(input.name, "Company name", 100)
  const slug = required(input.slug, "Short name", 40)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) fail("The short name may use small letters, digits, and single hyphens.")
  const created = await createCompany({
    name,
    slug,
    plan: required(input.plan ?? "trial", "Plan", 40),
    currency: currencyCode(input.currency ?? "USD"),
    owner: {
      name: required(owner.name, "Owner name", 100),
      email: email(owner.email),
      passwordHash: await bcrypt.hash(newPassword(owner.password), BCRYPT_ROUNDS),
    },
  })
  if (typeof created === "string") throw new Problem(409, created)
  res.status(201).json({ tenant: created })
})

platformRoutes.patch("/tenants/:id", async (req, res) => {
  const input = object(req.body, "The change", ["name", "plan", "status"])
  if (!Object.keys(input).length) fail("Send at least one change.")
  const id = String(req.params.id)
  const current = await findTenant(id)
  if (!current) throw new Problem(404, "Company not found.")
  await updateTenant(id, {
    name: input.name === undefined ? current.name : required(input.name, "Company name", 100),
    plan: input.plan === undefined ? current.plan : required(input.plan, "Plan", 40),
    status: input.status === undefined ? current.status : oneOf(input.status, "Status", ["active", "suspended"] as const),
  })
  res.json({ tenant: await findTenant(id) })
})
