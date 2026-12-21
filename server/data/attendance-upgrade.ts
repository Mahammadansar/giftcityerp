// Attendance is all new tables, which the schema creates. Nothing is rewritten, but a copy of a database that
// already holds records is saved first. A new database, and one that has the tables, are left alone.
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"

const has = (database: Database.Database, table: string) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))

/** Returns where the copy went, or null when none was needed. */
export function backupBeforeAttendance(database: Database.Database, backupDir: string): { backup: string } | null {
  if (!has(database, "users") || has(database, "attendance_records")) return null
  fs.mkdirSync(backupDir, { recursive: true })
  const backup = path.join(backupDir, `giftcity-before-attendance-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.sqlite`)
  database.prepare("VACUUM INTO ?").run(backup)
  return { backup }
}
