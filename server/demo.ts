// A showcase that needs no disk. With DEMO_MODE=1 and a database with no companies, the server loads the two sample
// companies when it starts, and gives Gift City its own invoice details and logo. A host that forgets its files
// whenever the service sleeps (such as Render's free plan) then comes back with the same demo each time.
// It never touches a database that already has a company, so real data is never replaced.
import fs from "node:fs"
import path from "node:path"
import { tenantData } from "./data/tenant.ts"
import { loadSettings, saveSettings } from "./data/settings.ts"
import { seedAll } from "./data/samples.ts"
import { sampleAttendance } from "./data/attendance.ts"
import { FIRST_TENANT } from "./data/migrate.ts"
import { listTenants } from "./data/tenants.ts"
import { readSettings } from "./settings.ts"

const GIFT_CITY_SETTINGS = path.resolve(import.meta.dirname, "..", "deploy", "gift-city-settings.json")

/** Resolves true when it loaded the sample companies, and false when it did nothing. */
export async function startDemo(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (env.DEMO_MODE !== "1") return false
  if ((await listTenants()).length) return false
  await seedAll()
  const data = tenantData(FIRST_TENANT.id)
  await saveSettings(data, readSettings(JSON.parse(fs.readFileSync(GIFT_CITY_SETTINGS, "utf8")), await loadSettings(data)))
  // So the check in page works on the first try: a time zone, a sample office, and phone setup open for the sample staff.
  for (const company of await listTenants()) await sampleAttendance(tenantData(company.id))
  console.log("Demo mode: loaded the sample companies. Anyone with the address can sign in with a sample account, and the data goes back to the sample when the service restarts.")
  return true
}
