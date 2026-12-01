import { app } from "./app.ts"
import { listTenants } from "./data/tenants.ts"

const port = Number(process.env.PORT) || 3001

if (!(await listTenants()).length) console.warn("No companies yet. Run: npm run db:seed")

app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error
  console.log(`API listening on http://127.0.0.1:${port}`)
})
