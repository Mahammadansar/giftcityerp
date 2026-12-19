// What each company can set for itself. Stored per tenant. Shared by the server and the screens.
import type { OrderStage } from "../types.ts"

export interface StageText {
  label: string
  /** The button that moves an order on from this stage. */
  action: string
  /** Who the order is waiting for, as in "Waiting on sales". */
  waitingOn: string
}

export interface Branding {
  /** A data:image URL, or "" for the plain mark. */
  logo: string
  primary: string
  primaryDark: string
  accent: string
  accentLight: string
  background: string
  /** The colour of the printed invoice's bars, title and totals. "" follows the main colour. */
  invoiceColor: string
  /** The colour of the printed invoice's labels and rules. "" follows the accent. */
  invoiceAccent: string
}

export interface CompanySettings {
  name: string
  legalName: string
  tagline: string
  address: string
  phone: string
  email: string
  registrationNo: string
  /** ISO 4217 code. Only currencies with two decimal places. */
  currency: string
  /** Applied to new orders when they do not state their own. */
  vatRate: number
  /** IANA name such as Asia/Qatar. "" follows the server's clock. */
  timezone: string
  orderPrefix: string
  invoicePrefix: string
  quotePrefix: string
  purchasePrefix: string
  invoiceNote: string
  /** Document numbers on the printed invoice and its Ref line show the year as two digits, as in INV-26-00001. */
  shortYear: boolean
  areas: string[]
  paymentMethods: string[]
  teams: string[]
  /** The team given to an order converted from a quotation. */
  quoteTeam: string
  /** Product lines using these techniques go to manufacturing. All others go to printing. */
  manufacturingTechniques: string[]
  /** The ten stages are fixed. Their wording is the company's own. */
  stages: Record<OrderStage, StageText>
  branding: Branding
}

/** What every signed-in person receives. */
export type CompanyView = CompanySettings & { isSample: boolean }

/** The default template for the ten stages. */
export const DEFAULT_STAGES: Record<OrderStage, StageText> = {
  confirmed: { label: "Confirmed", action: "Send to production", waitingOn: "sales" },
  design: { label: "Design", action: "Mark artwork approved", waitingOn: "the design studio" },
  artwork_approved: { label: "Artwork approved", action: "Allocate materials", waitingOn: "the design studio" },
  materials: { label: "Materials", action: "Start production", waitingOn: "the workshop floor" },
  production: { label: "In production", action: "Send to quality check", waitingOn: "the workshop floor" },
  qc: { label: "Quality check", action: "Release to packing", waitingOn: "the production supervisor" },
  packing: { label: "Packing", action: "Mark ready for delivery", waitingOn: "the workshop floor" },
  ready: { label: "Ready for delivery", action: "Dispatch", waitingOn: "delivery" },
  out_for_delivery: { label: "Out for delivery", action: "Confirm delivered", waitingOn: "delivery" },
  delivered: { label: "Delivered", action: "Delivered", waitingOn: "" },
}

export const DEFAULT_BRANDING: Branding = { logo: "", primary: "#17352b", primaryDark: "#10241d", accent: "#8d6430", accentLight: "#f0d7a2", background: "#f4efe6", invoiceColor: "", invoiceAccent: "" }

/** Where a new company starts. */
export function defaultSettings(name: string, currency = "USD"): CompanySettings {
  return {
    name, legalName: name, tagline: "", address: "", phone: "", email: "", registrationNo: "",
    currency, vatRate: 0, timezone: "",
    orderPrefix: "ORD", invoicePrefix: "INV", quotePrefix: "QT", purchasePrefix: "PO", invoiceNote: "", shortYear: false,
    areas: [], paymentMethods: ["Bank transfer", "Cash", "Card", "Cheque"], teams: ["Unassigned"], quoteTeam: "Unassigned", manufacturingTechniques: [],
    stages: structuredClone(DEFAULT_STAGES),
    branding: { ...DEFAULT_BRANDING },
  }
}
