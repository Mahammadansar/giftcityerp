import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll } from "vitest"

// Every test file gets its own empty database, so tests never touch data/.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giftcity-test-"))
process.env.GIFTCITY_DATA_DIR = dir

afterAll(async () => {
  // Windows cannot delete an open database file.
  const { sql } = await import("../server/data/sqlite.ts")
  sql.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
