// Importing from Excel: a preview that saves nothing, a confirm that saves every good row or none, the
// screen's own rules row by row, and one audit entry with counts only. Every file is a real .xlsx.
import type { Test } from "supertest"
import writeXlsxFile from "write-excel-file/node"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { readUpload, REFUSED, XLSX_TYPE } from "../server/excel.ts"
import type { AuditEntry, CustomersView, ImportPreview } from "../src/shared/api.ts"
import { seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>
type Cells = (string | number | null)[][]

const xlsx = (rows: Cells) => writeXlsxFile(rows.map((row) => row.map((value) => (value === null ? null : { value })))).toBuffer()
/** Reads a response body as bytes. */
const asFile = (req: Test) =>
  req.buffer(true).parse((res, done) => {
    const chunks: Buffer[] = []
    res.on("data", (chunk: Buffer) => chunks.push(chunk))
    res.on("end", () => done(null, Buffer.concat(chunks)))
  })

const send = (agent: Agent, url: string, file: Buffer) => agent.post(url).set("Content-Type", XLSX_TYPE).send(file)
const preview = async (agent: Agent, list: string, file: Buffer) => (await send(agent, `/api/${list}/import/preview`, file).expect(200)).body as ImportPreview
const confirm = (agent: Agent, list: string, file: Buffer, counts: ImportPreview["counts"]) => send(agent, `/api/${list}/import/confirm?new=${counts.new}&update=${counts.update}&error=${counts.error}`, file)
const customers = () => sql.prepare("SELECT id, company, contact, phone, email, address, sector, salesperson_id FROM customers WHERE tenant_id = 'giftcity' ORDER BY company").all() as Record<string, string>[]
const customer = (company: string) => customers().find((row) => row.company === company)
const audit = async () => ((await (await signInAs("admin")).get("/api/access/activity").expect(200)).body as { entries: AuditEntry[] }).entries
const activities = () => (sql.prepare("SELECT COUNT(*) AS n FROM activities WHERE tenant_id = 'giftcity'").get() as { n: number }).n

const HEADER = ["Company", "Contact", "Phone", "Email", "Address", "Sector"]

async function personWith(name: string, permissions: Record<string, string>) {
  const owner = await signInAs("ceo")
  const created = await owner.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = created.body.roles.find((entry: { name: string }) => entry.name === name)
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await owner.post("/api/access/users").send({ name, email, role: role.id, password: "giftcity" }).expect(201)
  return signIn(email)
}

describe("the customers template", () => {
  beforeAll(seed)

  it("has the columns to fill and a sheet that explains them", async () => {
    const response = await asFile((await signInAs("sales_manager")).get("/api/customers/import/template.xlsx")).expect(200)
    expect(response.headers["content-type"]).toContain("spreadsheetml.sheet")
    const file = response.body as Buffer
    const { readSheet } = await import("read-excel-file/universal")
    expect((await readSheet(file, 1))[0]).toEqual([...HEADER, "Owner email"])
    expect(JSON.stringify(await readSheet(file, 2))).toContain("Format phone and code columns as Text")
  })

  it("is refused to anyone who cannot import customers", async () => {
    for (const role of ["sales_executive", "accountant", "designer", "customer"] as const) {
      await (await signInAs(role)).get("/api/customers/import/template.xlsx").expect(403)
      await send(await signInAs(role), "/api/customers/import/preview", await xlsx([HEADER, ["A", "B", "+974 5550 0000", null, null, null]])).expect(403)
    }
  })
})

describe("previewing a customers import", () => {
  beforeAll(seed)

  it("counts new, updated, unchanged and problem rows, says why in plain words, and saves nothing", async () => {
    const manager = await signInAs("sales_manager")
    const before = customers()
    const file = await xlsx([
      [...HEADER, "Owner email"],
      ["Lusail Catering", "Huda Ali", "+974 5550 1111", "huda@lusail.qa", null, "Food", null],
      ["Baladna", null, null, null, null, "Dairy", null],
      ["Doha Bank", "Omar Khalil", "+974 4445 6000", null, null, null, null],
      ["New Co", null, "+974 5550 2222", null, null, null, null],
      ["Bad Mail Co", "Ali", "+974 5550 3333", "not-an-email", null, null, null],
      ["Ooredoo", null, null, "adel@cbq.qa", null, null, null],
      ["Twice Co", "A", "+974 5550 4444", null, null, null, null],
      ["twice  co", "B", "+974 5550 5555", null, null, null, null],
      ["Owned Co", "C", "+974 5550 6666", null, null, null, "nobody@giftcity.qa"],
    ])
    const view = await preview(manager, "customers", file)
    expect(view.counts).toEqual({ new: 1, update: 1, unchanged: 1, error: 6 })
    const byLine = new Map(view.rows.map((row) => [row.line, row]))
    expect(byLine.get(2)).toMatchObject({ action: "new", label: "Lusail Catering" })
    expect(byLine.get(3)).toMatchObject({ action: "update", label: "Baladna", changes: ["sector"] })
    expect(byLine.get(5)).toMatchObject({ action: "error", problem: "Company, contact, and phone are required." })
    expect(byLine.get(6)).toMatchObject({ action: "error", problem: "Enter a valid email address." })
    expect(byLine.get(7)!.problem).toBe("This row matches two customers, “Commercial Bank” and “Ooredoo”, by name and by email. Fix the name or the email so it matches one.")
    expect(byLine.get(8)!.problem).toBe("The file names the same record in rows 8 and 9. Keep one of them.")
    expect(byLine.get(9)!.problem).toBe("The file names the same record in rows 8 and 9. Keep one of them.")
    expect(byLine.get(10)!.problem).toBe("No member of staff has the email nobody@giftcity.qa.")
    expect(customers()).toEqual(before)
  })

  it("names the columns it does not read", async () => {
    const view = await preview(await signInAs("sales_manager"), "customers", await xlsx([[...HEADER, "Owner", "Active", "Notes"], ["Baladna", null, null, null, null, null, "Someone", "No", "x"]]))
    expect(view.ignored).toEqual(["Owner", "Active", "Notes"])
    expect(view.note).toContain("Owner, Active, Orders and Owed are not read")
  })

  it("refuses a file without the required columns, and files that are not plain workbooks", async () => {
    const manager = await signInAs("sales_manager")
    expect((await send(manager, "/api/customers/import/preview", await xlsx([["Company", "Email"], ["A", "a@b.qa"]])).expect(400)).body.error).toBe("The file needs the columns Contact, Phone in its first row. Download the template to see them.")
    const formula = await writeXlsxFile([[{ value: "Company" }, { value: "Contact" }, { value: "Phone" }], [{ type: "Formula", value: "\"A\"&\"B\"" }, { value: "x" }, { value: "y" }]]).toBuffer()
    expect((await send(manager, "/api/customers/import/preview", formula).expect(400)).body.error).toBe(REFUSED.formulas)
    expect((await manager.post("/api/customers/import/preview").set("Content-Type", "text/csv").send("Company,Contact\nA,B").expect(400)).body.error).toBe(REFUSED.notXlsx)
  })
})

describe("confirming a customers import", () => {
  beforeEach(seed)

  const FILE = () => xlsx([HEADER, ["Lusail Catering", "Huda Ali", "+974 5550 1111", "huda@lusail.qa", null, "Food"], ["Baladna", null, null, null, null, "Dairy"], ["Broken", null, null, null, null, null]])

  it("saves the good rows in one go, skips the problem rows, and logs one entry with counts only", async () => {
    const manager = await signInAs("sales_manager")
    const file = await FILE()
    const counts = (await preview(manager, "customers", file)).counts
    const lines = activities()
    expect((await confirm(manager, "customers", file, counts).expect(200)).body).toEqual({ added: 1, updated: 1, skipped: 1 })
    expect(customer("Lusail Catering")).toMatchObject({ contact: "Huda Ali", phone: "+974 5550 1111", email: "huda@lusail.qa", sector: "Food", salesperson_id: "u-sales" })
    expect(customer("Baladna")).toMatchObject({ sector: "Dairy", contact: "Yusuf Khan", phone: "+974 4038 8888" })
    expect(customer("Broken")).toBeUndefined()
    expect(activities()).toBe(lines)
    const entries = (await audit()).filter((entry) => entry.action === "Imported customers")
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ actor: "Nora Al-Kuwari", target: "Customers", newValue: "1 added, 1 updated" })
    expect(JSON.stringify(entries[0])).not.toMatch(/Lusail|Baladna|Huda/)
  })

  it("saves nothing when the records changed since the preview", async () => {
    const manager = await signInAs("sales_manager")
    const file = await FILE()
    const counts = (await preview(manager, "customers", file)).counts
    await manager.post("/api/customers").send({ company: "Lusail Catering", contact: "Other", phone: "+974 5550 9999" }).expect(201)
    const before = customers()
    expect((await confirm(manager, "customers", file, counts).expect(409)).body.error).toBe("The records changed since the preview. Check the file again before importing.")
    expect(customers()).toEqual(before)
  })

  it("saves nothing without the preview's counts, or when there is nothing to save", async () => {
    const manager = await signInAs("sales_manager")
    const before = customers()
    await send(manager, "/api/customers/import/confirm", await FILE()).expect(409)
    const nothing = await xlsx([HEADER, ["Broken", null, null, null, null, null]])
    expect((await confirm(manager, "customers", nothing, { new: 0, update: 0, unchanged: 0, error: 1 }).expect(400)).body.error).toBe("There is nothing to import: every row is unchanged or has a problem.")
    expect(customers()).toEqual(before)
  })

  it("keeps an own-scope person to their own book, and to themselves as owner", async () => {
    await (await signInAs("ceo")).patch("/api/access/roles/sales_executive").send({ permissions: { "customers.import": "all" } }).expect(200)
    const executive = await signInAs("sales_executive")
    const file = await xlsx([HEADER, ["Qatar Airways Corporate", null, null, null, null, "Travel"], ["Baladna", null, null, null, null, "Dairy"], ["Exec Co", "Rami", "+974 5550 7777", null, null, null]])
    const view = await preview(executive, "customers", file)
    expect(view.rows.find((row) => row.line === 2)).toMatchObject({ action: "error", problem: "That customer is on another salesperson's book." })
    await confirm(executive, "customers", file, view.counts).expect(200)
    expect(customer("Exec Co")!.salesperson_id).toBe("u-exec")
    expect(customer("Qatar Airways Corporate")!.sector).toBe("Aviation")
  })

  it("needs customers.edit to update and customers.create to add, row by row", async () => {
    const importer = await personWith("Importer only", { "office.access": "all", "customers.view": "all", "customers.import": "all" })
    const view = await preview(importer, "customers", await FILE())
    expect(view.rows.map((row) => row.problem)).toEqual(["Your role cannot add customers.", "Your role cannot edit customers.", "Your role cannot add customers."])
  })
})

describe("phone numbers Excel stored as numbers", () => {
  beforeEach(seed)

  it("reads a whole number as its digits, and leaves a stored phone alone when the digits are the same", async () => {
    const manager = await signInAs("sales_manager")
    const view = await preview(manager, "customers", await xlsx([HEADER, ["Number Co", "Ali", 97455512345, null, null, null], ["Baladna", null, 97440388888, null, null, null]]))
    expect(view.counts).toEqual({ new: 1, update: 0, unchanged: 1, error: 0 })
    await confirm(manager, "customers", await xlsx([HEADER, ["Number Co", "Ali", 97455512345, null, null, null], ["Baladna", null, 97440388888, null, null, null]]), view.counts).expect(200)
    expect(customer("Number Co")!.phone).toBe("97455512345")
    expect(customer("Baladna")!.phone).toBe("+974 4038 8888")
  })

  it("explains a leading zero Excel dropped, and digits it rounded away", async () => {
    const manager = await signInAs("sales_manager")
    const baladna = ((await manager.get("/api/customers?q=Baladna").expect(200)).body as CustomersView).customers[0]!
    await manager.patch(`/api/customers/${baladna.id}`).send({ phone: "0501234567" }).expect(200)
    const view = await preview(manager, "customers", await xlsx([HEADER, ["Baladna", null, 501234567, null, null, null], ["Big Co", "A", 1.5e20, null, null, null]]))
    expect(view.rows.map((row) => row.problem)).toEqual([
      "Phone 501234567 looks like 0501234567 with its leading zero dropped by Excel. Format the Phone column as Text, type it again, and import again.",
      expect.stringContaining("has lost digits. Format the column as Text"),
    ])
  })
})

describe("a customers export imported back", () => {
  beforeAll(seed)

  it("with no edits, has nothing new, nothing to update, and no problems", async () => {
    const manager = await signInAs("sales_manager")
    const exported = (await asFile(manager.get("/api/customers/export.xlsx?status=all")).expect(200)).body as Buffer
    const rows = (await readUpload(exported)).rows.length
    const view = await preview(manager, "customers", exported)
    expect(view.counts).toEqual({ new: 0, update: 0, unchanged: rows, error: 0 })
    expect(view.rows).toEqual([])
  })

  it("brings text made safe for Excel back as it was", async () => {
    const ceo = await signInAs("ceo")
    await ceo.post("/api/customers").send({ company: "=Formula Co", contact: "@handle", phone: "+974 5551 2345", email: "" }).expect(201)
    const exported = (await asFile(ceo.get("/api/customers/export.xlsx")).expect(200)).body as Buffer
    const view = await preview(ceo, "customers", exported)
    expect(view.counts.new + view.counts.update + view.counts.error).toBe(0)
    await seed()
  })
})

describe("the problems file", () => {
  beforeAll(seed)

  it("lists only the bad rows, with the reason and the original cells", async () => {
    const manager = await signInAs("sales_manager")
    const file = await xlsx([HEADER, ["Good Co", "A", "+974 5550 1111", null, null, null], ["Bad Co", "B", "+974 5550 2222", "nope", null, null], ["Worse Co", null, null, null, null, null]])
    const response = await asFile(send(manager, "/api/customers/import/errors.xlsx", file)).expect(200)
    const sheet = await readUpload(response.body as Buffer)
    expect(sheet.headers).toEqual(["Row", "Problem", ...HEADER])
    expect(sheet.rows.map((row) => row.cells.slice(0, 4))).toEqual([
      [{ number: "3" }, "Enter a valid email address.", "Bad Co", "B"],
      [{ number: "4" }, "Company, contact, and phone are required.", "Worse Co", null],
    ])
  })
})

const STOCK = ["Code", "Name", "Unit", "Reorder level", "Supplier", "Buying price"]
const stock = () => sql.prepare("SELECT sku, name, unit, on_hand, damaged, reorder_level, purchase_price_fils, supplier_id FROM stock_items WHERE tenant_id = 'giftcity' ORDER BY sku").all() as Record<string, string | number>[]
const item = (sku: string) => stock().find((row) => row.sku === sku)
const stockMoves = () => (sql.prepare("SELECT COUNT(*) AS n FROM stock_moves WHERE tenant_id = 'giftcity'").get() as { n: number }).n
const reservations = () => sql.prepare("SELECT * FROM stock_reservations WHERE tenant_id = 'giftcity' ORDER BY order_id, order_item_id, stock_id").all()

describe("the stock items template and who may import", () => {
  beforeAll(seed)

  it("shows the buying price column only to someone who sees costs", async () => {
    const { readSheet } = await import("read-excel-file/universal")
    const store = (await asFile((await signInAs("store_manager")).get("/api/stock/import/template.xlsx")).expect(200)).body as Buffer
    expect((await readSheet(store, 1))[0]).toEqual([...STOCK, "Selling price"])
    const noCost = await personWith("Stock importer", { "office.access": "all", "stock.view": "all", "stock.edit": "all", "stock.import": "all" })
    const plain = (await asFile(noCost.get("/api/stock/import/template.xlsx")).expect(200)).body as Buffer
    expect((await readSheet(plain, 1))[0]).toEqual(STOCK.slice(0, 5))
    const view = await preview(noCost, "stock", await xlsx([STOCK, ["BLK-MUG-11", null, null, null, null, 9]]))
    expect(view.rows[0]!.problem).toBe("Your role cannot set buying prices. Leave the Buying price column empty.")
  })

  it("is refused to anyone who cannot import stock items", async () => {
    for (const role of ["accountant", "sales_manager", "sales_executive", "designer", "customer"] as const) {
      await (await signInAs(role)).get("/api/stock/import/template.xlsx").expect(403)
      await send(await signInAs(role), "/api/stock/import/preview", await xlsx([STOCK, ["X-1", "X", "pcs", null, null, null]])).expect(403)
    }
  })
})

describe("importing stock items", () => {
  beforeEach(seed)

  it("previews new, updated, unchanged and problem rows, and saves nothing", async () => {
    const store = await signInAs("store_manager")
    const before = stock()
    const view = await preview(store, "stock", await xlsx([
      [...STOCK, "On hand"],
      ["NEW-CAP-01", "Cap blank", "pcs", 50, "doha print supplies", 7.5, 999],
      ["blk-mug-11", "Ceramic mug blank 11oz", null, null, null, null, 5],
      ["BLK-PEN-MT", null, null, 200, null, null, null],
      ["NEW-BAG", "Bag", "pcs", null, "Nobody Ltd", null, null],
      ["NEW-ROPE", "Rope", "m", "1,200", null, null, null],
      [null, "No code", "pcs", null, null, null, null],
      ["NEW-ONLY-NAME", "Only name", null, null, null, null, null],
      ["DUP-1", "A", "pcs", null, null, null, null],
      ["dup-1", "B", "pcs", null, null, null, null],
    ]))
    expect(view.counts).toEqual({ new: 1, update: 1, unchanged: 1, error: 6 })
    const byLine = new Map(view.rows.map((row) => [row.line, row]))
    expect(byLine.get(2)).toMatchObject({ action: "new", label: "NEW-CAP-01" })
    expect(byLine.get(3)).toMatchObject({ action: "update", label: "BLK-MUG-11", changes: ["name"] })
    expect(byLine.get(5)!.problem).toBe("No supplier is called “Nobody Ltd”. Add the supplier on the Stock screen first, or leave the cell empty.")
    expect(byLine.get(6)!.problem).toBe("Reorder level must be a number, without commas or currency, such as 1200 or 12.50.")
    expect(byLine.get(7)!.problem).toBe("Every row needs a code.")
    expect(byLine.get(8)!.action).toBe("error")
    expect(byLine.get(9)!.problem).toBe("The file names the same record in rows 9 and 10. Keep one of them.")
    expect(view.ignored).toEqual(["On hand"])
    expect(view.note).toContain("Quantities change only through purchases")
    expect(stock()).toEqual(before)
  })

  it("never changes a quantity: a new item starts with nothing on hand", async () => {
    const store = await signInAs("store_manager")
    const quantities = () => stock().map((row) => [row.sku, row.on_hand, row.damaged])
    const before = quantities()
    const [moves, held] = [stockMoves(), reservations()]
    const file = await xlsx([
      [...STOCK, "On hand", "Reserved", "Damaged"],
      ["NEW-CAP-01", "Cap blank", "pcs", 50, "Doha Print Supplies", 7.5, 999, 5, 3],
      ["BLK-MUG-11", "Mug 11oz", null, 450, null, 8.25, 1, 1, 1],
    ])
    const counts = (await preview(store, "stock", file)).counts
    expect((await confirm(store, "stock", file, counts).expect(200)).body).toEqual({ added: 1, updated: 1, skipped: 0 })
    expect(item("NEW-CAP-01")).toMatchObject({ name: "Cap blank", unit: "pcs", on_hand: 0, damaged: 0, reorder_level: 50, purchase_price_fils: 750, supplier_id: "s-print" })
    expect(item("BLK-MUG-11")).toMatchObject({ name: "Mug 11oz", reorder_level: 450, purchase_price_fils: 825 })
    expect(quantities().filter(([sku]) => sku !== "NEW-CAP-01")).toEqual(before)
    expect(stockMoves()).toBe(moves)
    expect(reservations()).toEqual(held)
    const entries = (await audit()).filter((entry) => entry.action === "Imported stock items")
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ target: "Stock items", newValue: "1 added, 1 updated" })
    expect(JSON.stringify(entries[0])).not.toMatch(/NEW-CAP|Cap blank|BLK-MUG/)
  })

  it("explains leading zeros Excel dropped from a code, and does not add a second item", async () => {
    const store = await signInAs("store_manager")
    const text = await xlsx([STOCK, ["00123", "Ribbon", "m", null, null, null]])
    await confirm(store, "stock", text, (await preview(store, "stock", text)).counts).expect(200)
    const view = await preview(store, "stock", await xlsx([STOCK, [123, "Ribbon red", null, null, null, null]]))
    expect(view.rows[0]!.problem).toBe("Code 123 looks like 00123 with its leading zeros dropped by Excel. Format the Code column as Text, type it again, and import again.")
  })

  it("brings a stock export back with nothing new, nothing to update, and no problems", async () => {
    const store = await signInAs("store_manager")
    const exported = (await asFile(store.get("/api/stock/export.xlsx")).expect(200)).body as Buffer
    const view = await preview(store, "stock", exported)
    expect(view.counts).toEqual({ new: 0, update: 0, unchanged: (await readUpload(exported)).rows.length, error: 0 })
    expect(view.ignored).toEqual(["On hand", "Estimate", "Reserved", "Damaged"])
  })
})
