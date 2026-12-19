// A production manager asks the store to buy a material. The rules and the saving are here, and the routes only
// read the request and answer. A request never carries a price. Whether it has been received is read from the
// purchase it was ordered on, so receiving or cancelling a purchase needs no knowledge of requests.
import { todayISO, uid } from "../../src/domain.ts"
import type { MaterialRequest, MaterialRequestsView, MaterialRequestStatus } from "../../src/shared/api.ts"
import { can } from "../../src/shared/permissions.ts"
import type { User } from "../../src/types.ts"
import { Problem } from "../validate.ts"
import { saveActivity } from "./books.ts"
import { documentNumber } from "./invoices.ts"
import { loadSettings } from "./settings.ts"
import type { Row } from "./driver.ts"
import type { TenantData } from "./tenant.ts"

const PREFIX = "MR"

/** What a person decided, and what the purchase has since done. A cancelled purchase puts the request back. */
function statusOf(row: Row, purchase: Row | undefined): MaterialRequestStatus {
  if (row.status !== "ordered") return row.status
  if (purchase?.status === "received") return "received"
  if (!purchase || purchase.status === "cancelled") return "requested"
  return "ordered"
}

const isOpen = (status: MaterialRequestStatus) => status === "requested" || status === "ordered"

async function load(data: TenantData): Promise<MaterialRequest[]> {
  const [rows, stocks, users, purchases] = await Promise.all([
    data.find("material_requests", {}, ["requested_at desc", "id desc"]),
    data.find("stock_items"),
    data.find("users"),
    data.find("purchases"),
  ])
  const stock = new Map(stocks.map((row) => [row.id as string, row]))
  const names = new Map(users.map((row) => [row.id as string, row.name as string]))
  const bought = new Map(purchases.map((row) => [row.id as string, row]))
  return rows.map((row) => {
    const purchase = row.purchase_id ? bought.get(row.purchase_id) : undefined
    const status = statusOf(row, purchase)
    const item = stock.get(row.stock_id)
    return {
      id: row.id, stockId: row.stock_id, sku: item?.sku ?? "", material: item?.name ?? "", unit: item?.unit ?? "", qty: row.qty, neededBy: row.needed_by, note: row.note, status,
      requestedBy: names.get(row.requested_by) ?? "", requestedById: row.requested_by, requestedAt: row.requested_at, decidedBy: row.decided_by, declineReason: row.decline_reason,
      // A purchase that was cancelled no longer belongs to the request.
      purchaseId: status === "ordered" || status === "received" ? row.purchase_id : "",
    }
  })
}

export async function requestsView(data: TenantData): Promise<MaterialRequestsView> {
  const requests = await load(data)
  // Every material, so a request can be made for one that no open order needs yet. Names and units only.
  const materials = (await data.find("stock_items", {}, ["name"])).map((row) => ({ id: row.id as string, sku: row.sku as string, name: row.name as string, unit: row.unit as string }))
  return { requests, materials, waiting: requests.filter((request) => request.status === "requested").length }
}

async function find(data: TenantData, id: string) {
  const request = (await load(data)).find((row) => row.id === id)
  if (!request) throw new Problem(404, "Request not found.")
  return request
}

async function note(data: TenantData, user: User, id: string, message: string) {
  const settings = await loadSettings(data)
  await saveActivity(data, { id: uid("act"), at: new Date().toISOString(), actor: user.name, message, entityId: id }, user.id, settings.currency)
}

export interface NewRequest {
  stockId: string
  qty: number
  neededBy: string
  note: string
}

/** One transaction, so two people asking for the same material together make one request, and numbers are never shared. */
export function createRequest(data: TenantData, user: User, input: NewRequest) {
  return data.transaction(async () => {
    if (!can(user, "materials.request")) throw new Problem(403, "Your role cannot ask the store for materials.")
    const stock = await data.one("stock_items", { id: input.stockId })
    if (!stock) throw new Problem(400, "Choose a material from the stock list.")
    const open = (await load(data)).find((row) => row.stockId === stock.id && isOpen(row.status))
    if (open) throw new Problem(409, `${open.id} already asks for ${stock.name} and is still open.`)

    const settings = await loadSettings(data)
    const day = todayISO(new Date(), settings.timezone)
    const year = Number(day.slice(0, 4))
    const serial = ((await data.one("counters", { kind: PREFIX, year }))?.value as number | undefined ?? 0) + 1
    const id = documentNumber(PREFIX, String(year), serial, false)
    await data.upsert("counters", { kind: PREFIX, year, value: serial }, ["kind", "year"])
    await data.insert("material_requests", { id, stock_id: stock.id, qty: input.qty, needed_by: input.neededBy, note: input.note, status: "requested", requested_by: user.id, requested_at: new Date().toISOString() })
    await note(data, user, id, `Asked the store for ${input.qty} ${stock.unit} of ${stock.name}.`)
    return id
  })
}

/** Only the person who asked, and only while the store has not acted. */
export function cancelRequest(data: TenantData, user: User, id: string) {
  return data.transaction(async () => {
    const request = await find(data, id)
    if (request.requestedById !== user.id) throw new Problem(403, "Only the person who asked can cancel a request.")
    if (request.status !== "requested") throw new Problem(409, `${id} is ${request.status}, so it cannot be cancelled.`)
    await data.update("material_requests", { id }, { status: "cancelled", decided_by: user.name, decided_at: new Date().toISOString() })
    await note(data, user, id, `Cancelled the request for ${request.material}.`)
  })
}

export function declineRequest(data: TenantData, user: User, id: string, reason: string) {
  return data.transaction(async () => {
    if (!can(user, "purchases.manage")) throw new Problem(403, "Your role cannot decline requests.")
    const request = await find(data, id)
    if (request.status !== "requested") throw new Problem(409, `${id} is ${request.status}, so it cannot be declined.`)
    await data.update("material_requests", { id }, { status: "declined", decided_by: user.name, decided_at: new Date().toISOString(), decline_reason: reason })
    await note(data, user, id, `Declined the request for ${request.material}: ${reason}`)
  })
}

/** Checks the request can be ordered now. Call it inside the transaction that raises the purchase. */
export async function requestToOrder(data: TenantData, id: string) {
  const request = await find(data, id)
  if (request.status !== "requested") throw new Problem(409, `${id} is ${request.status}, so a purchase cannot be raised from it.`)
  return request
}

/** Links the request to the purchase raised for it. */
export async function markOrdered(data: TenantData, user: User, request: MaterialRequest, purchaseId: string) {
  await data.update("material_requests", { id: request.id }, { status: "ordered", decided_by: user.name, decided_at: new Date().toISOString(), purchase_id: purchaseId })
  await note(data, user, request.id, `Raised ${purchaseId} for ${request.material}.`)
}
