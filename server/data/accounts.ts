// Sign-in happens before the company is known, so these are the only user reads that cross companies.
// Each starts from something only the account holder has: their email with its password, or their session token.
import type { User } from "../../src/types.ts"
import { asUser, loadRoles } from "./roles.ts"
import { driver } from "./sqlite.ts"
import { tenantData, type TenantData } from "./tenant.ts"
import { findTenant, type Tenant } from "./tenants.ts"

export interface Account {
  tenant: Tenant
  user: User
}

async function accountFor(tenantId: string, userId: string): Promise<(Account & { hash: string }) | undefined> {
  const tenant = await findTenant(tenantId)
  if (!tenant) return undefined
  const data = tenantData(tenantId)
  const row = await data.one("users", { id: userId })
  const role = row && (await loadRoles(data)).find((entry) => entry.id === row.role)
  return row && role ? { tenant, user: asUser(row, role), hash: row.password_hash } : undefined
}

export async function findAccountByEmail(email: string) {
  const [row] = await driver.all("SELECT tenant_id, id FROM users WHERE email = ?", [email.trim().toLowerCase()])
  return row ? accountFor(row.tenant_id, row.id) : undefined
}

export async function startSession(tokenHash: string, tenantId: string, userId: string, expiresAt: number) {
  await driver.run("DELETE FROM sessions WHERE expires_at <= ?", [Date.now()])
  await tenantData(tenantId).insert("sessions", { token_hash: tokenHash, user_id: userId, expires_at: expiresAt })
}

export async function findSession(tokenHash: string): Promise<Account | undefined> {
  const [row] = await driver.all("SELECT tenant_id, user_id FROM sessions WHERE token_hash = ? AND expires_at > ?", [tokenHash, Date.now()])
  if (!row) return undefined
  const account = await accountFor(row.tenant_id, row.user_id)
  if (!account) return undefined
  const { hash: _hash, ...safe } = account
  return safe
}

export function endSession(tokenHash: string) {
  return driver.run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash])
}

/** Signs one user out everywhere, except from the session to keep. */
export async function endUserSessions(data: TenantData, userId: string, keep = "") {
  for (const session of await data.find("sessions", { user_id: userId })) {
    if (session.token_hash !== keep) await data.remove("sessions", { token_hash: session.token_hash })
  }
}

/** The stored hash of one user's password, for checking it before they change it. */
export async function passwordHash(data: TenantData, userId: string): Promise<string> {
  return (await data.one("users", { id: userId }))?.password_hash ?? ""
}

export function setPasswordHash(data: TenantData, userId: string, hash: string) {
  return data.update("users", { id: userId }, { password_hash: hash })
}

/** Emails are unique across all companies, so this answers yes or no and nothing more. */
export async function emailInUse(email: string) {
  return (await driver.all("SELECT 1 AS found FROM users WHERE email = ?", [email.trim().toLowerCase()])).length > 0
}
