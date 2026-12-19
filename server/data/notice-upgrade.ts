// One-time move to a notices table that can also hold a WhatsApp test message, which belongs to no order.
// SQLite cannot make a column optional in place, so the table is rebuilt, with a backup first. Every
// existing notice becomes a stage notice, unchanged. Running it again finds the new column and does nothing.
import fs from "node:fs"
import path from "node:path"
import type Database from "better-sqlite3"

const columnsOf = (database: Database.Database, table: string) => (database.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name)

export interface NoticeUpgrade {
  backup: string
}

/** Returns what was done, or null when there was nothing to do. */
export function upgradeNotices(database: Database.Database, schema: string, backupDir: string): NoticeUpgrade | null {
  const old = () => {
    const columns = columnsOf(database, "notifications")
    return columns.length > 0 && !columns.includes("kind")
  }
  if (!old()) return null

  fs.mkdirSync(backupDir, { recursive: true })
  const backup = path.join(backupDir, `giftcity-before-test-messages-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.sqlite`)
  database.prepare("VACUUM INTO ?").run(backup)

  const enforced = database.pragma("foreign_keys", { simple: true })
  database.pragma("foreign_keys = OFF")
  try {
    database
      .transaction(() => {
        // Another process may have finished while this one waited for the lock.
        if (!old()) return
        database.exec("DROP INDEX IF EXISTS ix_notifications_queue")
        database.exec("DROP INDEX IF EXISTS ix_notifications_seq")
        database.exec("ALTER TABLE notifications RENAME TO old_notifications")
        database.exec(schema)
        const wanted = new Set(columnsOf(database, "notifications"))
        const columns = columnsOf(database, "old_notifications").filter((column) => wanted.has(column))
        database.exec(`INSERT INTO notifications (${columns.join(",")}) SELECT ${columns.join(",")} FROM old_notifications`)
        const count = (name: string) => (database.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n
        if (count("notifications") !== count("old_notifications")) throw new Error("Not every notice was copied.")
        database.exec("DROP TABLE old_notifications")
        const broken = database.pragma("foreign_key_check") as unknown[]
        if (broken.length) throw new Error(`The upgrade would leave ${broken.length} broken links.`)
      })
      .immediate()
  } finally {
    database.pragma(`foreign_keys = ${enforced ? "ON" : "OFF"}`)
  }
  return { backup }
}
