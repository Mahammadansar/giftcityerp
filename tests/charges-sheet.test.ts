// A charge is a line on the printed invoice, in the sub total, and not counted as goods.
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { chargesOf, draftOf, newCharge } from "../src/charges.ts"
import type { InvoiceView } from "../src/shared/api.ts"

const company = {
  legalName: "GIFT CITY MURRAH", address: "Doha", phone: "+974 3370 2677", email: "gift@example.com", registrationNo: "CR 1", currency: "QAR",
  branding: { logo: "", primary: "#17352b", accent: "#8d6430", invoiceColor: "#5A1420", invoiceAccent: "#B8913F" },
}
vi.mock("../src/store.tsx", () => ({ useCompany: () => ({ company }) }))

const withCharge: InvoiceView = {
  number: "INV-26-00002", date: "2026-12-09", reference: "", party: "HYPE", address: "",
  lines: [{ name: "ROPE FLAG", qty: 40, unitPrice: 13.5 }],
  charges: [{ description: "Printing charges", qty: 100, rate: 2.5, amount: 250 }],
  money: { gross: 790, discount: 0, vat: 0, total: 790 }, vatRate: 0,
}

async function sheet(invoice: InvoiceView) {
  // @ts-expect-error TS6142
  const { InvoiceSheet } = (await import("../src/components/InvoiceSheet.tsx")) as { InvoiceSheet: (props: { invoice: InvoiceView }) => null }
  return renderToStaticMarkup(createElement(InvoiceSheet, { invoice }))
}
const text = (html: string) => html.replaceAll(/<[^>]+>/g, "|").replaceAll(/\|+/g, "|")

describe("charges on the printed invoice", () => {
  it("are rows after the products, with their rate and amount, and are in the sub total", async () => {
    const shown = text(await sheet(withCharge))
    expect(shown).toContain("ROPE FLAG|40|13.50|540.00")
    expect(shown).toContain("2|Printing charges|100|2.50|250.00")
    expect(shown).toContain("Sub Total|790.00")
    expect(shown).toContain("QAR 790.00")
  })

  it("do not count towards Total Qty, which is goods", async () => {
    expect(text(await sheet(withCharge))).toContain("Total Qty|40|")
  })

  it("leave an invoice without charges as it was", async () => {
    const plain = text(await sheet({ ...withCharge, charges: [], money: { gross: 540, discount: 0, vat: 0, total: 540 } }))
    expect(plain).not.toContain("Printing charges")
    expect(plain).toContain("Sub Total|540.00")
  })
})

describe("the charge lines on a form", () => {
  it("suggest printing for the first one only", () => {
    const first = newCharge([])
    expect(first).toMatchObject({ description: "Printing charges", qty: "1", rate: "" })
    expect(newCharge([first]).description).toBe("")
  })

  it("are sent as numbers, and can be read back from a saved charge", () => {
    const draft = draftOf({ description: "Setup", qty: 2, rate: 40.5 })
    expect(draft).toMatchObject({ description: "Setup", qty: "2", rate: "40.5" })
    expect(chargesOf([draft])).toEqual([{ description: "Setup", qty: 2, rate: 40.5 }])
  })
})
