// A second, small sample company. It exists to show and test that companies cannot see each other.
// Its order numbers start at 1, and it reuses the customer id "c-abc" on purpose.
import { emptyQc, shiftDate, todayISO } from "../domain.ts"
import { templateUser } from "../shared/permissions.ts"
import { defaultSettings, type CompanySettings } from "../shared/settings.ts"
import type { Customer, Db, Order, Payment, Product } from "../types.ts"
import { PEARL_USERS } from "./demo.ts"

export const PEARL_PRODUCTS: Product[] = [
  { id: "prd-banner", category: "Signage", name: "Event banner", qty: 2, unitPrice: 90, unitCost: 35, technique: "Large format", materials: [] },
  { id: "prd-apron", category: "Apparel", name: "Printed apron", qty: 25, unitPrice: 12, unitCost: 5, technique: "Screen printing", materials: [] },
]

function pearlSettings(): CompanySettings {
  const settings = defaultSettings("Pearl Prints", "USD")
  return {
    ...settings,
    legalName: "Pearl Prints LLC",
    tagline: "Print and signage",
    address: "21 Harbor Lane",
    phone: "+1 555 0100",
    email: "hello@pearlprints.example",
    registrationNo: "REG 5512",
    // The same prefix as the other sample company, so the two number ranges overlap on purpose.
    orderPrefix: "GC",
    areas: ["Harbor", "Old Town"],
    teams: ["Press Room", "Unassigned"],
    quoteTeam: "Press Room",
    stages: { ...settings.stages, production: { label: "On press", action: "Send to quality check", waitingOn: "the press room" } },
    branding: { logo: "", primary: "#1f2f5c", primaryDark: "#141f3d", accent: "#9a4f1c", accentLight: "#f6d9b8", background: "#eef1f8", invoiceColor: "", invoiceAccent: "" },
  }
}

export function pearlDb(): Db {
  const today = todayISO()
  const gc = (n: number) => `GC-${today.slice(0, 4)}-${String(n).padStart(5, "0")}`

  const customers: Customer[] = [
    { id: "c-abc", company: "Harbor Foods", contact: "Nadia Karim", phone: "+1 555 0140", email: "nadia@harborfoods.example", address: "12 Quay Road", sector: "Food", salespersonId: "u-pearl-sales", active: true },
    { id: "c-pearl-2", company: "Summit Clinic", contact: "Yara Saeed", phone: "+1 555 0171", email: "yara@summit.example", address: "4 Ridge Street", sector: "Health", salespersonId: "u-pearl-owner", active: true },
  ]

  const order = (n: number, over: Pick<Order, "customerId" | "salespersonId" | "stage" | "artworkStatus" | "items">): Order => ({
    id: gc(n), createdAt: shiftDate(-n), deliveryDate: shiftDate(10 + n), deliveredOn: "", charges: [], discount: 0, vatRate: 0, instructions: "", address: "12 Quay Road",
    artworkNote: "", productionTeam: "Unassigned", qc: emptyQc(), quotationId: "", ...over,
  })
  const line = (id: string, name: string, qty: number, unitPrice: number, unitCost: number) => ({
    id, productId: PEARL_PRODUCTS.find((product) => product.name === name)?.id, name, category: "Print", qty, unitPrice, unitCost, technique: "Screen printing", stage: "pending" as const, shortage: "",
  })

  const orders: Order[] = [
    order(1, { customerId: "c-abc", salespersonId: "u-pearl-sales", stage: "confirmed", artworkStatus: "awaiting", items: [line("li-p1", "Printed apron", 40, 12, 5)] }),
    order(2, { customerId: "c-pearl-2", salespersonId: "u-pearl-owner", stage: "design", artworkStatus: "in_review", items: [line("li-p2", "Water bottle", 100, 7, 3)] }),
    order(3, { customerId: "c-abc", salespersonId: "u-pearl-sales", stage: "production", artworkStatus: "locked", items: [line("li-p3", "Event banner", 5, 90, 35)] }),
  ]

  const payments: Payment[] = [
    { id: `PAY-${gc(1)}`, orderId: gc(1), amount: 200, date: today, method: "Card", note: "Deposit", recordedBy: "Lina Aziz" },
    { id: `PAY-${gc(3)}`, orderId: gc(3), amount: 450, date: shiftDate(-1), method: "Bank transfer", note: "Paid in full", recordedBy: "Lina Aziz" },
  ]

  return {
    version: 2, revision: 0, settings: pearlSettings(), numbers: {}, users: PEARL_USERS.map(templateUser), customers, orders, payments,
    quotations: [], deliveries: [], activities: [], products: structuredClone(PEARL_PRODUCTS), suppliers: [], stocks: [], reservations: [], moves: [], purchases: [], expenses: [], tasks: [],
  }
}
