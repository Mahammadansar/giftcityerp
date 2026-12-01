// The list of companies. It is not any company's business data, so it is not reached through a tenant handle.
import type { Row } from "./driver.ts"
import { driver } from "./sqlite.ts"

export interface Tenant {
  id: string
  name: string
  slug: string
  plan: string
  status: "active" | "suspended"
  isSample: boolean
  createdAt: string
}

const asTenant = (row: Row): Tenant => ({ id: row.id, name: row.name, slug: row.slug, plan: row.plan, status: row.status, isSample: !!row.is_sample, createdAt: row.created_at })

export async function findTenant(id: string): Promise<Tenant | undefined> {
  const [row] = await driver.all("SELECT * FROM tenants WHERE id = ?", [id])
  return row ? asTenant(row) : undefined
}

export async function listTenants(): Promise<Tenant[]> {
  return (await driver.all("SELECT * FROM tenants ORDER BY created_at, id")).map(asTenant)
}

export function insertTenant(tenant: Tenant) {
  return driver.run("INSERT INTO tenants (id, name, slug, plan, status, is_sample, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    tenant.id, tenant.name, tenant.slug, tenant.plan, tenant.status, Number(tenant.isSample), tenant.createdAt,
  ])
}

export function updateTenant(id: string, changes: Pick<Tenant, "name" | "plan" | "status">) {
  return driver.run("UPDATE tenants SET name = ?, plan = ?, status = ? WHERE id = ?", [changes.name, changes.plan, changes.status, id])
}
