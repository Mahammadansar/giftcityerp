// Two companies share one database. Nothing done as one of them may read or change the other's records.
import fs from "node:fs"
import path from "node:path"
import request from "supertest"
import { beforeAll, describe, expect, it } from "vitest"
import { loadBooks, saveOrder } from "../server/data/books.ts"
import { restoreSample } from "../server/data/samples.ts"
import { tenantData, TENANT_TABLES } from "../server/data/tenant.ts"
import { DEMO_PASSWORD, DEMO_USERS, PEARL_USERS } from "../src/data/demo.ts"
import { app, orderId, seed, signIn, sql } from "./server.ts"

const restoreBoth = async () => {
  await seed()
  await restoreSample("pearl")
}

/** Every row a company owns, apart from who is signed in. */
const snapshot = (tenant: string) =>
  Object.fromEntries(TENANT_TABLES.filter((name) => name !== "sessions").map((name) => [name, sql.prepare(`SELECT * FROM ${name} WHERE tenant_id = ?`).all(tenant)]))

const gc = (n: number) => orderId(n)
const OWNER = { giftcity: "layla@giftcity.qa", pearl: "dana@pearlprints.example" }

/** Every route that names an order, tried against an id. */
function orderAttempts(agent: Awaited<ReturnType<typeof signIn>>, id: string, paymentId: string) {
  const url = `/api/orders/${id}`
  return {
    read: () => agent.get(url),
    edit: () => agent.patch(url).send({ artworkStatus: "approved" }),
    advance: () => agent.post(`${url}/advance`),
    override: () => agent.post(`${url}/override-stage`).send({ stage: "delivered" }),
    pay: () => agent.post(`${url}/payments`).send({ amount: 1, method: "Cash" }),
    void: () => agent.post(`${url}/payments/${paymentId}/void`).send({ reason: "Not mine" }),
    deliver: () => agent.post(`${url}/deliver`).send({ driver: "X", signature: "X" }),
  }
}

beforeAll(restoreBoth)

describe.each([
  { home: "pearl", users: PEARL_USERS, other: "giftcity", theirs: () => gc(125) },
  { home: "giftcity", users: DEMO_USERS, other: "pearl", theirs: () => gc(1) },
])("signed in at $home", ({ home, users, other, theirs }) => {
  it.each(users)("$email lists only their own company's orders", async ({ email }) => {
    const agent = await signIn(email)
    const { body } = await agent.get("/api/orders").expect(200)
    const mine = new Set((sql.prepare("SELECT id FROM orders WHERE tenant_id = ?").all(home) as { id: string }[]).map((row) => row.id))
    for (const order of body.orders) expect(mine).toContain(order.id)
  })

  it.each(users)("$email cannot reach the other company's order by guessing its number", async ({ email }) => {
    const agent = await signIn(email)
    const before = snapshot(other)
    for (const [label, attempt] of Object.entries(orderAttempts(agent, theirs(), `PAY-${theirs()}`))) {
      const response = await attempt()
      // A role without the permission is refused before the order is looked up.
      expect([403, 404], `${label}: ${response.text}`).toContain(response.status)
      expect(response.text, label).not.toContain("Harbor Foods")
      expect(response.text, label).not.toContain("ABC Trading")
    }
    expect(snapshot(other)).toEqual(before)
  })

  it("answers every order route with 'not found' for the owner", async () => {
    const owner = await signIn(OWNER[home as keyof typeof OWNER])
    for (const [label, attempt] of Object.entries(orderAttempts(owner, theirs(), `PAY-${theirs()}`))) {
      const response = await attempt()
      expect(response.status, label).toBe(404)
      expect(response.body, label).toEqual({ error: "Order not found." })
    }
  })

  it("cannot void the other company's payment through one of its own orders", async () => {
    const owner = await signIn(OWNER[home as keyof typeof OWNER])
    const mine = home === "pearl" ? gc(2) : gc(125)
    const before = snapshot(other)
    const response = await owner.post(`/api/orders/${mine}/payments/PAY-${theirs()}/void`).send({ reason: "Not mine" }).expect(404)
    expect(response.body).toEqual({ error: "Payment not found." })
    expect(snapshot(other)).toEqual(before)
  })

  it("sees only its own money on the payments page", async () => {
    const owner = await signIn(OWNER[home as keyof typeof OWNER])
    const { body, text } = await owner.get("/api/payments").expect(200)
    const mine = (sql.prepare("SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ?").get(home) as { n: number }).n
    expect(body.payments).toHaveLength(mine)
    expect(text).not.toContain(home === "pearl" ? "ABC Trading" : "Harbor Foods")
  })
})

describe("links to the other company's records", () => {
  const order = { deliveryDate: "2030-01-15", items: [{ name: "Metal pen", qty: 1, unitPrice: 1, unitCost: 0 }] }

  it("cannot open an order for the other company's customer or salesperson", async () => {
    const owner = await signIn(OWNER.pearl)
    const before = snapshot("giftcity")
    await owner.post("/api/orders").send({ ...order, customerId: "c-kat" }).expect(400)
    await owner.post("/api/orders").send({ ...order, customerId: "c-abc", salespersonId: "u-exec" }).expect(400)
    expect(snapshot("giftcity")).toEqual(before)
  })

  it("cannot convert the other company's quotation", async () => {
    const owner = await signIn(OWNER.pearl)
    const quote = (sql.prepare("SELECT id FROM quotations WHERE tenant_id = 'giftcity' AND status = 'approved'").get() as { id: string }).id
    const response = await owner.post(`/api/orders/from-quotation/${quote}`).expect(404)
    expect(response.body).toEqual({ error: "Quotation not found." })
  })

  it("lists only its own customers for a new order", async () => {
    const owner = await signIn(OWNER.pearl)
    const { body } = await owner.get("/api/orders/options").expect(200)
    expect(body.customers.map((row: { company: string }) => row.company).sort()).toEqual(["Harbor Foods", "Summit Clinic"])
    expect(body.salespeople.map((row: { id: string }) => row.id).every((id: string) => id.startsWith("u-pearl-"))).toBe(true)
  })

  it("is refused by the database itself", async () => {
    const pearl = tenantData("pearl")
    const payment = { id: "P-cross", order_id: gc(125), amount_fils: 1, date: "2030-01-01", method: "Cash", note: "", recorded_by: "x" }
    await expect(pearl.transaction(() => pearl.insert("payments", payment))).rejects.toThrow("FOREIGN KEY")
    expect(sql.prepare("SELECT COUNT(*) AS n FROM payments WHERE id = 'P-cross'").get()).toEqual({ n: 0 })
  })
})

describe("the company is taken from the session only", () => {
  beforeAll(restoreBoth)

  it.each([
    ["the body", (agent: Awaited<ReturnType<typeof signIn>>) => agent.post("/api/orders").send({ tenantId: "giftcity", customerId: "c-abc" })],
    ["the query", (agent: Awaited<ReturnType<typeof signIn>>) => agent.get("/api/orders?tenantId=giftcity")],
  ])("refuses a company named in %s", async (_label, attempt) => {
    const owner = await signIn(OWNER.pearl)
    const response = await attempt(owner).expect(400)
    expect(response.body.error).toContain('cannot include "tenantId"')
  })

  it("ignores a company slipped into the data layer", async () => {
    const pearl = tenantData("pearl")
    expect(await pearl.find("orders", { tenant_id: "giftcity" })).toHaveLength(3)
    expect(await pearl.update("orders", { tenant_id: "giftcity", id: gc(125) }, { instructions: "changed" })).toBe(0)
    expect(await pearl.remove("payments", { tenant_id: "giftcity", id: `PAY-${gc(125)}` })).toBe(0)
    await pearl.insert("customers", { tenant_id: "giftcity", id: "c-new", company: "New", contact: "", phone: "", email: "", address: "", sector: "", salesperson_id: "u-pearl-sales" })
    expect(sql.prepare("SELECT tenant_id FROM customers WHERE id = 'c-new'").all()).toEqual([{ tenant_id: "pearl" }])
  })

  it("is the only way records are reached: no other server file touches the database", () => {
    const root = path.join(import.meta.dirname, "..", "server")
    const offenders = fs
      .readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".ts") && !file.startsWith("data/"))
      .filter((file) => /^import (?!type ).*(better-sqlite3|sqlite\.ts|driver\.ts)/m.test(fs.readFileSync(path.join(root, file), "utf8")))
    expect(offenders).toEqual([])
  })
})

describe("order numbers", () => {
  beforeAll(restoreBoth)

  const open = async (email: string) => {
    const owner = await signIn(email)
    const { body } = await owner.post("/api/orders").send({ customerId: "c-abc", deliveryDate: "2030-01-15", items: [{ name: "Metal pen", qty: 1, unitPrice: 1, unitCost: 0 }] }).expect(201)
    return body.order.id as string
  }

  it("run separately for each company", async () => {
    expect(await open(OWNER.pearl)).toBe(gc(4))
    expect(await open(OWNER.giftcity)).toBe(gc(133))
    expect(await open(OWNER.pearl)).toBe(gc(5))
  })

  it("can be the same in both, and each company sees its own", async () => {
    const pearl = tenantData("pearl")
    const [template] = (await loadBooks(pearl)).orders
    await pearl.transaction(() => saveOrder(pearl, { ...template!, id: gc(125), items: [{ ...template!.items[0]!, id: "li-dup" }] }))
    const theirs = await signIn(OWNER.pearl)
    const ours = await signIn(OWNER.giftcity)
    expect((await theirs.get(`/api/orders/${gc(125)}`).expect(200)).body.order.customer.company).toBe("Harbor Foods")
    const giftcity = (await ours.get(`/api/orders/${gc(125)}`).expect(200)).body.order
    expect(giftcity.customer.company).toBe("ABC Trading Company")
    expect(giftcity.money.total).toBe(15000)

    await theirs.post(`/api/orders/${gc(125)}/payments`).send({ amount: 1, method: "Cash" }).expect(201)
    expect((await ours.get(`/api/orders/${gc(125)}`).expect(200)).body.order.money.paid).toBe(10000)
  })
})

describe("restoring sample data", () => {
  beforeAll(restoreBoth)

  it("touches only the company of the person asking", async () => {
    const theirs = await signIn(OWNER.giftcity)
    await theirs.post(`/api/orders/${gc(125)}/payments`).send({ amount: 5, method: "Cash" }).expect(201)
    const before = snapshot("giftcity")
    const owner = await signIn(OWNER.pearl)
    await owner.post("/api/db/reset").expect(200)
    expect(snapshot("giftcity")).toEqual(before)
    await theirs.get("/api/auth/me").expect(200)
  })

  it("is refused for a real company, which keeps its records", async () => {
    sql.prepare("UPDATE tenants SET is_sample = 0 WHERE id = 'pearl'").run()
    const owner = await signIn(OWNER.pearl)
    await owner.post(`/api/orders/${gc(1)}/payments`).send({ amount: 5, method: "Cash" }).expect(201)
    const before = snapshot("pearl")
    const response = await owner.post("/api/db/reset").expect(403)
    expect(response.body).toEqual({ error: "Only a sample company can be restored." })
    expect(await restoreSample("pearl")).toBe(false)
    expect(snapshot("pearl")).toEqual(before)
    sql.prepare("UPDATE tenants SET is_sample = 1 WHERE id = 'pearl'").run()
  })
})

describe("a suspended company", () => {
  beforeAll(restoreBoth)

  it("loses open sessions and cannot sign in, while others carry on", async () => {
    const owner = await signIn(OWNER.pearl)
    const other = await signIn(OWNER.giftcity)
    sql.prepare("UPDATE tenants SET status = 'suspended' WHERE id = 'pearl'").run()
    await owner.get("/api/orders").expect(401)
    const response = await request(app).post("/api/auth/login").send({ email: OWNER.pearl, password: DEMO_PASSWORD }).expect(401)
    expect(response.body).toEqual({ error: "This company's account is suspended." })
    await other.get("/api/orders").expect(200)
  })
})
