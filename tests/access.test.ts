import { beforeAll, describe, expect, it } from "vitest"
import { DEMO_USERS } from "../src/data/demo.ts"
import { canSeeMoney, canSeePrices } from "../src/shared/permissions.ts"
import { orderId, seed, signIn, signInAs, sql } from "./server.ts"

const stageOf = (id: string) => (sql.prepare("SELECT stage FROM orders WHERE id = ?").get(id) as { stage: string }).stage
const paymentCount = () => (sql.prepare("SELECT COUNT(*) AS n FROM payments").get() as { n: number }).n

beforeAll(seed)

describe("a sales executive", () => {
  const theirs = orderId(122) // sold by u-sales

  it("lists only their own orders", async () => {
    const exec = await signInAs("sales_executive")
    const { body } = await exec.get("/api/orders").expect(200)
    expect(body.orders.length).toBeGreaterThan(0)
    expect(new Set(body.orders.map((order: { salespersonId: string }) => order.salespersonId))).toEqual(new Set(["u-exec"]))
  })

  it("cannot read or change another person's order", async () => {
    const exec = await signInAs("sales_executive")
    const before = { stage: stageOf(theirs), payments: paymentCount() }
    for (const attempt of [
      exec.get(`/api/orders/${theirs}`),
      exec.patch(`/api/orders/${theirs}`).send({ artworkStatus: "approved" }),
      exec.post(`/api/orders/${theirs}/advance`),
      exec.post(`/api/orders/${theirs}/payments`).send({ amount: 1, method: "Cash" }),
    ]) {
      const response = await attempt.expect(404)
      expect(response.body).toEqual({ error: "Order not found." })
    }
    expect({ stage: stageOf(theirs), payments: paymentCount() }).toEqual(before)
  })
})

describe("a customer", () => {
  it.each([
    { email: "faisal@abctrading.qa", own: "c-abc", other: orderId(122) },
    { email: "sara@katara.net", own: "c-kat", other: orderId(125) },
  ])("$email sees only company $own", async ({ email, own, other }) => {
    const customer = await signIn(email)
    const { body } = await customer.get("/api/orders").expect(200)
    expect(body.orders.length).toBeGreaterThan(0)
    expect(new Set(body.orders.map((order: { customerId: string }) => order.customerId))).toEqual(new Set([own]))
    await customer.get(`/api/orders/${other}`).expect(404)
    await customer.patch(`/api/orders/${other}`).send({ artworkStatus: "approved" }).expect(404)
  })

  it("cannot search their way to another company's order", async () => {
    const customer = await signIn("faisal@abctrading.qa")
    const { body } = await customer.get(`/api/orders?search=${orderId(122)}`).expect(200)
    expect(body.orders).toEqual([])
  })
})

describe("stage override", () => {
  const target = orderId(131)

  it.each(["designer", "sales_manager", "sales_executive", "accountant", "production_manager", "production_staff", "delivery", "store_manager", "customer"] as const)(
    "is refused for %s",
    async (role) => {
      const user = await signInAs(role)
      const response = await user.post(`/api/orders/${target}/override-stage`).send({ stage: "delivered" }).expect(403)
      expect(response.body.error).toBe("Only the owner or admin can jump a stage.")
      expect(stageOf(target)).toBe("confirmed")
    },
  )

  it.each([{ role: "ceo", stage: "qc" }, { role: "admin", stage: "packing" }] as const)("is allowed for $role", async ({ role, stage }) => {
    const user = await signInAs(role)
    await user.post(`/api/orders/${target}/override-stage`).send({ stage }).expect(200)
    expect(stageOf(target)).toBe(stage)
  })
})

// GC-…-00125 belongs to Faisal's company, so every role below can open it.
const COST = /"(unitCost|cost|profit)"\s*:/
const SELLING = /"(unitPrice|money|total|paid|pending|payStatus|discount|vatRate|amount)"\s*:|QAR/
const roles = [...new Set(DEMO_USERS.map((user) => user.role))]
const withoutCost = roles.filter((role) => !canSeePrices(role))

describe("price access", () => {
  const shared = orderId(125)

  it("covers every role", () => {
    expect(roles).toHaveLength(11)
    expect(withoutCost.sort()).toEqual(["customer", "delivery", "designer", "production_staff"])
  })

  it.each(withoutCost)("%s never receives cost or profit", async (role) => {
    const user = await signInAs(role)
    const responses = [await user.get("/api/orders").expect(200), await user.get(`/api/orders/${shared}`).expect(200)]
    // A change answers with the order, so check one for each role that can make it.
    if (role === "designer" || role === "production_staff") {
      // Designers may only hand a line back to design.
      const line = responses[1]!.body.order.items[0]
      responses.push(await user.patch(`/api/orders/${shared}`).send({ items: [{ id: line.id, stage: role === "designer" ? "design" : "qc" }] }))
    }
    if (role === "delivery") responses.push(await user.patch(`/api/orders/${orderId(121)}`).send({ delivery: { driver: "Saoud" } }))
    if (role === "customer") {
      const sara = await signIn("sara@katara.net")
      responses.push(await sara.patch(`/api/orders/${orderId(122)}`).send({ artworkStatus: "approved" }))
    }
    for (const response of responses) {
      expect(response.status, response.text).toBe(200)
      expect(response.text).not.toMatch(COST)
      if (!canSeeMoney(role)) expect(response.text).not.toMatch(SELLING)
    }
  })

  it.each(roles.filter(canSeePrices))("%s receives unit cost", async (role) => {
    const user = await signInAs(role)
    const response = await user.get(`/api/orders/${shared}`).expect(200)
    expect(response.body.order.items[0].unitCost).toBe(8)
  })

  it("still shows a customer their own prices", async () => {
    const customer = await signInAs("customer")
    const { body } = await customer.get(`/api/orders/${shared}`).expect(200)
    expect(body.order.items[0].unitPrice).toBe(18)
    expect(body.order.money.total).toBe(15000)
  })
})
