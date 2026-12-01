import { app } from "./app.ts"
import { addNewPermissions } from "./data/roles.ts"
import { tenantData } from "./data/tenant.ts"
import { listTenants } from "./data/tenants.ts"

const port = Number(process.env.PORT) || 3001

const companies = await listTenants()
if (!companies.length) console.warn("No companies yet. Run: npm run db:seed")
for (const company of companies) await addNewPermissions(tenantData(company.id))

app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error
  console.log(`API listening on http://127.0.0.1:${port}`)
})
