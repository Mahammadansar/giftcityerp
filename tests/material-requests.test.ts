// Material requests: the production manager asks the store to buy a material, and the store orders or declines.
import { beforeEach, describe, expect, it } from "vitest"
import type { MaterialRequest, MaterialRequestsView, StockView } from "../src/shared/api.ts"
import type { Role } from "../src/types.ts"
import { seed, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const year = new Date().getFullYear()
const NO = (n: number) => `MR-${year}-${String(n).padStart(5, "0")}`
const ask = { stockId: "stk-pen", qty: 300, neededBy: "2099-01-31", note: "For the pen orders" }
const buy = (stockId = "stk-pen", qty = 300) => ({ supplierId: "s-print", expectedOn: "2099-01-20", note: "", lines: [{ stockId, qty, unitCost: 4 }] })

let production: Agent
let store: Agent
beforeEach(async () => {
  await seed()
  production = await signInAs("production_manager")
  store = await signInAs("store_manager")
})

const requests = async (agent: Agent) => (await agent.get("/api/material-requests").expect(200)).body as MaterialRequestsView
const one = async (agent: Agent, id: string) => (await requests(agent)).requests.find((row) => row.id === id) as MaterialRequest
const stock = async () => (await store.get("/api/stock").expect(200)).body as StockView
const purchaseCount = () => (sql.prepare("SELECT COUNT(*) AS n FROM purchases").get() as { n: number }).n

async function raise(body: object = ask) {
  return (await production.post("/api/material-requests").send(body).expect(201)).body as MaterialRequestsView
}

describe("who may ask and who may look", () => {
  it.each<Role>(["production_manager", "ceo", "admin"])("%s can ask", async (role) => {
    await (await signInAs(role)).post("/api/material-requests").send(ask).expect(201)
  })

  it.each<Role>(["store_manager", "sales_manager", "sales_executive", "accountant", "designer", "production_staff", "delivery", "customer"])("%s cannot ask", async (role) => {
    await (await signInAs(role)).post("/api/material-requests").send(ask).expect(403)
  })

  it.each<Role>(["production_manager", "store_manager", "ceo", "admin"])("%s can look", async (role) => {
    await requests(await signInAs(role))
  })

  it.each<Role>(["designer", "production_staff", "delivery", "customer", "sales_manager", "accountant"])("%s cannot look", async (role) => {
    await (await signInAs(role)).get("/api/material-requests").expect(403)
  })

  it("needs a signed in person", async () => {
    const { default: request } = await import("supertest")
    const { app } = await import("./server.ts")
    await request(app).get("/api/material-requests").expect(401)
    await request(app).post("/api/material-requests").send(ask).expect(401)
  })
})

describe("asking", () => {
  it("makes a numbered request that waits for the store, and writes it in the activity", async () => {
    const view = await raise()
    expect(view.waiting).toBe(1)
    expect(view.requests[0]).toMatchObject({ id: NO(1), stockId: "stk-pen", material: "Metal pen barrel", qty: 300, neededBy: "2099-01-31", note: "For the pen orders", status: "requested" })
    expect(view.requests[0]!.requestedBy).not.toBe("")
    expect(sql.prepare("SELECT message FROM activities WHERE entity_id = ?").all(NO(1))).toEqual([{ message: "Asked the store for 300 pcs of Metal pen barrel." }])
    const second = await raise({ ...ask, stockId: "stk-mug" })
    expect(second.requests.map((row) => row.id)).toEqual([NO(2), NO(1)])
  })

  it("accepts a request with no date and no note", async () => {
    const view = await raise({ stockId: "stk-pen", qty: 1 })
    expect(view.requests[0]).toMatchObject({ neededBy: "", note: "" })
  })

  it.each([
    ["a quantity of nothing", { ...ask, qty: 0 }],
    ["a fraction", { ...ask, qty: 1.5 }],
    ["a quantity written as text", { ...ask, qty: "5" }],
    ["a negative quantity", { ...ask, qty: -4 }],
    ["no material", { qty: 5 }],
    ["a material the company does not have", { ...ask, stockId: "stk-nothing" }],
    ["a date that is not real", { ...ask, neededBy: "2099-02-31" }],
    ["a field that does not exist", { ...ask, price: 5 }],
  ])("refuses %s", async (_name, body) => {
    await production.post("/api/material-requests").send(body).expect(400)
    expect(sql.prepare("SELECT COUNT(*) AS n FROM material_requests").get()).toEqual({ n: 0 })
  })

  it("refuses a second open request for the same material, but lets a different one through", async () => {
    await raise()
    const again = await production.post("/api/material-requests").send(ask).expect(409)
    expect(again.body.error).toContain(NO(1))
    await raise({ ...ask, stockId: "stk-mug" })
  })

  it("makes one request when two people ask for the same material together", async () => {
    const ceo = await signInAs("ceo")
    const answers = await Promise.all([production.post("/api/material-requests").send(ask), ceo.post("/api/material-requests").send(ask)])
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(sql.prepare("SELECT COUNT(*) AS n FROM material_requests").get()).toEqual({ n: 1 })
  })

  it("gives two different materials asked for together two different numbers", async () => {
    const ceo = await signInAs("ceo")
    await Promise.all([production.post("/api/material-requests").send(ask).expect(201), ceo.post("/api/material-requests").send({ ...ask, stockId: "stk-mug" }).expect(201)])
    expect((sql.prepare("SELECT id FROM material_requests ORDER BY id").all() as { id: string }[]).map((row) => row.id)).toEqual([NO(1), NO(2)])
  })

  it("never shows a price, a cost or a margin", async () => {
    await raise()
    const text = JSON.stringify((await production.get("/api/material-requests").expect(200)).body).toLowerCase()
    for (const word of ["price", "cost", "margin", "unitcost"]) expect(text).not.toContain(word)
  })
})

describe("cancelling", () => {
  it("is for the person who asked, while the store has not acted", async () => {
    await raise()
    const ceo = await signInAs("ceo")
    await ceo.post(`/api/material-requests/${NO(1)}/cancel`).expect(403)
    await store.post(`/api/material-requests/${NO(1)}/cancel`).expect(403)
    const view = (await production.post(`/api/material-requests/${NO(1)}/cancel`).expect(200)).body as MaterialRequestsView
    expect(view.requests[0]!.status).toBe("cancelled")
    expect(view.waiting).toBe(0)
    await production.post(`/api/material-requests/${NO(1)}/cancel`).expect(409)
  })

  it("lets the material be asked for again", async () => {
    await raise()
    await production.post(`/api/material-requests/${NO(1)}/cancel`).expect(200)
    await raise()
  })

  it("is refused once the request is ordered", async () => {
    await raise()
    await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(201)
    await production.post(`/api/material-requests/${NO(1)}/cancel`).expect(409)
  })

  it("says the request is missing for an unknown number", async () => {
    await production.post("/api/material-requests/MR-1999-00001/cancel").expect(404)
  })
})

describe("declining", () => {
  it("is for whoever manages purchases, and needs a reason", async () => {
    await raise()
    await production.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "No" }).expect(403)
    await store.post(`/api/material-requests/${NO(1)}/decline`).send({}).expect(400)
    await store.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "   " }).expect(400)
    const view = (await store.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "We have 400 on a pallet" }).expect(200)).body as MaterialRequestsView
    expect(view.requests[0]).toMatchObject({ status: "declined", declineReason: "We have 400 on a pallet" })
    expect(view.requests[0]!.decidedBy).not.toBe("")
  })

  it("cannot be done twice, nor after cancelling, and the production manager cannot then cancel", async () => {
    await raise()
    await store.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "No" }).expect(200)
    await store.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "No" }).expect(409)
    await production.post(`/api/material-requests/${NO(1)}/cancel`).expect(409)
  })

  it("lets the material be asked for again", async () => {
    await raise()
    await store.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "No" }).expect(200)
    await raise()
  })
})

describe("raising a purchase from a request", () => {
  it("makes the purchase and marks the request ordered, together", async () => {
    await raise()
    const before = purchaseCount()
    const answer = (await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(201)).body as { requests: MaterialRequestsView; purchaseId: string }
    expect(purchaseCount()).toBe(before + 1)
    expect(answer.requests.requests[0]).toMatchObject({ status: "ordered", purchaseId: answer.purchaseId })
    expect(answer.requests.waiting).toBe(0)
    const line = (await stock()).purchases!.find((row) => row.id === answer.purchaseId)!
    expect(line.lines).toMatchObject([{ stockId: "stk-pen", qty: 300 }])
  })

  it("is for whoever manages purchases and may see costs", async () => {
    await raise()
    const before = purchaseCount()
    await production.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(403)
    expect(purchaseCount()).toBe(before)
    expect((await one(store, NO(1))).status).toBe("requested")
  })

  it("must include the material that was asked for", async () => {
    await raise()
    const before = purchaseCount()
    const refused = await store.post(`/api/material-requests/${NO(1)}/order`).send(buy("stk-mug")).expect(400)
    expect(refused.body.error).toContain("Metal pen barrel")
    expect(purchaseCount()).toBe(before)
    expect((await one(store, NO(1))).status).toBe("requested")
  })

  it("makes no purchase when the purchase itself is refused", async () => {
    await raise()
    const before = purchaseCount()
    await store.post(`/api/material-requests/${NO(1)}/order`).send({ ...buy(), supplierId: "s-nobody" }).expect(400)
    expect(purchaseCount()).toBe(before)
    expect((await one(store, NO(1))).status).toBe("requested")
  })

  it("makes one purchase when two people raise it together, and refuses it a second time", async () => {
    await raise()
    const before = purchaseCount()
    const ceo = await signInAs("ceo")
    const answers = await Promise.all([store.post(`/api/material-requests/${NO(1)}/order`).send(buy()), ceo.post(`/api/material-requests/${NO(1)}/order`).send(buy())])
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(purchaseCount()).toBe(before + 1)
    await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(409)
    expect(purchaseCount()).toBe(before + 1)
  })

  it("is refused for a declined request", async () => {
    await raise()
    await store.post(`/api/material-requests/${NO(1)}/decline`).send({ reason: "No" }).expect(200)
    await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(409)
  })

  it("is received when the purchase has fully arrived, and still ordered while part is due", async () => {
    await raise()
    const { purchaseId } = (await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(201)).body as { purchaseId: string }
    const lineId = (await stock()).purchases!.find((row) => row.id === purchaseId)!.lines[0]!.id
    await store.post(`/api/stock/purchases/${purchaseId}/receive`).send({ lines: [{ lineId, qty: 100, from: 0 }] }).expect(200)
    expect((await one(production, NO(1))).status).toBe("ordered")
    await store.post(`/api/stock/purchases/${purchaseId}/receive`).send({ lines: [{ lineId, qty: 200, from: 100 }] }).expect(200)
    expect(await one(production, NO(1))).toMatchObject({ status: "received", purchaseId })
    // Received is an answer, not something saved.
    expect(sql.prepare("SELECT status FROM material_requests WHERE id = ?").get(NO(1))).toEqual({ status: "ordered" })
    // It is no longer open, so the material can be asked for again.
    await raise()
  })

  it("goes back to requested when the purchase is cancelled, and can be ordered again", async () => {
    await raise()
    const { purchaseId } = (await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(201)).body as { purchaseId: string }
    await store.post(`/api/stock/purchases/${purchaseId}/cancel`).expect(200)
    expect(await one(production, NO(1))).toMatchObject({ status: "requested", purchaseId: "" })
    expect((await requests(production)).waiting).toBe(1)
    // Still one open request for the material.
    await production.post("/api/material-requests").send(ask).expect(409)
    const again = (await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(201)).body as { purchaseId: string }
    expect(again.purchaseId).not.toBe(purchaseId)
    expect(await one(production, NO(1))).toMatchObject({ status: "ordered", purchaseId: again.purchaseId })
  })

  it("writes each step in the activity for the request", async () => {
    await raise()
    await store.post(`/api/material-requests/${NO(1)}/order`).send(buy()).expect(201)
    const messages = (sql.prepare("SELECT message FROM activities WHERE entity_id = ? ORDER BY seq").all(NO(1)) as { message: string }[]).map((row) => row.message)
    expect(messages).toHaveLength(2)
    expect(messages[1]).toMatch(/^Raised .+ for Metal pen barrel\.$/)
  })
})
