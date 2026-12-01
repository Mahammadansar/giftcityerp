// Each company writes money, names its stages, and keeps its lists its own way.
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { todayISO } from "../src/domain.ts"
import { orderId, seed, signIn } from "./server.ts"

const restoreBoth = async () => {
  await seed()
  await restoreSample("pearl")
}
const giftCity = () => signIn("layla@giftcity.qa")
const pearl = () => signIn("dana@pearlprints.example")
const newOrder = (customerId: string) => ({ customerId, deliveryDate: "2030-01-15", items: [{ name: "Banner", qty: 1, unitPrice: 100, unitCost: 4 }] })

beforeAll(restoreBoth)

describe("what the screens receive", () => {
  it("is the signed-in company's own profile, without the catalog and its costs", async () => {
    const { body, text } = await (await pearl()).get("/api/auth/me").expect(200)
    expect(body.company).toMatchObject({ name: "Pearl Prints", currency: "USD", isSample: true, stages: { production: { label: "On press" } } })
    expect(body.company).not.toHaveProperty("catalog")
    expect(text).not.toMatch(/unitCost|Gift City|QAR/)
  })

  it("offers the company's own catalog for a new order", async () => {
    const { body } = await (await pearl()).get("/api/orders/options").expect(200)
    expect(body.catalog.map((item: { name: string }) => item.name)).toEqual(["Event banner", "Printed apron"])
  })

  it("writes messages in the company's currency and stage names", async () => {
    const owner = await pearl()
    const over = await owner.post(`/api/orders/${orderId(1)}/payments`).send({ amount: 100000, method: "Cash" }).expect(400)
    expect(over.body.error).toMatch(/^The pending balance is USD /)
    const wrong = await owner.post(`/api/orders/${orderId(3)}/advance`).send({ from: "design" }).expect(409)
    expect(wrong.body.error).toContain('"On press"')
  })
})

describe("changing settings", () => {
  beforeAll(restoreBoth)

  it("affects that company only", async () => {
    const before = (await (await giftCity()).get("/api/settings").expect(200)).body.settings
    const owner = await pearl()
    await owner.patch("/api/settings").send({ name: "Pearl Studio", vatRate: 10, paymentMethods: ["Cash", "Wallet"], orderPrefix: "PS" }).expect(200)
    expect((await (await giftCity()).get("/api/settings").expect(200)).body.settings).toEqual(before)

    const { body } = await owner.post("/api/orders").send(newOrder("c-abc")).expect(201)
    expect(body.order).toMatchObject({ id: `PS-${todayISO().slice(0, 4)}-00001`, vatRate: 10, money: { total: 110 } })
    const url = `/api/orders/${body.order.id}/payments`
    await owner.post(url).send({ amount: 1, method: "Card" }).expect(400)
    await owner.post(url).send({ amount: 1, method: "Wallet" }).expect(201)
    const theirs = await giftCity()
    await theirs.post(`/api/orders/${orderId(125)}/payments`).send({ amount: 1, method: "Wallet" }).expect(400)
  })

  it("is refused for a role that does not manage the company", async () => {
    const manager = await signIn("khalid@giftcity.qa")
    await manager.get("/api/settings").expect(403)
    await manager.patch("/api/settings").send({ name: "Mine" }).expect(403)
  })

  it("will not change the currency once money is recorded", async () => {
    const response = await (await pearl()).patch("/api/settings").send({ currency: "EUR" }).expect(400)
    expect(response.body.error).toBe("The currency cannot change after orders or payments have been recorded.")
  })

  it.each([
    [{ currency: "KWD" }, "two decimal places"],
    [{ currency: "XXQ" }, "currency code"],
    [{ timezone: "Mars/Base" }, "time zone"],
    [{ orderPrefix: "a-b" }, "capital letters"],
    [{ paymentMethods: [] }, "paymentMethods"],
    [{ tenantId: "giftcity" }, "cannot include"],
    [{ stages: { shipped: { label: "x" } } }, "cannot include"],
  ])("refuses %o", async (change, message) => {
    const response = await (await pearl()).patch("/api/settings").send(change).expect(400)
    expect(response.body.error.toLowerCase()).toContain(message.toLowerCase())
  })

  it("signs a stage override with the person who made it", async () => {
    const owner = await pearl()
    const { body } = await owner.post(`/api/orders/${orderId(1)}/override-stage`).send({ stage: "ready" }).expect(200)
    expect(body.order.qc.approvedBy).toBe("Dana Rahimi")
  })
})
