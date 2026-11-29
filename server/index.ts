import { app } from "./app.ts"
import { sql } from "./db.ts"

const port = Number(process.env.PORT) || 3001

if (!sql.prepare("SELECT 1 FROM users LIMIT 1").get()) {
  console.warn("No sample data yet. Run: npm run db:seed")
}

app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error
  console.log(`API listening on http://127.0.0.1:${port}`)
})
