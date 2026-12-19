// What the printed invoice shows, and when. The layout itself is checked against the client's invoice by eye and by printing.
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { InvoiceView } from "../src/shared/api.ts"

const company = {
  legalName: "GIFT CITY MURRAH",
  address: "Office No-7, Building 541\nOld Murrah, Doha, Qatar",
  phone: "+974 3370 2677",
  email: "giftcity.advertising@gmail.com",
  registrationNo: "CR 128469",
  currency: "QAR",
  branding: { logo: "", primary: "#17352b", accent: "#8d6430", invoiceColor: "#5A1420", invoiceAccent: "#B8913F" },
}
let current = company
vi.mock("../src/store.tsx", () => ({ useCompany: () => ({ company: current }) }))

const base: InvoiceView = {
  number: "INV-26-00001", date: "2026-12-09", reference: "QT-26-01396", party: "HYPE MARKETING SOLUTIONS", address: "",
  lines: [{ name: "ROPE FLAG", qty: 40, unitPrice: 13.5 }, { name: "HAND FLAG", qty: 150, unitPrice: 2 }],
  charges: [],
  money: { gross: 840, discount: 0, vat: 0, total: 840 }, vatRate: 0,
}

async function sheet(over: Partial<InvoiceView> = {}) {
  // The server's TypeScript project is not set up for JSX, and this one component is only rendered to text here.
  // @ts-expect-error TS6142
  const { InvoiceSheet } = (await import("../src/components/InvoiceSheet.tsx")) as { InvoiceSheet: (props: { invoice: InvoiceView }) => null }
  return renderToStaticMarkup(createElement(InvoiceSheet, { invoice: { ...base, ...over } }))
}
const text = (html: string) => html.replaceAll(/<[^>]+>/g, "|").replaceAll(/\|+/g, "|")

describe("the printed invoice", () => {
  it("shows what the client's invoice shows", async () => {
    const shown = text(await sheet())
    for (const part of ["INVOICE", "فاتورة", "GIFT CITY MURRAH", "INV-26-00001", "09 Dec 2026", "QT-26-01396", "Billed to", "HYPE MARKETING SOLUTIONS", "ROPE FLAG", "13.50", "540.00", "HAND FLAG", "300.00",
      "Qatari Riyals Eight Hundred Forty Only", "Total Qty", "190", "Sub Total", "840.00", "QAR 840.00", "For GIFT CITY MURRAH", "Authorised Signatory", "+974 3370 2677", "giftcity.advertising@gmail.com", "CR 128469"]) {
      expect(shown, part).toContain(part)
    }
  })

  it("leaves out the discount and VAT lines when they are nothing, and shows them when they are not", async () => {
    const plain = text(await sheet())
    expect(plain).not.toContain("Discount")
    expect(plain).not.toContain("VAT")
    expect(plain).toContain("Total Qty")
    const taxed = text(await sheet({ money: { gross: 840, discount: 40, vat: 40, total: 840 }, vatRate: 5 }))
    expect(taxed).toContain("Discount|-40.00")
    expect(taxed).toContain("VAT 5%|40.00")
  })

  it("has no balance or pending line", async () => {
    expect(text(await sheet())).not.toMatch(/Pending|Balance|Paid/)
  })

  it("is ruled to eight rows, and has more when there are more lines", async () => {
    const rows = (html: string) => [...html.matchAll(/<tr( class="inv-blank")?>/g)].length
    expect(rows(await sheet())).toBe(8)
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `FLAG ${i}`, qty: 1, unitPrice: 1 }))
    expect(rows(await sheet({ lines: many, money: { gross: 12, discount: 0, vat: 0, total: 12 } }))).toBe(12)
  })

  it("leaves out the Ref line when there is none, and shows the customer's address when there is one", async () => {
    expect(text(await sheet({ reference: "" }))).not.toContain("Ref")
    expect(text(await sheet({ address: "Building 4, Doha" }))).toContain("Building 4, Doha")
    expect(text(await sheet())).not.toContain("inv-party-address")
  })

  it("uses the company's invoice colours, or else the colours of its screens", async () => {
    expect(await sheet()).toContain("--maroon:#5A1420;--gold:#B8913F")
    current = { ...company, branding: { ...company.branding, invoiceColor: "", invoiceAccent: "" } }
    expect(await sheet()).toContain("--maroon:#17352b;--gold:#8d6430")
    current = company
  })
})
