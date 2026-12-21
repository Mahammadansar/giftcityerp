import path from "node:path"
import { fileURLToPath } from "node:url"
import express from "express"
import { app } from "./app.ts"
import { startDemo } from "./demo.ts"
import { addNewPermissions } from "./data/roles.ts"
import { tenantData } from "./data/tenant.ts"
import { listTenants } from "./data/tenants.ts"
import { startWhatsApp } from "./whatsapp/start.ts"

const port = Number(process.env.PORT) || 3001
// Locally the API stays on this machine. A host sets HOST=0.0.0.0 so the world can reach it.
const host = process.env.HOST || "127.0.0.1"

// In production this one server also serves the built web app (npm run build). Locally Vite does that.
if (process.env.NODE_ENV === "production") {
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist")
  app.use(express.static(dist))
  // The attendance app is a page of its own, with its own bundle.
  app.get("/attendance{/*rest}", (_req, res) => res.sendFile(path.join(dist, "attendance.html")))
  // Any other address is a screen of the app, which the browser's router then opens.
  app.get("/{*screen}", (_req, res) => res.sendFile(path.join(dist, "index.html")))
}

await startDemo()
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

app.listen(port, host, (error) => {
  if (error) throw error
  console.log(`Listening on http://${host}:${port}`)
})
