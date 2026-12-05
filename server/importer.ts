// The import flow shared by Customers and Stock: a template to fill, a preview that saves nothing, a file of
// the rows with problems, and a confirm that saves every good row or none of them.
//
// Nothing is kept between preview and confirm. Confirm sends the same file with the counts the preview
// showed. It is checked again inside one transaction, and refused if the books have changed since, so
// what is saved is exactly what was shown. Every row goes through the same change rules as the screen.
// The rules each log one activity line per record; an import replaces those with one audit entry for the
// whole import, which holds only counts, never names or cell values.
import express, { Router, type RequestHandler } from "express"
import type { ImportPreview, ImportRowView } from "../src/shared/api.ts"
import type { Db, User } from "../src/types.ts"
import { currentData, currentUser } from "./auth.ts"
import { changeBooks } from "./change.ts"
import { record } from "./data/audit.ts"
import { loadBooks } from "./data/books.ts"
import { EXCEL_LIMITS, isNumberCell, readUpload, sendWorkbook, workbook, XLSX_TYPE, type Column, type NotesSheet, type ReadCell, type ReadRow } from "./excel.ts"
import { fail, Problem } from "./validate.ts"

export interface ImportColumn {
  key: string
  header: string
  /** The file must have this column. */
  required?: boolean
  /** One line for the template's notes sheet. */
  help: string
  /** Read from a file, but left out of this person's template. */
  notInTemplate?: boolean
}

/** One row of the file, with its cells by column key. */
export interface FileRow {
  line: number
  cells: Record<string, ReadCell>
}

export type RowResult =
  | { action: "new" | "update"; label: string; changes: string[] }
  | { action: "unchanged"; label: string }
  | { action: "error"; label: string; problem: string }

export interface Importer {
  /** Plain words for the list, such as "customers". */
  list: string
  sheet: string
  columns: (user: User) => ImportColumn[]
  /** Read and not used, so the preview can say why. Matched like the template's headers. */
  notRead?: { headers: string[]; note: string }
  /**
   * Applies the rows to the books in order and says what happened to each. A row with a problem changes
   * nothing. Rows are handed over already checked for naming the same record twice.
   */
  apply: (db: Db, user: User, rows: FileRow[]) => { db: Db; results: RowResult[] }
  /** The keys under which two rows name the same record, for refusing both. */
  identity: (db: Db, row: FileRow) => string[]
}

/** "Buying price (QAR)" from an export matches "Buying price" in the template. */
const headerKey = (header: string) => header.replace(/\s*\([A-Z]{3}\)\s*$/, "").trim().toLowerCase()

export const cellText = (value: ReadCell) =>
  value === null ? "" : typeof value === "string" ? value : isNumberCell(value) ? value.number : value instanceof Date ? value.toISOString().slice(0, 10) : value ? "TRUE" : "FALSE"

interface Mapped {
  rows: FileRow[]
  raw: ReadRow[]
  headers: string[]
  ignored: string[]
  note: string
}

async function mapFile(importer: Importer, user: User, body: unknown): Promise<Mapped> {
  const sheet = await readUpload(body)
  const columns = importer.columns(user)
  const keys = sheet.headers.map(headerKey)
  const seen = new Set<string>()
  for (const key of keys) {
    if (key && seen.has(key)) fail(`The column “${sheet.headers[keys.indexOf(key)]}” appears twice. Keep one.`)
    seen.add(key)
  }
  const missing = columns.filter((column) => column.required && !keys.includes(column.header.toLowerCase()))
  if (missing.length) fail(`The file needs the columns ${missing.map((column) => column.header).join(", ")} in its first row. Download the template to see them.`)
  const known = new Map(columns.map((column) => [column.header.toLowerCase(), column.key]))
  const notRead = new Set((importer.notRead?.headers ?? []).map((header) => header.toLowerCase()))
  const ignored = sheet.headers.filter((header, index) => header && !known.has(keys[index]!))
  const rows = sheet.rows.map((row) => {
    const cells: Record<string, ReadCell> = {}
    keys.forEach((key, index) => {
      const column = known.get(key)
      if (column) cells[column] = row.cells[index] ?? null
    })
    return { line: row.line, cells }
  })
  const skipped = sheet.headers.some((header, index) => header && notRead.has(keys[index]!))
  return { rows, raw: sheet.rows, headers: sheet.headers, ignored, note: skipped ? importer.notRead!.note : "" }
}

/** Every row is checked against the books as they are; rows that name the same record are refused together. */
function run(importer: Importer, db: Db, user: User, rows: FileRow[]) {
  const owners = new Map<string, number[]>()
  for (const row of rows) for (const key of importer.identity(db, row)) owners.set(key, [...(owners.get(key) ?? []), row.line])
  const twice = new Map<number, number[]>()
  for (const lines of owners.values()) if (lines.length > 1) for (const line of lines) twice.set(line, [...new Set([...(twice.get(line) ?? []), ...lines])].sort((a, b) => a - b))
  const single = rows.filter((row) => !twice.has(row.line))
  const applied = importer.apply(db, user, single)
  const byLine = new Map(single.map((row, index) => [row.line, applied.results[index]!]))
  const results = rows.map((row): RowResult => {
    const lines = twice.get(row.line)
    if (lines) return { action: "error", label: "", problem: `The file names the same record in rows ${lines.join(" and ")}. Keep one of them.` }
    return byLine.get(row.line)!
  })
  // One audit entry for the whole import replaces the rules' line per record.
  return { db: { ...applied.db, activities: db.activities }, results }
}

function preview(mapped: Mapped, results: RowResult[]): ImportPreview {
  const counts = { new: 0, update: 0, unchanged: 0, error: 0 }
  const rows: ImportRowView[] = []
  results.forEach((result, index) => {
    counts[result.action] += 1
    if (result.action === "unchanged") return
    rows.push({ line: mapped.rows[index]!.line, action: result.action, label: result.label, changes: "changes" in result ? result.changes : [], problem: "problem" in result ? result.problem : "" })
  })
  return { counts, rows, ignored: mapped.ignored, note: mapped.note }
}

const count = (value: unknown) => (typeof value === "string" && /^\d{1,5}$/.test(value) ? Number(value) : -1)

/**
 * The four routes under /import. guards run first; each route also needs a session, which the app
 * gives every route under /api.
 */
export function importRoutes(importer: Importer, ...guards: RequestHandler[]) {
  const routes = Router()
  const upload = express.raw({ type: [XLSX_TYPE, "application/octet-stream"], limit: EXCEL_LIMITS.bytes + 64 * 1024 })

  routes.get("/template.xlsx", ...guards, async (_req, res) => {
    const columns = importer.columns(currentUser(res)).filter((column) => !column.notInTemplate)
    const notes: NotesSheet = {
      name: "How to fill",
      lines: [
        `Fill one row per record on the first sheet, below the header row. Keep the header row as it is.`,
        `At most ${EXCEL_LIMITS.rows.toLocaleString("en-US")} rows, and at most 2 MB. Save as Excel Workbook (.xlsx), with values only: no formulas and no macros.`,
        `Format phone and code columns as Text before typing, so Excel keeps leading zeros and the + sign.`,
        ...columns.map((column) => `${column.header}${column.required ? " (required)" : ""}: ${column.help}`),
      ],
    }
    const sheet = { name: importer.sheet, columns: columns.map((column): Column<never> => ({ header: column.header, kind: "text", value: () => "" })), rows: [] }
    sendWorkbook(res, `${importer.list.replace(/\s+/g, "-")}-template.xlsx`, await workbook(sheet, notes))
  })

  routes.post("/preview", ...guards, upload, async (req, res) => {
    const user = currentUser(res)
    const mapped = await mapFile(importer, user, req.body)
    res.json(preview(mapped, run(importer, await loadBooks(currentData(res)), user, mapped.rows).results))
  })

  routes.post("/errors.xlsx", ...guards, upload, async (req, res) => {
    const user = currentUser(res)
    const mapped = await mapFile(importer, user, req.body)
    const { results } = run(importer, await loadBooks(currentData(res)), user, mapped.rows)
    const bad = mapped.raw.flatMap((row, index) => (results[index]!.action === "error" ? [{ row, problem: (results[index] as { problem: string }).problem }] : []))
    const columns: Column<(typeof bad)[number]>[] = [
      { header: "Row", kind: "number", value: (entry) => entry.row.line },
      { header: "Problem", kind: "text", value: (entry) => entry.problem, width: 60 },
      ...mapped.headers.map((header, index): Column<(typeof bad)[number]> => ({ header: header || `Column ${index + 1}`, kind: "text", value: (entry) => cellText(entry.row.cells[index] ?? null) })),
    ]
    sendWorkbook(res, `${importer.list.replace(/\s+/g, "-")}-problems.xlsx`, await workbook({ name: "Problems", columns, rows: bad }))
  })

  // ?new=&update=&error= are the counts the preview showed.
  routes.post("/confirm", ...guards, upload, async (req, res) => {
    const user = currentUser(res)
    const mapped = await mapFile(importer, user, req.body)
    const expected = { new: count(req.query.new), update: count(req.query.update), error: count(req.query.error) }
    let counts = { new: 0, update: 0, unchanged: 0, error: 0 }
    const saved = await changeBooks(
      res,
      (db) => {
        const result = run(importer, db, user, mapped.rows)
        counts = preview(mapped, result.results).counts
        if (counts.new !== expected.new || counts.update !== expected.update || counts.error !== expected.error) {
          throw new Problem(409, "The records changed since the preview. Check the file again before importing.")
        }
        if (!counts.new && !counts.update) fail("There is nothing to import: every row is unchanged or has a problem.")
        return result.db
      },
      async () => {
        await record(currentData(res), user, { action: `Imported ${importer.list}`, target: importer.sheet, new: `${counts.new} added, ${counts.update} updated` })
        return { added: counts.new, updated: counts.update, skipped: counts.unchanged + counts.error }
      },
    )
    res.json(saved)
  })

  return routes
}
