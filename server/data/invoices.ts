// The invoice number of an order. It is given the first time the invoice is opened and never changes after that.
import { todayISO, uid } from "../../src/domain.ts"
import type { CompanySettings } from "../../src/shared/settings.ts"
import type { User } from "../../src/types.ts"
import { saveActivity } from "./books.ts"
import type { TenantData } from "./tenant.ts"

/** INV-26-00001, or INV-2026-00001 for a company that shows the whole year. */
export const documentNumber = (prefix: string, year: string, serial: number, shortYear: boolean) => `${prefix}-${shortYear ? year.slice(2) : year}-${String(serial).padStart(5, "0")}`

export interface IssuedInvoice {
  number: string
  date: string
}

/**
 * The order's invoice number and date, given now if it has none. Everything happens in one transaction, so two
 * people opening the same invoice together get the same number, and two orders never share one. The company's
 * counter for the prefix and year is the same one that numbers its other documents, so a number is not reused.
 * Returns null for an order that is cancelled before it was ever numbered, or that does not exist.
 */
export function issueInvoice(data: TenantData, orderId: string, settings: CompanySettings, actor: User): Promise<IssuedInvoice | null> {
  return data.transaction(async () => {
    const order = await data.one("orders", { id: orderId })
    if (!order) return null
    if (order.invoice_no) return { number: order.invoice_no as string, date: order.invoice_date as string }
    if (order.cancelled_at) return null

    const date = todayISO(new Date(), settings.timezone)
    const year = date.slice(0, 4)
    const kind = settings.invoicePrefix
    const serial = ((await data.one("counters", { kind, year: Number(year) }))?.value as number | undefined ?? 0) + 1
    const number = documentNumber(kind, year, serial, settings.shortYear)
    await data.upsert("counters", { kind, year: Number(year), value: serial }, ["kind", "year"])
    await data.update("orders", { id: orderId }, { invoice_no: number, invoice_date: date })
    await saveActivity(data, { id: uid("act"), at: new Date().toISOString(), actor: actor.name, message: `Invoice ${number} issued`, entityId: orderId }, actor.id, settings.currency)
    return { number, date }
  })
}
