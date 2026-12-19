import { describe, expect, it } from "vitest"
import { seedDb } from "../src/data/seed.ts"
import { collected, orderMoney, payState, pendingOf, totalReceived } from "../src/domain.ts"
import type { Db, Payment } from "../src/types.ts"

const payment = (id: string, orderId: string, amount: number, voided = false): Payment => ({
  id, orderId, amount, date: "2026-01-05", method: "Cash", note: "", recordedBy: "Test", ...(voided ? { voidedAt: "2026-01-06", voidedBy: "Test", voidReason: "Mistake" } : {}),
}) as Payment

/** The rule as it was written before the sums were kept: filter the payments of this order and add them up. */
const theLongWay = (db: Db, orderId: string) => totalReceived(db.payments.filter((row) => row.orderId === orderId))

describe("what was collected on an order", () => {
  const base = seedDb()
  const order = base.orders[0]!
  const other = base.orders[1]!
  const db: Db = {
    ...base,
    payments: [payment("p1", order.id, 300), payment("p2", order.id, 250.5), payment("p3", order.id, 199.99), payment("p4", order.id, 100, true), payment("p5", other.id, 33.33), payment("p6", other.id, 33.33), payment("p7", other.id, 33.33, true)],
  }

  it("matches adding up each order's payments one by one, for every order", () => {
    for (const row of db.orders) expect(collected(db, row.id)).toBe(theLongWay(db, row.id))
  })

  it("adds several payments on one order, in cents, and ignores a voided one", () => {
    expect(collected(db, order.id)).toBe(750.49)
    expect(collected(db, other.id)).toBe(66.66)
  })

  it("is nothing for an order with no payments or an id that does not exist", () => {
    expect(collected({ ...db, payments: [] }, order.id)).toBe(0)
    expect(collected(db, "no-such-order")).toBe(0)
  })

  it("follows a new list of payments, never the old one", () => {
    const before = collected(db, order.id)
    const voided = { ...db, payments: db.payments.map((row) => (row.id === "p1" ? payment("p1", order.id, 300, true) : row)) }
    const added = { ...db, payments: [payment("p8", order.id, 10), ...db.payments] }
    expect(collected(voided, order.id)).toBe(450.49)
    expect(collected(added, order.id)).toBe(760.49)
    expect(collected(db, order.id)).toBe(before)
  })

  it("keeps what is owed and the paid state the same as before", () => {
    for (const row of db.orders) {
      const total = orderMoney(row).total
      const paid = theLongWay(db, row.id)
      expect(pendingOf(db, row)).toBe(row.cancelledAt ? 0 : Math.max(0, Math.round(total * 100) - Math.round(paid * 100)) / 100)
      expect(payState(db, row)).toBe(paid <= 0 ? "unpaid" : paid >= total ? "paid" : "partial")
    }
  })
})
