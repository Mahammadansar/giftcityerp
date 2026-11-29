import { beforeAll, describe, expect, it } from "vitest"
import { orderMoney, payState, pendingOf } from "../src/domain.ts"
import { books, item, order, payment } from "./factories.ts"
import { orderId, seed, signInAs } from "./server.ts"

const twoLines = [item({ id: "a", qty: 10, unitPrice: 10, unitCost: 4 }), item({ id: "b", qty: 2, unitPrice: 50, unitCost: 20 })]

describe("order totals", () => {
  it("adds up every line for gross, total, and cost", () => {
    expect(orderMoney(order({ items: twoLines }))).toEqual({ gross: 200, net: 200, vat: 0, total: 200, cost: 80, profit: 120 })
  })

  it("takes the discount off before the total", () => {
    expect(orderMoney(order({ items: twoLines, discount: 30 }))).toMatchObject({ gross: 200, net: 170, total: 170, profit: 90 })
  })

  it("never lets a discount push the net below zero", () => {
    expect(orderMoney(order({ items: twoLines, discount: 500 }))).toMatchObject({ net: 0, total: 0 })
  })

  it("charges VAT on the discounted amount", () => {
    expect(orderMoney(order({ items: twoLines, discount: 100, vatRate: 5 }))).toMatchObject({ net: 100, vat: 5, total: 105 })
  })

  it("rounds VAT half up to a whole fils", () => {
    const one = [item({ qty: 1, unitPrice: 100.1 })]
    expect(orderMoney(order({ items: one, vatRate: 5 }))).toMatchObject({ vat: 5.01, total: 105.11 })
  })

  // Current rule: profit is total minus cost, so VAT is counted inside profit.
  it("includes VAT in profit", () => {
    expect(orderMoney(order({ items: twoLines, vatRate: 5 })).profit).toBe(130)
  })
})

describe("pay status", () => {
  const target = order({ items: twoLines }) // total 200
  const after = (...amounts: number[]) => books({ orders: [target], payments: amounts.map((amount) => payment(amount)) })

  it.each([
    { paid: [], state: "unpaid", pending: 200 },
    { paid: [50], state: "partial", pending: 150 },
    { paid: [50, 100], state: "partial", pending: 50 },
    { paid: [199], state: "partial", pending: 1 },
    // There is no tolerance: one fils short is still owed.
    { paid: [199.5], state: "partial", pending: 0.5 },
    { paid: [199.99], state: "partial", pending: 0.01 },
    { paid: [200], state: "paid", pending: 0 },
    { paid: [250], state: "paid", pending: 0 },
  ])("paid $paid is $state", ({ paid, state, pending }) => {
    expect(payState(after(...paid), target)).toBe(state)
    expect(pendingOf(after(...paid), target)).toBe(pending)
  })

  it("adds small payments without losing a fraction", () => {
    const small = order({ items: [item({ qty: 1, unitPrice: 0.3 })] })
    const db = books({ orders: [small], payments: [payment(0.1), payment(0.2)] })
    expect(payState(db, small)).toBe("paid")
    expect(pendingOf(db, small)).toBe(0)
  })

  it("ignores payments for other orders", () => {
    const db = books({ orders: [target], payments: [payment(200, { orderId: "T-2" })] })
    expect(payState(db, target)).toBe("unpaid")
  })
})

describe("totals through the API", () => {
  beforeAll(seed)

  it("reports the sample order", async () => {
    const sales = await signInAs("sales_manager")
    const { body } = await sales.get(`/api/orders/${orderId(125)}`).expect(200)
    expect(body.order.money).toMatchObject({ total: 15000, paid: 10000, pending: 5000 })
    expect(body.order.payStatus).toBe("partial")
  })

  it("works out discount, VAT, and pay status on the server", async () => {
    const sales = await signInAs("sales_manager")
    const created = await sales
      .post("/api/orders")
      .send({ customerId: "c-abc", deliveryDate: "2030-01-15", discount: 1.65, vatRate: 5, items: [{ name: "Metal pen", qty: 3, unitPrice: 10.55, unitCost: 4 }] })
      .expect(201)
    expect(created.body.order.money).toMatchObject({ gross: 31.65, discount: 1.65, net: 30, vat: 1.5, total: 31.5, paid: 0, pending: 31.5 })
    expect(created.body.order.payStatus).toBe("unpaid")

    const url = `/api/orders/${created.body.order.id}/payments`
    const part = await sales.post(url).send({ amount: 10.25, method: "Cash" }).expect(201)
    expect(part.body.order).toMatchObject({ payStatus: "partial", money: { paid: 10.25, pending: 21.25 } })
    const full = await sales.post(url).send({ amount: 21.25, method: "Card" }).expect(201)
    expect(full.body.order).toMatchObject({ payStatus: "paid", money: { paid: 31.5, pending: 0 } })
  })
})
