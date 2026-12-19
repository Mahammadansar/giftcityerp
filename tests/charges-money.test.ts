// A charge is a line on the total, such as printing. It is quantity times rate, and it is not a product.
import { describe, expect, it } from "vitest"
import { chargeAmount, chargeTotal, orderMoney, quoteMoney } from "../src/domain.ts"
import { item, order } from "./factories.ts"

const printing = { description: "Printing charges", qty: 100, rate: 2.5 }

describe("charges in the totals", () => {
  it("add to the sub total and the total, with no cost", () => {
    const money = orderMoney(order({ items: [item({ id: "a", qty: 10, unitPrice: 10, unitCost: 4 })], charges: [printing] }))
    expect(money).toEqual({ gross: 350, net: 350, vat: 0, total: 350, cost: 40, profit: 310 })
  })

  it("are worked out in whole fils, one line at a time", () => {
    expect(chargeAmount({ qty: 3, rate: 0.1 })).toBe(0.3)
    expect(chargeTotal([{ qty: 3, rate: 0.1 }, { qty: 7, rate: 0.1 }])).toBe(1)
  })

  it("take VAT and the discount like any other line", () => {
    const money = orderMoney(order({ items: [item({ id: "a", qty: 10, unitPrice: 10 })], charges: [printing], discount: 50, vatRate: 5 }))
    expect(money).toMatchObject({ gross: 350, net: 300, vat: 15, total: 315 })
  })

  it("leave an order without charges exactly as it was", () => {
    const lines = [item({ id: "a", qty: 10, unitPrice: 10, unitCost: 4 }), item({ id: "b", qty: 2, unitPrice: 50, unitCost: 20 })]
    expect(orderMoney(order({ items: lines, charges: [] }))).toEqual({ gross: 200, net: 200, vat: 0, total: 200, cost: 80, profit: 120 })
  })

  it("make a quotation total the same as its order total", () => {
    const lines = [item({ id: "a", qty: 4, unitPrice: 25 })]
    const quote = { items: lines, charges: [printing], discount: 10, vatRate: 5 }
    expect(quoteMoney(quote)).toEqual(orderMoney(order(quote)))
  })
})
