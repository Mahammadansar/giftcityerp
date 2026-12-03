import { app } from "./app.ts"
import { addNewPermissions } from "./data/roles.ts"
import { tenantData } from "./data/tenant.ts"
import { listTenants } from "./data/tenants.ts"
import { startWhatsApp } from "./whatsapp/start.ts"

const port = Number(process.env.PORT) || 3001

const companies = await listTenants()
if (!companies.length) console.warn("No companies yet. Run: npm run db:seed")
for (const company of companies) await addNewPermissions(tenantData(company.id))

// One long-lived WhatsApp connection per linked company. Run one API process only: two would share sessions.
const whatsapp = await startWhatsApp()
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void (whatsapp?.stop() ?? Promise.resolve()).finally(() => process.exit(0))
  })
}

app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error
  console.log(`API listening on http://127.0.0.1:${port}`)
})
