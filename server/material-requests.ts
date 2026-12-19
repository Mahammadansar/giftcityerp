// Requests for the store to buy a material. The rules are in data/material-requests.ts. Nothing here carries
// a price, so the production manager never sees a cost through it. Raising the purchase still needs cost.view.
import express, { Router } from "express"
import { addPurchase } from "../src/mutations.ts"
import type { MaterialRequestsView } from "../src/shared/api.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { apply, changeBooks } from "./change.ts"
import { cancelRequest, createRequest, declineRequest, markOrdered, requestsView, requestToOrder } from "./data/material-requests.ts"
import { readPurchase } from "./stock.ts"
import { date, object, Problem, required, text, wholeNumber } from "./validate.ts"

export const materialRequestRoutes = Router()
materialRequestRoutes.use(express.json({ limit: "50kb" }))

// The production side asks and the store answers, so either may look.
materialRequestRoutes.get("/", requirePermission(["production.materials", "purchases.manage"], "Your role cannot open material requests."), async (_req, res) => {
  res.json(await requestsView(currentData(res)))
})

materialRequestRoutes.post("/", requirePermission("materials.request", "Your role cannot ask the store for materials."), async (req, res) => {
  const input = object(req.body, "The request", ["stockId", "qty", "neededBy", "note"])
  const data = currentData(res)
  await createRequest(data, currentUser(res), {
    stockId: required(input.stockId, "Material", 100, "Choose a material."),
    qty: wholeNumber(input.qty, "Quantity", 100_000_000),
    neededBy: input.neededBy === undefined || input.neededBy === "" ? "" : date(input.neededBy, "Needed-by date"),
    note: text(input.note ?? "", "Note", 500).trim(),
  })
  res.status(201).json(await requestsView(data))
})

materialRequestRoutes.post("/:id/cancel", requirePermission("materials.request", "Your role cannot cancel requests."), async (req, res) => {
  const data = currentData(res)
  await cancelRequest(data, currentUser(res), String(req.params.id))
  res.json(await requestsView(data))
})

const needsStore = requirePermission("purchases.manage", "Your role cannot answer material requests.")

materialRequestRoutes.post("/:id/decline", needsStore, async (req, res) => {
  const input = object(req.body, "The answer", ["reason"])
  const data = currentData(res)
  await declineRequest(data, currentUser(res), String(req.params.id), required(input.reason, "Reason", 300, "Say why the request is declined."))
  res.json(await requestsView(data))
})

// The purchase is the same one the Purchases tab raises. The request and the purchase are saved together or not at all.
materialRequestRoutes.post("/:id/order", needsStore, requirePermission("cost.view", "Raising a purchase needs permission to see costs."), async (req, res) => {
  const id = String(req.params.id)
  const purchase = readPurchase(req.body)
  const data = currentData(res)
  const user = currentUser(res)
  const answer = await data.transaction(async (): Promise<{ requests: MaterialRequestsView; purchaseId: string }> => {
    const request = await requestToOrder(data, id)
    if (!purchase.lines.some((line) => line.stockId === request.stockId)) throw new Problem(400, `The purchase must include ${request.material}.`)
    const known = new Set((await data.find("purchases")).map((row) => row.id as string))
    const purchaseId = await changeBooks(res, (db) => apply(addPurchase(db, user, purchase)), async (saved) => saved.purchases.find((row) => !known.has(row.id))!.id)
    await markOrdered(data, user, request, purchaseId)
    return { requests: await requestsView(data), purchaseId }
  })
  res.status(201).json(answer)
})
