// Opening an invoice: asks the server for it, which numbers it the first time, then prints it.
import { useState } from "react"
import { explain } from "./api.ts"
import type { InvoiceView } from "./shared/api.ts"
import { useDesk } from "./store.tsx"

/** The sheet's fonts and logo are fetched when first used, so they are waited for before the page is printed. */
async function ready() {
  await Promise.all([
    document.fonts.load("400 13px Caladea"),
    document.fonts.load("700 13px Caladea"),
    document.fonts.load('14px "Invoice Arabic"', "فاتورة"),
    ...[...document.querySelectorAll<HTMLImageElement>(".invoice-sheet img")].map((image) => image.decode().catch(() => undefined)),
  ]).catch(() => undefined)
  await document.fonts.ready
}

export function useInvoice(orderId: string) {
  const { request } = useDesk()
  const [invoice, setInvoice] = useState<InvoiceView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function print() {
    setBusy(true)
    setError("")
    try {
      const answer = await request<{ invoice: InvoiceView }>("POST", `/orders/${encodeURIComponent(orderId)}/invoice`)
      setInvoice(answer.invoice)
      // Let the sheet be drawn, and its fonts arrive, before the print dialog takes a picture of the page.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      await ready()
      window.print()
    } catch (failure) {
      setError(explain(failure))
    } finally {
      setBusy(false)
    }
  }

  return { invoice, busy, error, print }
}
