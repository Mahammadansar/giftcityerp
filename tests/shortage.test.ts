// Who gets scarce material first: goods already made, then the order due soonest.
import { describe, expect, it } from "vitest"
import { shortagesByLine } from "../src/domain.ts"
import type { Order, OrderStage, Reservation, StockItem } from "../src/types.ts"

const stock = { id: "s1", name: "Mug blank", unit: "pcs", onHand: 100 } as StockItem
const order = (id: string, stage: OrderStage, deliveryDate: string) => ({ id, stage, deliveryDate, items: [{ id: `${id}-1` }] }) as Order
const hold = (id: string): Reservation => ({ orderId: id, itemId: `${id}-1`, stockId: "s1", qty: 60, status: "held" })

const short = (orders: Order[]) => [...shortagesByLine({ orders, stocks: [stock], reservations: orders.map((row) => hold(row.id)) })].map(([item]) => item)

describe("shortages", () => {
  it("fall on orders before quality check, even when they are due sooner than orders at quality check or later", () => {
    expect(short([order("early", "design", "2030-01-01"), order("late", "packing", "2030-02-01")])).toEqual(["early-1"])
  })

  it("fall on the later delivery when both orders are on the same side of quality check", () => {
    expect(short([order("late", "design", "2030-02-01"), order("early", "design", "2030-01-01")])).toEqual(["late-1"])
  })

  it("leave everyone covered when there is enough", () => {
    expect(short([order("one", "design", "2030-01-01")])).toEqual([])
  })
})
