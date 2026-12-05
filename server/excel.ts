// The only place that reads or writes Excel files.
//
// Reading: an upload is checked before any library parses it. It must be an .xlsx zip of at most 2 MB,
// with no macros, embedded programs, links to other files, or formulas, and it may not unpack to more
// than 20 MB. Only the checked XML parts are zipped again and handed to the reader, so the reader sees
// exactly what was checked. Formulas are never calculated and macros are never run.
//
// Writing: text is always written as text, never as a formula, and text that a spreadsheet could take for
// a formula gets a leading apostrophe. Money and counts are numbers, dates are dates.
import type { Request, Response } from "express"
import { unzipSync, zipSync } from "fflate"
import { readSheet } from "read-excel-file/universal"
import writeXlsxFile from "write-excel-file/node"
import type { Cell, SheetData } from "write-excel-file/node"
import { todayISO } from "../src/domain.ts"
import { currentData, currentUser } from "./auth.ts"
import { record } from "./data/audit.ts"
import { fail } from "./validate.ts"

export const EXCEL_LIMITS = { bytes: 2 * 1024 * 1024, unpacked: 20 * 1024 * 1024, rows: 2000, columns: 30, parts: 1000 } as const

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

export const REFUSED = {
  notXlsx: "Only Excel .xlsx files can be imported. In Excel, choose Save As, then Excel Workbook (.xlsx).",
  tooLarge: "The file is larger than 2 MB. Split it into smaller files and import each one.",
  unpacked: "The file is too large once unpacked. Save it again in Excel as an Excel Workbook (.xlsx), or split it into smaller files.",
  macros: "The file contains macros or embedded programs, which are never accepted. Save it as an Excel Workbook (.xlsx) without macros.",
  links: "The file links to other files. Copy the cells and paste them back as values only, then save and try again.",
  formulas: "The file contains formulas. Copy the cells and paste them back as values only, then save and try again.",
  tooManyRows: `The file has more than ${EXCEL_LIMITS.rows.toLocaleString("en-US")} rows. Split it into smaller files and import each one.`,
  tooManyColumns: `The file has more than ${EXCEL_LIMITS.columns} columns. Use the template's columns only.`,
  empty: "The file has no rows to import below the header row.",
  unreadable: "This file could not be read as an Excel workbook. Open it in Excel, save it as an Excel Workbook (.xlsx), and try again.",
} as const

// ---- text that a spreadsheet could take for a formula ----

const RISKY = /^[=+\-@\t\r\n]/
/** A phone number such as +974 5551 2345 cannot form a formula, so it is written as it is. */
const PHONE = /^\+[\d\s\-().]*\d[\d\s\-().]*$/

/** Text as written to a cell: a leading apostrophe stops it being read as a formula. */
export function safeText(value: string) {
  return RISKY.test(value) && !PHONE.test(value) ? `'${value}` : value
}

/** Undoes safeText on import, so an exported file comes back unchanged. */
export function fromSafeText(value: string) {
  return value.startsWith("'") && RISKY.test(value.slice(1)) ? value.slice(1) : value
}

// ---- writing ----

export type ColumnKind = "text" | "money" | "number" | "date"

export interface Column<T> {
  header: string
  kind: ColumnKind
  /** Text, a number, or an ISO date (YYYY-MM-DD). Null or "" leaves the cell empty. */
  value: (row: T) => string | number | null | undefined
  width?: number
}

const FORMAT: Record<Exclude<ColumnKind, "text">, string> = { money: "#,##0.00", number: "0", date: "dd mmm yyyy" }

/** A date-only value at midnight UTC, so no time zone can move it to another day. */
function isoDate(value: string) {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!))
}

function cell(kind: ColumnKind, value: string | number | null | undefined): Cell {
  if (value === null || value === undefined || value === "") return null
  if (kind === "text") return { type: String, value: safeText(String(value)), format: "@" }
  if (kind === "date") return { type: Date, value: isoDate(String(value)), format: FORMAT.date }
  return { type: Number, value: Number(value), format: FORMAT[kind] }
}

export interface SheetSpec<T> {
  name: string
  columns: Column<T>[]
  rows: T[]
}

/** Notes shown on a second sheet. Only ever text. */
export interface NotesSheet {
  name: string
  lines: string[]
}

export function sheetData<T>({ columns, rows }: Pick<SheetSpec<T>, "columns" | "rows">): SheetData {
  const header: Cell[] = columns.map((column) => ({ type: String, value: safeText(column.header), fontWeight: "bold" }))
  return [header, ...rows.map((row) => columns.map((column) => cell(column.kind, column.value(row))))]
}

export async function workbook<T>(sheet: SheetSpec<T>, notes?: NotesSheet): Promise<Buffer> {
  const first = { sheet: sheet.name, data: sheetData(sheet), columns: sheet.columns.map((column) => ({ width: column.width ?? 18 })), stickyRowsCount: 1 }
  const sheets = notes ? [first, { sheet: notes.name, data: notes.lines.map((line): Cell[] => [{ type: String, value: safeText(line) }]), columns: [{ width: 100 }] }] : [first]
  return writeXlsxFile(sheets).toBuffer()
}

/** Sends a workbook as a download. The name is made of fixed words and a date, never of cell values. */
export function sendWorkbook(res: Response, name: string, file: Buffer) {
  res.setHeader("Content-Type", XLSX_TYPE)
  res.setHeader("Content-Disposition", `attachment; filename="${name.replace(/[^\w.-]/g, "-")}"`)
  res.send(file)
}

/**
 * Writes an export, logs it, and sends it. The log says which list, how many rows, and who: never a
 * filter, a file name, or any cell value, because those can hold customer names.
 */
export async function sendExport<T>(res: Response, list: string, sheet: SheetSpec<T>, timeZone: string) {
  const file = await workbook(sheet)
  await record(currentData(res), currentUser(res), { action: `Exported ${list}`, target: sheet.name, new: `${sheet.rows.length} rows` })
  sendWorkbook(res, `${list}-${todayISO(new Date(), timeZone)}.xlsx`, file)
}

/** One value from the query string. Repeated or missing values read as missing. */
export const queryValue = (req: Request) => (key: string) => {
  const value = (req.query as Record<string, unknown>)[key]
  return typeof value === "string" ? value : undefined
}

export const yesNo = (value: boolean) => (value ? "Yes" : "No")

// ---- reading ----

/** A number cell as Excel stored it, such as "97455512345" or "1.5E+20", before any conversion. */
export interface NumberCell {
  number: string
}

export type ReadCell = string | NumberCell | boolean | Date | null

export interface ReadRow {
  /** The row's number in Excel, for messages. */
  line: number
  cells: ReadCell[]
}

export interface ReadSheet {
  headers: string[]
  rows: ReadRow[]
}

const isXml = (name: string) => name.endsWith(".xml") || name.endsWith(".rels")
const MACRO_PART = /(^|\/)vbaProject\.bin$|^xl\/(activeX|embeddings)\//i
const LINK_PART = /^xl\/externalLinks\//i
const FORMULA = /<f[\s>/]/

/** Unpacks the XML parts of an upload after checking every part's name and the unpacked size. */
function unpack(upload: Uint8Array): Record<string, Uint8Array> {
  let parts = 0
  let unpacked = 0
  let refusal = ""
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(upload, {
      filter(file) {
        parts += 1
        if (parts > EXCEL_LIMITS.parts) refusal ||= REFUSED.unpacked
        if (MACRO_PART.test(file.name)) refusal ||= REFUSED.macros
        if (LINK_PART.test(file.name)) refusal ||= REFUSED.links
        if (!isXml(file.name)) return false
        // The unpacker never writes more than this declared size, so the sum bounds the memory used.
        unpacked += file.originalSize
        if (unpacked > EXCEL_LIMITS.unpacked) refusal ||= REFUSED.unpacked
        return !refusal
      },
    })
  } catch {
    fail(refusal || REFUSED.unreadable)
  }
  if (refusal) fail(refusal)
  return files
}

/**
 * Reads the first sheet of an uploaded .xlsx file: the header row and the rows below it, with empty rows
 * left out. Refuses, in plain words, anything that is not a plain workbook of values within the limits.
 */
export async function readUpload(body: unknown): Promise<ReadSheet> {
  if (!Buffer.isBuffer(body) || !body.length) fail(REFUSED.notXlsx)
  if (body.length > EXCEL_LIMITS.bytes) fail(REFUSED.tooLarge)
  // Every .xlsx file is a zip, and every zip starts with these bytes. An old .xls file does not.
  if (body[0] !== 0x50 || body[1] !== 0x4b || body[2] !== 0x03 || body[3] !== 0x04) fail(REFUSED.notXlsx)

  const files = unpack(new Uint8Array(body.buffer, body.byteOffset, body.length))
  const types = new TextDecoder().decode(files["[Content_Types].xml"] ?? new Uint8Array())
  if (/macroEnabled/i.test(types)) fail(REFUSED.macros)
  if (!types.includes("spreadsheetml.sheet.main+xml")) fail(REFUSED.notXlsx)
  for (const [name, content] of Object.entries(files)) {
    if (name.startsWith("xl/worksheets/") && FORMULA.test(new TextDecoder().decode(content))) fail(REFUSED.formulas)
  }

  let data: ReadCell[][]
  try {
    // Only the checked parts go to the reader.
    data = (await readSheet<NumberCell>(zipSync(files, { level: 0 }), 1, { parseNumber: (number) => ({ number }) })) as ReadCell[][]
  } catch {
    fail(REFUSED.unreadable)
  }
  const [header = [], ...below] = data
  if (header.length > EXCEL_LIMITS.columns || below.some((row) => row.length > EXCEL_LIMITS.columns)) fail(REFUSED.tooManyColumns)
  const rows = below
    .map((cells, index) => ({ line: index + 2, cells }))
    .filter((row) => row.cells.some((value) => value !== null && value !== ""))
  if (rows.length > EXCEL_LIMITS.rows) fail(REFUSED.tooManyRows)
  if (!rows.length) fail(REFUSED.empty)
  return { headers: header.map((value) => (typeof value === "string" ? value.trim() : "")), rows }
}

// ---- reading one cell ----

/** Why a cell cannot be used, in plain words, or its value. */
export type CellResult<T> = { value: T } | { problem: string }

export const isNumberCell = (value: ReadCell): value is NumberCell => typeof value === "object" && value !== null && !(value instanceof Date)

/** Plain text. A number is read as the digits Excel stored. */
export function readText(value: ReadCell, label: string): CellResult<string> {
  if (value === null) return { value: "" }
  if (typeof value === "string") return { value: fromSafeText(value.trim()) }
  if (isNumberCell(value)) return { value: value.number }
  if (value instanceof Date) return { problem: `${label} is a date. Enter it as text.` }
  return { problem: `${label} is TRUE or FALSE. Enter it as text.` }
}

/**
 * A phone number or a code that Excel may have stored as a number. A whole number is safe to read as
 * its digits. A number Excel has already rounded, or shown in scientific form, has lost digits.
 */
export function readIdentifier(value: ReadCell, label: string): CellResult<string> {
  if (!isNumberCell(value)) return readText(value, label)
  if (!/^\d{1,15}$/.test(value.number)) return { problem: `${label} was stored by Excel as the number ${value.number} and has lost digits. Format the column as Text, type it again, and import again.` }
  return { value: value.number }
}

/** A number typed into a number cell. Text such as "1,200" is refused rather than guessed at. */
export function readNumber(value: ReadCell, label: string): CellResult<number | undefined> {
  if (value === null || value === "") return { value: undefined }
  if (isNumberCell(value)) {
    const number = Number(value.number)
    return Number.isFinite(number) ? { value: number } : { problem: `${label} is not a number.` }
  }
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return { value: Number(value.trim()) }
  return { problem: `${label} must be a number, without commas or currency, such as 1200 or 12.50.` }
}
