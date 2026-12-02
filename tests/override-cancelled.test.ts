// Cancelling is final inside the rule itself, not only in the route.
import { describe, expect, it } from "vitest"
import { overrideStage } from "../src/mutations.ts"
import type { User } from "../src/types.ts"
import { books, order } from "./factories.ts"

const owner = { id: "u-1", name: "Owner", grants: { "orders.override": "all" } } as unknown as User

describe("setting a stage directly", () => {
  it("is refused on a cancelled order", () => {
    const db = books({ orders: [order({ cancelledAt: "2030-01-05T09:00:00.000Z", cancelledBy: "Owner", cancelReason: "Customer left" })] })
    expect(overrideStage(db, owner, "T-1", "delivered")).toEqual({ error: "This order is cancelled and can no longer change." })
  })

  it("still works on an open order", () => {
    const result = overrideStage(books({ orders: [order()] }), owner, "T-1", "design")
    expect("db" in result && result.db.orders[0]!.stage).toBe("design")
  })
})
