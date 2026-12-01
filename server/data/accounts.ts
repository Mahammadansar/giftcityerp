// Sign-in happens before the company is known, so these are the only user reads that cross companies.
// Each starts from something only the account holder has: their email with its password, or their session token.
import type { User } from "../../src/types.ts"
import { asUser } from "./books.ts"
import { driver } from "./sqlite.ts"
import { tenantData } from "./tenant.ts"
import { findTenant, type Tenant } from "./tenants.ts"

export interface Account {
  tenant: Tenant
  user: User
  active: boolean
}

async function accountFor(tenantId: string, userId: string): Promise<(Account & { hash: string }) | undefined> {
  const tenant = await findTenant(tenantId)
  const row = tenant && (await tenantData(tenantId).one("users", { id: userId }))
  return tenant && row ? { tenant, user: asUser(row), active: !!row.active, hash: row.password_hash } : undefined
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
