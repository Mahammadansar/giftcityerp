// Excel exports: only what the person can see on that screen, in the same scope, following the screen's
// filters, with money as numbers, dates as dates, risky text made safe, and a log entry with no cell values.
import { unzipSync } from "fflate"
import { beforeAll, describe, expect, it } from "vitest"
import { readUpload, type ReadCell, type ReadSheet } from "../server/excel.ts"
import { isOverdue, todayISO } from "../src/domain.ts"
import type { AuditEntry, CustomersView, OrderSummary, PaymentsView } from "../src/shared/api.ts"
import { seed, signInAs } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

/** Downloads a file and reads it back with the same reader imports use. */
async function download(agent: Agent, url: string, status = 200) {
  const response = await agent.get(url).buffer(true).parse((res, done) => {
    const chunks: Buffer[] = []
    res.on("data", (chunk: Buffer) => chunks.push(chunk))
    res.on("end", () => done(null, Buffer.concat(chunks)))
  }).expect(status)
  return response
}

async function sheet(agent: Agent, url: string) {
  const response = await download(agent, url)
  expect(response.headers["content-type"]).toContain("spreadsheetml.sheet")
  expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="[a-z]+-\d{4}-\d{2}-\d{2}\.xlsx"$/)
  return { file: response.body as Buffer, sheet: await readUpload(response.body as Buffer) }
}

const column = (data: ReadSheet, header: string) => {
  const index = data.headers.indexOf(header)
  expect(index, header).toBeGreaterThanOrEqual(0)
  return data.rows.map((row) => row.cells[index] ?? null)
}
const texts = (cells: ReadCell[]) => cells.map((value) => (typeof value === "string" ? value : value === null ? "" : JSON.stringify(value)))
const activity = async () => ((await (await signInAs("admin")).get("/api/access/activity").expect(200)).body as { entries: AuditEntry[] }).entries

/** A role made for the test, holding exactly these permissions, and someone signed in with it. */
async function personWith(name: string, permissions: Record<string, string>) {
  const owner = await signInAs("ceo")
  const created = await owner.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = created.body.roles.find((entry: { name: string }) => entry.name === name)
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await owner.post("/api/access/users").send({ name, email, role: role.id, password: "giftcity" }).expect(201)
  const { signIn } = await import("./server.ts")
  return signIn(email)
}

describe("who may export", () => {
  beforeAll(seed)

  it.each([
    ["ceo", 200, 200, 200, 200],
    ["accountant", 200, 200, 403, 200],
    ["sales_manager", 200, 200, 200, 403],
    ["sales_executive", 403, 403, 403, 403],
    ["store_manager", 403, 403, 403, 200],
    ["designer", 403, 403, 403, 403],
    ["customer", 403, 403, 403, 403],
  ] as const)("%s: orders %i, payments %i, customers %i, stock %i", async (role, orders, payments, customers, stock) => {
    const agent = await signInAs(role)
    await download(agent, "/api/orders/export.xlsx", orders)
    await download(agent, "/api/payments/export.xlsx", payments)
    await download(agent, "/api/customers/export.xlsx", customers)
    await download(agent, "/api/stock/export.xlsx", stock)
  })

  it("needs a session", async () => {
    const { app } = await import("./server.ts")
    const request = (await import("supertest")).default
    await request(app).get("/api/orders/export.xlsx").expect(401)
  })
})

describe("the orders export", () => {
  beforeAll(seed)

  it("holds the same orders as the screen, newest first, with money as numbers and dates as dates", async () => {
    const ceo = await signInAs("ceo")
    const listed = (await ceo.get("/api/orders").expect(200)).body.orders as OrderSummary[]
    const { sheet: data } = await sheet(ceo, "/api/orders/export.xlsx")
    expect(texts(column(data, "Order no."))).toEqual(listed.map((order) => order.id))
    expect(data.headers).toEqual(["Order no.", "Created", "Customer", "Salesperson", "Stage", "Delivery date", "Late", "Cancelled", "Total (QAR)", "Paid (QAR)", "Balance (QAR)", "Payment status"])
    const first = listed[0]!
    expect(column(data, "Total (QAR)")[0]).toEqual({ number: String(first.money!.total) })
    expect(column(data, "Created")[0]).toEqual(new Date(`${first.createdAt}T00:00:00.000Z`))
    expect(column(data, "Delivery date")[0]).toBeInstanceOf(Date)
  })

  it("follows the screen's filters", async () => {
    const ceo = await signInAs("ceo")
    const listed = (await ceo.get("/api/orders").expect(200)).body.orders as OrderSummary[]
    const today = todayISO(new Date(), "Asia/Qatar")
    const design = listed.filter((order) => order.stage === "design" && !order.cancelledAt).map((order) => order.id)
    expect(design.length).toBeGreaterThan(0)
    expect(texts(column((await sheet(ceo, "/api/orders/export.xlsx?stage=design")).sheet, "Order no."))).toEqual(design)
    const late = listed.filter((order) => isOverdue(order, today)).map((order) => order.id)
    expect(texts(column((await sheet(ceo, "/api/orders/export.xlsx?late=1")).sheet, "Order no."))).toEqual(late)
    const unpaid = listed.filter((order) => order.payStatus === "unpaid").map((order) => order.id)
    expect(texts(column((await sheet(ceo, "/api/orders/export.xlsx?pay=unpaid")).sheet, "Order no."))).toEqual(unpaid)
    const search = listed.filter((order) => `${order.id} ${order.customer?.company}`.toLowerCase().includes("baladna")).map((order) => order.id)
    expect(texts(column((await sheet(ceo, "/api/orders/export.xlsx?q=Baladna")).sheet, "Order no."))).toEqual(search)
  })

  it("keeps an own-scope person to their own orders, and leaves out money they may not see", async () => {
    // Without prices, the payment filter is ignored, as it is on the screen.
    const viewer = await personWith("Order lister", { "office.access": "all", "orders.view": "all", "orders.export": "all" })
    const listed = (await viewer.get("/api/orders").expect(200)).body.orders as OrderSummary[]
    const { sheet: data } = await sheet(viewer, "/api/orders/export.xlsx?pay=unpaid")
    expect(texts(column(data, "Order no."))).toEqual(listed.map((order) => order.id))
    expect(data.headers.some((header) => /QAR|Payment status/.test(header))).toBe(false)
    const executive = await signInAs("sales_executive")
    await (await signInAs("ceo")).patch("/api/access/roles/sales_executive").send({ permissions: { "orders.export": "all" } }).expect(200)
    const own = (await executive.get("/api/orders").expect(200)).body.orders as OrderSummary[]
    expect(texts(column((await sheet(executive, "/api/orders/export.xlsx")).sheet, "Order no."))).toEqual(own.map((order) => order.id))
    await seed()
  })
})

describe("the payments export", () => {
  beforeAll(seed)

  it("holds the screen's payments, filtered the same way", async () => {
    const accountant = await signInAs("accountant")
    const view = (await accountant.get("/api/payments").expect(200)).body as PaymentsView
    const all = (await sheet(accountant, "/api/payments/export.xlsx")).sheet
    expect(texts(column(all, "Order no."))).toEqual(view.payments.map((payment) => payment.orderId))
    expect(column(all, "Amount (QAR)")[0]).toEqual({ number: String(view.payments[0]!.amount) })
    expect(column(all, "Date")[0]).toEqual(new Date(`${view.payments[0]!.date}T00:00:00.000Z`))
    const method = view.payments[0]!.method
    const customer = view.payments[0]!.customerId
    const filtered = (await sheet(accountant, `/api/payments/export.xlsx?method=${encodeURIComponent(method)}&customer=${customer}`)).sheet
    expect(texts(column(filtered, "Order no."))).toEqual(view.payments.filter((payment) => payment.method === method && payment.customerId === customer).map((payment) => payment.orderId))
  })

  it("marks a voided payment", async () => {
    const accountant = await signInAs("accountant")
    const payment = ((await accountant.get("/api/payments").expect(200)).body as PaymentsView).payments[0]!
    await accountant.post(`/api/orders/${payment.orderId}/payments/${payment.id}/void`).send({ reason: "Entered twice" }).expect(200)
    const data = (await sheet(accountant, "/api/payments/export.xlsx")).sheet
    const row = texts(column(data, "Order no.")).indexOf(payment.orderId)
    expect(column(data, "Status")[row]).toBe("Voided")
    expect(column(data, "Void reason")[row]).toBe("Entered twice")
    await seed()
  })
})

describe("the customers export", () => {
  beforeAll(seed)

  it("holds the screen's customers with its filters, and what they owe only for someone who sees prices", async () => {
    const manager = await signInAs("sales_manager")
    const view = (await manager.get("/api/customers?status=all").expect(200)).body as CustomersView
    const data = (await sheet(manager, "/api/customers/export.xlsx?status=all")).sheet
    expect(texts(column(data, "Company"))).toEqual(view.customers.map((row) => row.company))
    expect(data.headers).toEqual(["Company", "Contact", "Phone", "Email", "Address", "Sector", "Owner", "Active", "Orders", "Owed (QAR)"])
    const active = (await manager.get("/api/customers?q=bank").expect(200)).body as CustomersView
    expect(texts(column((await sheet(manager, "/api/customers/export.xlsx?q=bank")).sheet, "Company"))).toEqual(active.customers.map((row) => row.company))
    const noPrices = await personWith("Customer lister", { "office.access": "all", "customers.view": "all", "customers.export": "all" })
    expect((await sheet(noPrices, "/api/customers/export.xlsx")).sheet.headers).not.toContain("Owed (QAR)")
  })

  it("keeps phone numbers as they are and makes text that looks like a formula safe", async () => {
    const ceo = await signInAs("ceo")
    await ceo.post("/api/customers").send({ company: "=HYPERLINK(\"http://x\")", contact: "@x", phone: "+974 5551 2345", email: "" }).expect(201)
    const { file, sheet: data } = await sheet(ceo, "/api/customers/export.xlsx")
    const row = texts(column(data, "Phone")).indexOf("+974 5551 2345")
    expect(row).toBeGreaterThanOrEqual(0)
    expect(column(data, "Company")[row]).toBe("'=HYPERLINK(\"http://x\")")
    expect(column(data, "Contact")[row]).toBe("'@x")
    const xml = Object.values(unzipSync(new Uint8Array(file))).map((part) => Buffer.from(part).toString()).join("")
    expect(xml).not.toMatch(/<f[\s>/]/)
    await seed()
  })
})

describe("the stock export", () => {
  beforeAll(seed)

  it("holds every material, with buying prices only for someone who sees costs", async () => {
    const store = await signInAs("store_manager")
    const view = (await store.get("/api/stock").expect(200)).body as { materials: { sku: string; onHand: number }[] }
    const data = (await sheet(store, "/api/stock/export.xlsx")).sheet
    expect(texts(column(data, "Code"))).toEqual(view.materials.map((row) => row.sku))
    expect(column(data, "On hand")[0]).toEqual({ number: String(view.materials[0]!.onHand) })
    expect(data.headers).toContain("Buying price (QAR)")
    const counter = await personWith("Stock lister", { "office.access": "all", "stock.view": "all", "stock.export": "all" })
    expect((await sheet(counter, "/api/stock/export.xlsx")).sheet.headers).not.toContain("Buying price (QAR)")
  })
})

describe("logging an export", () => {
  beforeAll(seed)

  it("records the list, the row count, and who, and no cell value or filter", async () => {
    const manager = await signInAs("sales_manager")
    const { sheet: data } = await sheet(manager, "/api/customers/export.xlsx?q=Baladna")
    const [entry] = await activity()
    expect(entry).toMatchObject({ actor: "Nora Al-Kuwari", action: "Exported customers", target: "Customers", oldValue: "", newValue: `${data.rows.length} rows` })
    expect(JSON.stringify(entry)).not.toMatch(/Baladna/i)
    await sheet(await signInAs("ceo"), "/api/orders/export.xlsx")
    expect((await activity())[0]).toMatchObject({ action: "Exported orders", target: "Orders" })
  })
})
