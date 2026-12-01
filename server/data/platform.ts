// Platform administrators, their sessions, and creating companies.
// Nothing here reads a company's orders, money, or people.
import { randomUUID } from "node:crypto"
import { defaultSettings } from "../../src/shared/settings.ts"
import { emailInUse } from "./accounts.ts"
import { writeTemplateRoles } from "./roles.ts"
import { saveSettings } from "./settings.ts"
import { driver } from "./sqlite.ts"
import { tenantData } from "./tenant.ts"
import { insertTenant, listTenants, type Tenant } from "./tenants.ts"

export interface PlatformAdmin {
  id: string
  name: string
  email: string
}

export async function findAdminByEmail(email: string) {
  const [row] = await driver.all("SELECT * FROM platform_admins WHERE email = ?", [email.trim().toLowerCase()])
  return row ? { admin: { id: row.id, name: row.name, email: row.email } as PlatformAdmin, hash: row.password_hash as string } : undefined
}

/** Adds an administrator, or gives an existing one a new password and ends their sessions. */
export function saveAdmin(name: string, email: string, hash: string) {
  return driver.transaction(async () => {
    const existing = await findAdminByEmail(email)
    if (existing) {
      await driver.run("UPDATE platform_admins SET name = ?, password_hash = ? WHERE id = ?", [name, hash, existing.admin.id])
      await driver.run("DELETE FROM platform_sessions WHERE admin_id = ?", [existing.admin.id])
    } else {
      await driver.run("INSERT INTO platform_admins (id, name, email, password_hash) VALUES (?, ?, ?, ?)", [randomUUID(), name, email.trim().toLowerCase(), hash])
    }
  })
}

export async function startPlatformSession(tokenHash: string, adminId: string, expiresAt: number) {
  await driver.run("DELETE FROM platform_sessions WHERE expires_at <= ?", [Date.now()])
  await driver.run("INSERT INTO platform_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)", [tokenHash, adminId, expiresAt])
}

export async function findPlatformSession(tokenHash: string): Promise<PlatformAdmin | undefined> {
  const [row] = await driver.all(
    "SELECT a.id, a.name, a.email FROM platform_sessions s JOIN platform_admins a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ?",
    [tokenHash, Date.now()],
  )
  return row as PlatformAdmin | undefined
}

export function endPlatformSession(tokenHash: string) {
  return driver.run("DELETE FROM platform_sessions WHERE token_hash = ?", [tokenHash])
}

export interface NewCompany {
  name: string
  slug: string
  plan: string
  currency: string
  owner: { name: string; email: string; passwordHash: string }
}

/**
 * Creates a company with default settings, the template roles, and its first owner.
 * A public sign-up can call this later. Resolves to the reason when it cannot.
 */
export function createCompany(input: NewCompany): Promise<Tenant | string> {
  return driver.transaction(async () => {
    if ((await listTenants()).some((tenant) => tenant.slug === input.slug)) return "Another company already uses that short name."
    if (await emailInUse(input.owner.email)) return "That email already has an account."
    const tenant: Tenant = { id: randomUUID(), name: input.name, slug: input.slug, plan: input.plan, status: "active", isSample: false, createdAt: new Date().toISOString() }
    await insertTenant(tenant)
    const data = tenantData(tenant.id)
    await saveSettings(data, defaultSettings(input.name, input.currency))
    await writeTemplateRoles(data)
    await data.insert("users", {
      id: `u-${randomUUID()}`, name: input.owner.name, email: input.owner.email, password_hash: input.owner.passwordHash,
      role: "ceo", title: "Owner", customer_id: null, active: 1,
    })
    return tenant
  })
}
