// A safe copy of the database, made the way the app makes its own: VACUUM INTO. It imports none of the app's
// code, so it never runs an upgrade on the live database.
//   node backup-db.mjs <database> <copy>    makes a copy and checks it
//   node backup-db.mjs --check <copy>       checks a copy and says what it holds
import fs from "node:fs"
import Database from "better-sqlite3"

function check(file) {
  const database = new Database(file, { fileMustExist: true })
  try {
    const result = database.pragma("integrity_check", { simple: true })
    if (result !== "ok") throw new Error(`The database is damaged: ${result}`)
    const count = (table) => database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
    return `${count("tenants")} companies, ${count("users")} users, ${count("orders")} orders`
  } finally {
    database.close()
  }
}

const [first, second] = process.argv.slice(2)
if (!first || !second) {
  console.error("Usage: node backup-db.mjs <database> <copy>, or node backup-db.mjs --check <copy>")
  process.exit(1)
}

if (first === "--check") {
  console.log(check(second))
} else {
  if (fs.existsSync(second)) throw new Error(`${second} already exists.`)
  // Written under another name first, so a half-made copy is never taken for a backup.
  const partial = `${second}.partial`
  fs.rmSync(partial, { force: true })
  const source = new Database(first, { fileMustExist: true, timeout: 10_000 })
  try {
    source.prepare("VACUUM INTO ?").run(partial)
  } finally {
    source.close()
  }
  const holds = check(partial)
  fs.chmodSync(partial, 0o600)
  fs.renameSync(partial, second)
  console.log(`Saved ${second} (${holds})`)
}
