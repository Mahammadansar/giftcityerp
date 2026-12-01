import { findTenant } from "./tenants.ts"
import type { TenantData } from "./tenant.ts"
import type { CompanySettings, CompanyView } from "../../src/shared/settings.ts"

export async function loadSettings(data: TenantData): Promise<CompanySettings> {
  const row = await data.one("tenant_settings")
  if (!row) throw new Error(`Company ${data.tenantId} has no settings.`)
  return JSON.parse(row.data) as CompanySettings
}

export function saveSettings(data: TenantData, settings: CompanySettings) {
  return data.upsert("tenant_settings", { data: JSON.stringify(settings) }, [])
}

/** What the screens receive. */
export async function companyView(data: TenantData): Promise<CompanyView> {
  const { catalog: _catalog, ...settings } = await loadSettings(data)
  return { ...settings, isSample: !!(await findTenant(data.tenantId))?.isSample }
}

/** Whether any money has been recorded, after which the currency can no longer change. */
export async function hasMoneyRecords(data: TenantData) {
  for (const table of ["orders", "quotations", "payments", "expenses"] as const) {
    if (await data.one(table)) return true
  }
  return false
}
