// Reading and writing Excel files safely. Every file here is a real .xlsx made in the test.
import { strToU8, unzipSync, zipSync } from "fflate"
import writeXlsxFile from "write-excel-file/node"
import { describe, expect, it } from "vitest"
import { EXCEL_LIMITS, fromSafeText, isNumberCell, readIdentifier, readNumber, readUpload, REFUSED, safeText, workbook, type ReadCell } from "../server/excel.ts"

type Cells = (string | number | null)[][]

/** A plain workbook of values, as Excel would save it. */
const plain = (rows: Cells) => writeXlsxFile(rows.map((row) => row.map((value) => (value === null ? null : { value })))).toBuffer()

/** The same workbook with its parts changed: added, replaced, or removed (null). */
async function altered(rows: Cells, change: Record<string, Uint8Array | null>) {
  const parts: Record<string, Uint8Array> = unzipSync(new Uint8Array(await plain(rows)))
  for (const [name, content] of Object.entries(change)) {
    if (content) parts[name] = content
    else delete parts[name]
  }
  return Buffer.from(zipSync(parts))
}

const refused = async (file: Buffer, message: string) => expect(readUpload(file)).rejects.toThrow(message)
const HEADER = ["Company", "Contact", "Phone"]

describe("reading an upload", () => {
  it("reads the header and the rows of a plain workbook, with Excel's row numbers", async () => {
    const sheet = await readUpload(await plain([HEADER, ["Baladna", "Omar", "+974 4441 1111"], [null, null, null], ["QNB", "Sara", "+974 4440 0000"]]))
    expect(sheet.headers).toEqual(HEADER)
    expect(sheet.rows.map((row) => [row.line, row.cells[0]])).toEqual([[2, "Baladna"], [4, "QNB"]])
  })

  it("refuses a file with a formula, without calculating it", async () => {
    const file = await writeXlsxFile([[{ value: "Total" }], [{ type: "Formula", value: "SUM(1,2)" }]]).toBuffer()
    expect(Buffer.from(unzipSync(new Uint8Array(file))["xl/worksheets/sheet1.xml"]!).toString()).toContain("<f>")
    await refused(file, REFUSED.formulas)
  })

  it("refuses a file with a macro part", async () => {
    await refused(await altered([HEADER, ["A", "B", "C"]], { "xl/vbaProject.bin": strToU8("Attribute VB_Name = \"Module1\"") }), REFUSED.macros)
  })

  it("refuses a workbook saved as macro-enabled", async () => {
    const parts = unzipSync(new Uint8Array(await plain([HEADER, ["A", "B", "C"]])))
    const types = Buffer.from(parts["[Content_Types].xml"]!).toString().replace("spreadsheetml.sheet.main+xml", "ms-excel.sheet.macroEnabled.main+xml")
    await refused(await altered([HEADER, ["A", "B", "C"]], { "[Content_Types].xml": strToU8(types) }), REFUSED.macros)
  })

  it("refuses a zip bomb: a small file that would unpack past the limit", async () => {
    const bomb = await altered([HEADER, ["A", "B", "C"]], { "xl/worksheets/sheet2.xml": new Uint8Array(EXCEL_LIMITS.unpacked + 1024).fill(0x20) })
    expect(bomb.length).toBeLessThan(EXCEL_LIMITS.bytes)
    await refused(bomb, REFUSED.unpacked)
  })

  it("refuses more rows than the limit", async () => {
    const rows: Cells = [HEADER, ...Array.from({ length: EXCEL_LIMITS.rows + 1 }, (_, index) => [`Company ${index}`, "Contact", "+974 5550 0000"])]
    await refused(await plain(rows), REFUSED.tooManyRows)
  })

  it("accepts exactly the limit", async () => {
    const rows: Cells = [HEADER, ...Array.from({ length: EXCEL_LIMITS.rows }, (_, index) => [`Company ${index}`, "Contact", "+974 5550 0000"])]
    expect((await readUpload(await plain(rows))).rows).toHaveLength(EXCEL_LIMITS.rows)
  })

  it("refuses an old .xls file, a file that is not Excel at all, and a file over 2 MB", async () => {
    await refused(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), REFUSED.notXlsx)
    await refused(Buffer.from("Company,Contact\nBaladna,Omar\n"), REFUSED.notXlsx)
    await refused(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(EXCEL_LIMITS.bytes)]), REFUSED.tooLarge)
    await refused(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), REFUSED.unreadable)
  })

  it("refuses links to other files, and a sheet with too many columns", async () => {
    await refused(await altered([HEADER, ["A", "B", "C"]], { "xl/externalLinks/externalLink1.xml": strToU8("<externalLink/>") }), REFUSED.links)
    await refused(await plain([Array.from({ length: EXCEL_LIMITS.columns + 1 }, (_, index) => `Column ${index}`), ["A"]]), REFUSED.tooManyColumns)
  })

  it("refuses a file with only a header row", async () => {
    await refused(await plain([HEADER]), REFUSED.empty)
  })
})

describe("phone numbers and codes Excel stored as numbers", () => {
  const read = async (value: string | number) => (await readUpload(await plain([["Phone"], [value]]))).rows[0]!.cells[0] as ReadCell

  it("reads a whole number as its digits", async () => {
    const cell = await read(97455512345)
    expect(isNumberCell(cell)).toBe(true)
    expect(readIdentifier(cell, "Phone")).toEqual({ value: "97455512345" })
  })

  it("keeps a code typed as text, leading zeros included", async () => {
    expect(readIdentifier(await read("00123"), "Code")).toEqual({ value: "00123" })
  })

  it("explains when Excel has already lost digits", async () => {
    expect(readIdentifier({ number: "9.7455512345E+20" }, "Phone")).toEqual({ problem: expect.stringContaining("has lost digits") })
    expect(readIdentifier(await read(1234.5), "Code")).toEqual({ problem: expect.stringContaining("has lost digits") })
    expect(readIdentifier({ number: "1234567890123456" }, "Phone")).toEqual({ problem: expect.stringContaining("Format the column as Text") })
  })

  it("reads numbers from number cells, and refuses numbers written as formatted text", async () => {
    expect(readNumber(await read(1200.5), "Buying price")).toEqual({ value: 1200.5 })
    expect(readNumber("12", "Reorder level")).toEqual({ value: 12 })
    expect(readNumber("1,200", "Buying price")).toEqual({ problem: expect.stringContaining("without commas") })
    expect(readNumber(null, "Buying price")).toEqual({ value: undefined })
  })
})

describe("the formula safety rule", () => {
  it.each(["+974 5551 2345", "+1 (555) 014-0000", "Baladna", "50%", "a=b", "O'Neil"])("keeps %j as it is", (value) => {
    expect(safeText(value)).toBe(value)
  })

  it.each(["=SUM(A1)", "+1+cmd", "@x", "\tTabbed", "-2+3", "\r=1", "+cmd|' /C calc'!A0"])("makes %j safe with a leading apostrophe", (value) => {
    expect(safeText(value)).toBe(`'${value}`)
  })

  it("removes the apostrophe again on import, and only that one", () => {
    for (const value of ["=SUM(A1)", "+1+cmd", "@x", "\tTabbed"]) expect(fromSafeText(safeText(value))).toBe(value)
    expect(fromSafeText("'quoted'")).toBe("'quoted'")
    expect(fromSafeText("''=x")).toBe("''=x")
  })

  it("writes risky text as text cells, never as formulas, and reads it back unchanged", async () => {
    const values = ["=SUM(A1)", "+1+cmd", "@x", "\tTabbed", "+974 5551 2345"]
    const file = await workbook({ name: "Test", columns: [{ header: "Value", kind: "text", value: (row: string) => row }], rows: values })
    const xml = Object.entries(unzipSync(new Uint8Array(file))).map(([, content]) => Buffer.from(content).toString()).join("")
    expect(xml).not.toMatch(/<f[\s>/]/)
    expect(xml).toMatch(/(&apos;|')=SUM\(A1\)/)
    const sheet = await readUpload(file)
    expect(sheet.rows.map((row) => fromSafeText(row.cells[0] as string))).toEqual(values)
    expect(sheet.rows.map((row) => row.cells[0])).toContain("+974 5551 2345")
  })

  it("writes money as numbers and dates as dates", async () => {
    const file = await workbook({
      name: "Test",
      columns: [
        { header: "Total", kind: "money", value: (row: { total: number; on: string }) => row.total },
        { header: "Date", kind: "date", value: (row: { total: number; on: string }) => row.on },
      ],
      rows: [{ total: 1234.5, on: "2026-12-31" }],
    })
    const [total, on] = (await readUpload(file)).rows[0]!.cells
    expect(total).toEqual({ number: "1234.5" })
    expect(on).toEqual(new Date(Date.UTC(2026, 11, 31)))
  })
})
