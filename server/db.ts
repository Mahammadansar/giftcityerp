import fs from "node:fs"
import path from "node:path"
import Database from "better-sqlite3"
import { upgrade } from "./upgrade.ts"

const root = path.resolve(import.meta.dirname, "..")

/** GIFTCITY_DATA_DIR lets a test run use a throwaway folder. */
export const DATA_DIR = path.resolve(process.env.GIFTCITY_DATA_DIR || path.join(root, "data"))

fs.mkdirSync(DATA_DIR, { recursive: true })

export const sql = new Database(path.join(DATA_DIR, "giftcity.sqlite"))
sql.pragma("journal_mode = WAL")
sql.pragma("foreign_keys = ON")
sql.exec(fs.readFileSync(path.join(import.meta.dirname, "schema.sql"), "utf8"))
upgrade(sql)
