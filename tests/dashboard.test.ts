// The dashboard's numbers, worked out on a small company whose figures can be checked by hand.
import { describe, expect, it } from "vitest"
import { dashboardFor } from "../server/dashboard.ts"
import { seedDb } from "../src/data/seed.ts"
import { pendingOf } from "../src/domain.ts"
import { PERMISSION_KEYS, type PermissionKey } from "../src/shared/permissions.ts"
import type { Db, Order, OrderStage, Payment, Quotation, StockItem, User } from "../src/types.ts"

// 22:30 UTC on the 17th is 01:30 on the 18th in Qatar, so the company's day has already turned.
const NOW = new Date("2026-12-17T22:30:00Z")

const base = seedDb()
const line = (qty: number, unitPrice: number, productId?: string) => ({ ...base.orders[0]!.items[0]!, id: `li-${qty}-${unitPrice}-${productId ?? "x"}`, productId, qty, unitPrice, unitCost: 1 })
function order(id: string, over: Partial<Order>): Order {
  return { ...base.orders[0]!, id, discount: 0, vatRate: 0, cancelledAt: undefined, deliveredOn: "", items: [line(1, 100)], ...over }
}
const payment = (id: string, orderId: string, amount: number, date: string, method: string, voided = false): Payment => ({ ...base.payments[0]!, id, orderId, amount, date, method, voidedAt: voided ? "2026-12-18" : undefined })
const quote = (id: string, status: Quotation["status"], validUntil: string): Quotation => ({ ...base.quotations[0]!, id, status, validUntil })
const stock = (id: string, over: Partial<StockItem>): StockItem => ({ ...base.stocks[0]!, id, name: id, unit: "pcs", onHandEstimated: false, reorderLevel: 10, ...over })

// A: open, 1,100 ordered, 400 paid today and 100 paid and then voided.   B: open, late by 17 days, nothing paid.
// C: delivered on time this month, paid.   D: delivered late in October, paid.   E: delivered with no date, nothing paid.
// F: cancelled, and so counted nowhere.
const orders: Order[] = [
  order("A", { customerId: "c-abc", salespersonId: "u-sales", createdAt: "2026-12-10", deliveryDate: "2026-12-20", stage: "production", items: [line(11, 100)] }),
  order("B", { customerId: "c-qa", salespersonId: "u-exec", createdAt: "2026-11-01", deliveryDate: "2026-12-01", stage: "design", items: [line(5, 100, "p-test")] }),
  order("C", { customerId: "c-abc", salespersonId: "u-sales", createdAt: "2026-11-20", deliveryDate: "2026-12-05", stage: "delivered", deliveredOn: "2026-12-04", items: [line(3, 100)] }),
  order("D", { customerId: "c-abc", salespersonId: "u-exec", createdAt: "2026-10-01", deliveryDate: "2026-10-10", stage: "delivered", deliveredOn: "2026-10-12", items: [line(2, 100)] }),
  order("E", { customerId: "c-qa", salespersonId: "u-exec", createdAt: "2026-09-01", deliveryDate: "2026-09-10", stage: "delivered", deliveredOn: "", items: [line(1, 100)] }),
  order("F", { customerId: "c-qa", salespersonId: "u-exec", createdAt: "2026-12-01", deliveryDate: "2026-12-30", stage: "confirmed", cancelledAt: "2026-12-02", items: [line(99, 100)] }),
]
const db: Db = {
  ...base,
  settings: { ...base.settings, timezone: "Asia/Qatar" },
  orders,
  payments: [
    payment("p1", "A", 400, "2026-12-18", "Cash"),
    payment("p2", "A", 100, "2026-12-18", "Card", true),
    payment("p3", "C", 300, "2026-12-05", "Card"),
    payment("p4", "D", 200, "2026-10-12", "Cash"),
  ],
  quotations: [
    quote("Q1", "draft", "2027-01-30"),
    quote("Q2", "sent", "2027-01-30"),
    quote("Q3", "sent", "2026-12-01"),
    quote("Q4", "converted", "2026-12-30"),
    quote("Q5", "rejected", "2026-12-30"),
  ],
  // B's line takes 2 of material s1 per unit, so it needs 10 and only 5 are on hand.
  products: [{ ...base.products[0]!, id: "p-test", materials: [{ stockId: "s1", qty: 2 }] }],
  stocks: [stock("s1", { onHand: 5, onHandEstimated: true }), stock("s2", { onHand: 50 }), stock("s3", { onHand: 10, reorderLevel: 10 })],
  reservations: [],
}

const grants = (keys: PermissionKey[] = [...PERMISSION_KEYS]) => Object.fromEntries(keys.map((key) => [key, "all"])) as User["grants"]
const person = (keys?: PermissionKey[]): User => ({ ...base.users[0]!, id: "u-test", kind: "staff", grants: grants(keys) })
const view = (keys?: PermissionKey[]) => dashboardFor(db, person(keys), NOW)

describe("the numbers", () => {
  it("takes today from the company's time zone, not the server's", () => {
    expect(view().today).toBe("2026-12-18")
    expect(view().generatedAt).toBe(NOW.toISOString())
  })

  it("counts open, late, and delivered this month, and leaves a cancelled order out of everything", () => {
    const { orders: shown } = view()
    expect(shown).toMatchObject({ open: 2, late: 1, deliveredThisMonth: 1 })
    expect(shown!.byStage.find((entry) => entry.stage === "production")!.count).toBe(1)
    expect(shown!.byStage.find((entry) => entry.stage === "design")!.count).toBe(1)
    expect(shown!.byStage.some((entry) => entry.stage === ("delivered" as OrderStage))).toBe(false)
    expect(shown!.byStage.reduce((sum, entry) => sum + entry.count, 0)).toBe(2)
  })

  it("lists the late orders with how late they are", () => {
    expect(view().orders!.lateOrders).toEqual([{ id: "B", customer: "Qatar Airways Corporate", deliveryDate: "2026-12-01", daysLate: 17, stage: "design" }])
  })

  it("counts orders created in each of the last twelve months", () => {
    const { created } = view().orders!
    expect(created).toHaveLength(12)
    expect(created[0]!.month).toBe("2026-01")
    expect(created.at(-1)!.month).toBe("2026-12")
    expect(created.filter((entry) => entry.count).map((entry) => [entry.month, entry.count])).toEqual([["2026-09", 1], ["2026-10", 1], ["2026-11", 2], ["2026-12", 1]])
  })

  it("works out the on time rate, and says how many delivered orders had no date to judge by", () => {
    expect(view().orders!.onTime).toEqual({ onTime: 1, late: 1, rate: 50, leftOut: 1 })
  })

  it("adds up what was collected, leaving out a voided payment", () => {
    const { collected } = view()
    expect(collected).toMatchObject({ today: 400, month: 700 })
    expect(collected!.last30).toHaveLength(30)
    expect(collected!.last30[0]!.date).toBe("2026-11-19")
    expect(collected!.last30.at(-1)).toEqual({ date: "2026-12-18", amount: 400 })
    expect(collected!.last30.find((day) => day.date === "2026-12-05")!.amount).toBe(300)
    expect(collected!.months.filter((entry) => entry.amount).map((entry) => [entry.month, entry.amount])).toEqual([["2026-10", 200], ["2026-12", 700]])
    expect(collected!.byMethod).toEqual([{ method: "Cash", amount: 600 }, { method: "Card", amount: 300 }])
  })

  it("works out what is owed, who owes most, and how old it is", () => {
    const { dues } = view()
    expect(dues!.owed).toBe(1300)
    expect(dues!.whoOwesMost).toEqual([
      { customerId: "c-abc", name: "ABC Trading Company", owed: 700 },
      { customerId: "c-qa", name: "Qatar Airways Corporate", owed: 600 },
    ])
    expect(dues!.ageing).toEqual([
      { label: "0–30 days", amount: 700, orders: 1 },
      { label: "31–60 days", amount: 500, orders: 1 },
      { label: "61–90 days", amount: 0, orders: 0 },
      { label: "Over 90 days", amount: 100, orders: 1 },
    ])
  })

  it("ranks customers and salespeople by what they sold in the last twelve months", () => {
    const { sales } = view()
    expect(sales!.topCustomers).toEqual([
      { customerId: "c-abc", name: "ABC Trading Company", value: 1600, orders: 3 },
      { customerId: "c-qa", name: "Qatar Airways Corporate", value: 600, orders: 2 },
    ])
    expect(sales!.salespeople.map((entry) => [entry.userId, entry.value, entry.orders])).toEqual([["u-sales", 1400, 2], ["u-exec", 800, 3]])
  })

  it("shows the quotations as they stand today, with an expired one apart, and the conversion rate", () => {
    expect(view().quotations).toEqual({
      waiting: 1,
      funnel: [
        { status: "draft", count: 1 },
        { status: "sent", count: 1 },
        { status: "approved", count: 0 },
        { status: "converted", count: 1 },
        { status: "rejected", count: 1 },
        { status: "expired", count: 1 },
      ],
      conversionRate: 25,
    })
  })

  it("lists the materials that are short and those at or below their reorder level", () => {
    const { stock: shown } = view()
    expect(shown!.short).toEqual([{ id: "s1", name: "s1", unit: "pcs", short: 5, onHand: 5, onHandEstimated: true }])
    expect(shown!.low.map((entry) => entry.id)).toEqual(["s1", "s3"])
  })

  it("has empty answers, not errors, for a company with no records", () => {
    const empty = dashboardFor({ ...db, orders: [], payments: [], quotations: [], stocks: [], products: [] }, person(), NOW)
    expect(empty.orders).toMatchObject({ open: 0, late: 0, deliveredThisMonth: 0, onTime: { rate: null, leftOut: 0 }, lateOrders: [] })
    expect(empty.collected).toMatchObject({ today: 0, month: 0, byMethod: [] })
    expect(empty.dues).toMatchObject({ owed: 0, whoOwesMost: [] })
    expect(empty.sales).toEqual({ topCustomers: [], salespeople: [] })
    expect(empty.quotations).toMatchObject({ waiting: 0, conversionRate: null })
    expect(empty.stock).toEqual({ short: [], low: [] })
  })
})

describe("what each permission lets the answer carry", () => {
  const ORDERS: PermissionKey[] = ["orders.view"]
  const has = (keys: PermissionKey[]) => Object.keys(view(keys)).filter((key) => !["generatedAt", "today"].includes(key)).sort()

  it("gives nothing without any permission", () => expect(has([])).toEqual([]))
  it("gives only order counts to someone who may see orders", () => expect(has(ORDERS)).toEqual(["orders"]))
  it("needs both prices and payments for collected money and dues", () => {
    expect(has([...ORDERS, "prices.view"])).toEqual(["orders", "sales"])
    expect(has([...ORDERS, "payments.view"])).toEqual(["orders"])
    expect(has([...ORDERS, "prices.view", "payments.view"])).toEqual(["collected", "dues", "orders", "sales"])
  })
  it("gives quotation and stock parts to their own permissions", () => {
    expect(has(["quotations.view"])).toEqual(["quotations"])
    expect(has(["stock.view"])).toEqual(["stock"])
  })
  it("carries no amount anywhere without prices.view", () => {
    const text = JSON.stringify(view([...ORDERS, "payments.view", "quotations.view", "stock.view"]))
    expect(text).not.toMatch(/amount|owed|value|collected|dues|sales/i)
  })
})

describe("what is owed, worked out from the payments grouped by order", () => {
  // The rule for one order, kept in the domain: the total, less what was received, never below nothing.
  const byTheRule = (books: Db) => {
    const owing = books.orders.filter((entry) => !entry.cancelledAt).map((entry) => ({ entry, fils: Math.round(pendingOf(books, entry) * 100) })).filter((row) => row.fils > 0)
    return { owed: owing.reduce((sum, row) => sum + row.fils, 0) / 100, orders: owing.length }
  }
  const asked = (books: Db) => dashboardFor(books, person(), NOW).dues!

  it("gives the same total and the same count of orders as the rule for one order, on the hand built company", () => {
    const rule = byTheRule(db)
    expect(rule).toEqual({ owed: 1300, orders: 3 })
    expect(asked(db).owed).toBe(rule.owed)
    expect(asked(db).ageing.reduce((sum, row) => sum + row.orders, 0)).toBe(rule.orders)
    expect(asked(db).ageing.reduce((sum, row) => sum + row.amount, 0)).toBe(rule.owed)
  })

  // G: 1,000 with three payments and one voided.   H: paid 150 on 100, so nothing is owed.
  // I: 3 x 33.33 = 99.99 with two payments of 33.33 and a voided one, so 33.33 is owed.
  const more: Db = {
    ...db,
    orders: [
      ...db.orders,
      order("G", { customerId: "c-af", salespersonId: "u-sales", createdAt: "2026-12-12", deliveryDate: "2026-12-28", stage: "packing", items: [line(10, 100)] }),
      order("H", { customerId: "c-af", salespersonId: "u-sales", createdAt: "2026-12-12", deliveryDate: "2026-12-28", stage: "packing", items: [line(1, 100)] }),
      order("I", { customerId: "c-qe", salespersonId: "u-sales", createdAt: "2026-12-12", deliveryDate: "2026-12-28", stage: "packing", items: [line(3, 33.33)] }),
    ],
    payments: [
      ...db.payments,
      payment("g1", "G", 300, "2026-12-13", "Cash"),
      payment("g2", "G", 250.5, "2026-12-14", "Card"),
      payment("g3", "G", 100, "2026-12-15", "Cash", true),
      payment("g4", "G", 199.99, "2026-12-16", "Cash"),
      payment("h1", "H", 150, "2026-12-13", "Cash"),
      payment("i1", "I", 33.33, "2026-12-13", "Cash"),
      payment("i2", "I", 33.33, "2026-12-14", "Cash"),
      payment("i3", "I", 33.33, "2026-12-15", "Cash", true),
    ],
  }

  it("gives the same numbers as the rule for one order when several payments, a voided one, an overpayment and cents are in play", () => {
    const rule = byTheRule(more)
    // G owes 1,000 - 750.49 = 249.51.  H owes nothing.  I owes 33.33.  The earlier 1,300 is unchanged.
    expect(rule.owed).toBe(1300 + 249.51 + 33.33)
    expect(rule.orders).toBe(5)
    const dues = asked(more)
    expect(dues.owed).toBe(rule.owed)
    expect(dues.ageing.reduce((sum, row) => sum + row.orders, 0)).toBe(rule.orders)
    expect(dues.ageing.reduce((sum, row) => sum + row.amount, 0)).toBeCloseTo(rule.owed, 2)
    expect(dues.whoOwesMost.find((row) => row.customerId === "c-af")).toMatchObject({ owed: 249.51 })
    expect(dues.whoOwesMost.find((row) => row.customerId === "c-qe")).toMatchObject({ owed: 33.33 })
  })

  it("leaves a payment on a cancelled order out, as the rule does", () => {
    const cancelled: Db = { ...more, payments: [...more.payments, payment("f1", "F", 50, "2026-12-13", "Cash")] }
    expect(asked(cancelled).owed).toBe(byTheRule(cancelled).owed)
  })
})
