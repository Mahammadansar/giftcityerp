// GET /api/dashboard. The answer is kept for a few seconds, so many people (or one person with the
// page open) do not make the server add up every record each time. It is kept per company and per
// set of permissions, and is thrown away the moment anything is written for that company.
import { Router } from "express"
import type { PermissionKey } from "../src/shared/permissions.ts"
import type { DashboardView } from "../src/shared/api.ts"
import type { User } from "../src/types.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { loadBooks } from "./data/books.ts"
import { dataVersion } from "./data/tenant.ts"
import { dashboardFor } from "./dashboard.ts"

export const DASHBOARD_KEPT_MS = 10_000

/** The permissions that decide what the answer holds. */
const DECIDING: PermissionKey[] = ["orders.view", "prices.view", "payments.view", "quotations.view", "stock.view"]

/**
 * Who may share an answer: the same company and the same grants. Someone limited to their own
 * records also has their own key, because which records are theirs depends on who they are.
 */
export function dashboardKey(tenantId: string, user: Pick<User, "id" | "grants">) {
  const grants = DECIDING.map((key) => user.grants[key] ?? "-")
  return JSON.stringify([tenantId, ...grants, grants.includes("own") ? user.id : ""])
}

const kept = new Map<string, { at: number; version: number; view: DashboardView }>()

export const clearDashboardCache = () => kept.clear()

export const dashboardRoutes = Router()

dashboardRoutes.get("/", requirePermission("dashboard.view", "Your role cannot open the dashboard."), async (_req, res) => {
  const data = currentData(res)
  const user = currentUser(res)
  const key = dashboardKey(data.tenantId, user)
  const now = Date.now()
  const hit = kept.get(key)
  // Read before the records are loaded, so a change made while this is worked out is not hidden by it.
  const version = dataVersion(data.tenantId)
  if (hit && hit.version === version && now - hit.at < DASHBOARD_KEPT_MS) {
    res.json(hit.view)
    return
  }
  const view = dashboardFor(await loadBooks(data), user, new Date(now))
  for (const [other, entry] of kept) if (now - entry.at >= DASHBOARD_KEPT_MS) kept.delete(other)
  kept.set(key, { at: now, version, view })
  res.json(view)
})

