// A company's roles and their permissions.
import type { User } from "../../src/types.ts"
import { can, effectiveGrants, PERMISSION_KEYS, PERMISSIONS, ROLE_TEMPLATE, templateGrants, type Grants, type PermissionKey, type RoleKind, type Scope } from "../../src/shared/permissions.ts"
import type { Row } from "./driver.ts"
import type { TenantData } from "./tenant.ts"

export interface RoleRecord {
  id: string
  name: string
  kind: RoleKind
  grants: Grants
}

/** Without the power to change roles, a person cannot hand out, or take over, more access than their own. */
export function reaches(actor: User, role: RoleRecord) {
  if (can(actor, "roles.manage") || role.kind === "customer") return true
  return (Object.entries(role.grants) as [PermissionKey, Scope][]).every(([key, scope]) => actor.grants[key] && !(scope === "all" && actor.grants[key] === "own"))
}

export async function loadRoles(data: TenantData): Promise<RoleRecord[]> {
  const stored = await data.find("role_permissions")
  return (await data.find("roles")).map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    grants: effectiveGrants(row.kind, stored.filter((entry) => entry.role_id === row.id) as unknown as { permission: string; scope: Scope }[]),
  }))
}

/** Fields are named one by one so password_hash cannot leave with a user. */
export function asUser(row: Row, role: RoleRecord): User {
  return {
    id: row.id, name: row.name, email: row.email, role: row.role, title: row.title, ...(row.customer_id ? { customerId: row.customer_id } : {}),
    kind: role.kind, roleName: role.name, grants: role.grants, active: !!row.active,
  }
}

export async function loadUsers(data: TenantData): Promise<User[]> {
  const roles = new Map((await loadRoles(data)).map((role) => [role.id, role]))
  return (await data.find("users", {}, ["name"])).map((row) => asUser(row, roles.get(row.role)!))
}

export async function saveGrant(data: TenantData, roleId: string, permission: PermissionKey, scope: Scope | undefined) {
  if (scope) await data.upsert("role_permissions", { role_id: roleId, permission, scope }, ["role_id", "permission"])
  else await data.remove("role_permissions", { role_id: roleId, permission })
}

/** Gives a company the template roles with their permissions. */
export async function writeTemplateRoles(data: TenantData) {
  for (const key of PERMISSION_KEYS) await data.insert("permissions", { key })
  for (const role of ROLE_TEMPLATE) {
    await data.insert("roles", { ...role })
    for (const [permission, scope] of Object.entries(templateGrants(role.id))) await saveGrant(data, role.id, permission as PermissionKey, scope)
  }
}

/**
 * A later release may add permissions. Each company is offered them once, with the template's
 * defaults for the template roles it still has. Choices it has already made are left alone.
 */
export async function addNewPermissions(data: TenantData) {
  await data.transaction(async () => {
    const known = new Set((await data.find("permissions")).map((row) => row.key))
    const roles = await data.find("roles")
    for (const key of PERMISSION_KEYS.filter((entry) => !known.has(entry))) {
      await data.insert("permissions", { key })
      const info: { everyStaff?: boolean } = PERMISSIONS[key]
      for (const role of roles) {
        const own = info.everyStaff && role.kind === "staff" && !ROLE_TEMPLATE.some((entry) => entry.id === role.id)
        await saveGrant(data, role.id, key, own ? "all" : templateGrants(role.id)[key])
      }
    }
  })
}
