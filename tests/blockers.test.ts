import { beforeAll, describe, expect, it } from "vitest"
import { advanceBlocker, doneQc, emptyQc, QC_ITEMS, STAGES } from "../src/domain.ts"
import type { ArtworkStatus, Delivery, ItemStage, Order, OrderStage } from "../src/types.ts"
import { books, delivery, item, order } from "./factories.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

const ARTWORK = "Record the customer's artwork approval before this order can move on."
const LOCK = "Lock the approved artwork before materials are allocated."
const QC = "The supervisor still has items open on the quality checklist."
const MACHINES = "Some product lines are still on the machines."
const DRIVER = "Assign a driver before dispatch."
const PROOF = "Add proof of delivery before closing the order."
const DONE = "This order is already delivered."

function blocker(over: Partial<Order>, deliveries: Delivery[] = []) {
  const target = order(over)
  return advanceBlocker(target, books({ orders: [target], deliveries }))
}

describe("advanceBlocker", () => {
  // What a bare order at each stage is told. A new stage must be added here.
  const bare: Record<OrderStage, string> = {
    confirmed: "",
    design: ARTWORK,
    artwork_approved: LOCK,
    materials: "",
    production: "",
    qc: QC,
    packing: MACHINES,
    ready: DRIVER,
    out_for_delivery: PROOF,
    delivered: DONE,
  }
  it.each(STAGES)("bare order at %s", (stage) => {
    expect(blocker({ stage })).toBe(bare[stage])
  })

  it.each<[ArtworkStatus, string]>([["awaiting", ARTWORK], ["in_review", ARTWORK], ["approved", ""], ["locked", ""]])("design with artwork %s", (artworkStatus, expected) => {
    expect(blocker({ stage: "design", artworkStatus })).toBe(expected)
  })

  it.each<[ArtworkStatus, string]>([["awaiting", LOCK], ["in_review", LOCK], ["approved", LOCK], ["locked", ""]])("artwork_approved with artwork %s", (artworkStatus, expected) => {
    expect(blocker({ stage: "artwork_approved", artworkStatus })).toBe(expected)
  })

  it.each(QC_ITEMS.map((check) => check.key))("qc with only the %s check open", (key) => {
    expect(blocker({ stage: "qc", qc: { ...doneQc(), [key]: false } })).toBe(QC)
  })

  it("qc passes when all six checks are ticked", () => {
    expect(blocker({ stage: "qc", qc: doneQc() })).toBe("")
    expect(blocker({ stage: "qc", qc: emptyQc() })).toBe(QC)
  })

  it.each<[ItemStage, string]>([["pending", MACHINES], ["design", MACHINES], ["printing", MACHINES], ["manufacturing", MACHINES], ["qc", ""], ["packing", ""], ["ready", ""]])(
    "packing with a line at %s",
    (stage, expected) => {
      // One finished line beside it: a single unfinished line is enough to block.
      expect(blocker({ stage: "packing", items: [item({ id: "a", stage: "ready" }), item({ id: "b", stage })] })).toBe(expected)
    },
  )

  it.each<[string, Delivery[], string]>([
    ["no delivery", [], DRIVER],
    ["no driver", [delivery()], DRIVER],
    ["only a finished delivery", [delivery({ driver: "Saoud", status: "delivered" })], DRIVER],
    ["another order's driver", [delivery({ driver: "Saoud", orderId: "T-2" })], DRIVER],
    ["a driver", [delivery({ driver: "Saoud" })], ""],
  ])("ready with %s", (_label, deliveries, expected) => {
    expect(blocker({ stage: "ready" }, deliveries)).toBe(expected)
  })

  it.each<[string, Delivery[], string]>([
    ["no delivery", [], PROOF],
    ["no proof", [delivery({ status: "out" })], PROOF],
    ["only a photo", [delivery({ status: "out", proofPhoto: "data:image/png;base64,AA==" })], PROOF],
    ["a proof note", [delivery({ status: "out", proofNote: "Left at reception" })], ""],
    ["a signature", [delivery({ status: "out", signature: "Omar" })], ""],
  ])("out_for_delivery with %s", (_label, deliveries, expected) => {
    expect(blocker({ stage: "out_for_delivery" }, deliveries)).toBe(expected)
  })
})

describe("blockers through the API", () => {
  beforeAll(seed)

  it.each([
    { n: 122, stage: "design", message: ARTWORK },
    { n: 132, stage: "artwork_approved", message: LOCK },
    { n: 123, stage: "qc", message: QC },
    { n: 121, stage: "ready", message: DRIVER },
    { n: 127, stage: "out_for_delivery", message: PROOF },
    { n: 101, stage: "delivered", message: DONE },
  ])("refuses to advance a blocked order at $stage and leaves it there", async ({ n, stage, message }) => {
    const ceo = await signInAs("ceo")
    const response = await ceo.post(`/api/orders/${orderId(n)}/advance`).expect(409)
    expect(response.body.error).toBe(message)
    expect(sql.prepare("SELECT stage FROM orders WHERE id = ?").get(orderId(n))).toEqual({ stage })
  })

  it("moves the order once the blocker is cleared", async () => {
    const ceo = await signInAs("ceo")
    await ceo.patch(`/api/orders/${orderId(122)}`).send({ artworkStatus: "approved" }).expect(200)
    const response = await ceo.post(`/api/orders/${orderId(122)}/advance`).expect(200)
    expect(response.body.order.stage).toBe("artwork_approved")
  })
})
