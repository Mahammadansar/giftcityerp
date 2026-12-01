// Who changed users, roles, and permissions. Entries are only ever added.
import { randomUUID } from "node:crypto"
import type { AuditEntry } from "../../src/shared/api.ts"
import { nextSeq, type TenantData } from "./tenant.ts"

export interface Change {
  action: string
  target: string
  old?: string
  new?: string
}

export function record(data: TenantData, actor: { id: string; name: string }, change: Change) {
  return data.insert("audit_log", {
    id: randomUUID(), seq: nextSeq(), at: new Date().toISOString(), actor_id: actor.id, actor: actor.name,
    action: change.action, target: change.target, old_value: change.old ?? "", new_value: change.new ?? "",
  })
}

export async function auditEntries(data: TenantData, limit = 500): Promise<AuditEntry[]> {
  const rows = await data.find("audit_log", {}, ["seq desc"])
  return rows.slice(0, limit).map((row) => ({ id: row.id, at: row.at, actor: row.actor, action: row.action, target: row.target, oldValue: row.old_value, newValue: row.new_value }))
}
