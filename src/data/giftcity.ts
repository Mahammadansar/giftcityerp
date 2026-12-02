// Gift City's own settings. Loaded into the database for the first company; the app reads them from there.
import { defaultSettings, type CompanySettings } from "../shared/settings.ts"
import type { Product } from "../types.ts"

/** What Gift City sells, with the materials one unit takes. */
export const GIFT_CITY_PRODUCTS: Product[] = [
  { id: "prd-mug", category: "Drinkware", name: "Ceramic mug", qty: 100, unitPrice: 18, unitCost: 8, technique: "Pad printing", materials: [{ stockId: "stk-mug", qty: 1 }] },
  { id: "prd-pen", category: "Writing", name: "Metal pen", qty: 100, unitPrice: 10, unitCost: 4, technique: "Engraving", materials: [{ stockId: "stk-pen", qty: 1 }] },
  { id: "prd-box", category: "Packaging", name: "Gift box", qty: 50, unitPrice: 45, unitCost: 18, technique: "Assembly", materials: [{ stockId: "stk-box", qty: 1 }] },
  { id: "prd-notebook", category: "Stationery", name: "Hardcover notebook", qty: 50, unitPrice: 22, unitCost: 9, technique: "Foil stamping", materials: [{ stockId: "stk-note", qty: 1 }] },
  { id: "prd-folder", category: "Leather", name: "Leather folder", qty: 20, unitPrice: 85, unitCost: 40, technique: "Debossing", materials: [] },
  { id: "prd-award", category: "Awards", name: "Crystal award", qty: 10, unitPrice: 180, unitCost: 70, technique: "Engraving", materials: [] },
  { id: "prd-polo", category: "Apparel", name: "Embroidered polo", qty: 50, unitPrice: 65, unitCost: 28, technique: "Embroidery", materials: [{ stockId: "stk-polo", qty: 1 }] },
  { id: "prd-powerbank", category: "Tech", name: "Power bank", qty: 25, unitPrice: 55, unitCost: 30, technique: "Pad printing", materials: [] },
  { id: "prd-hamper", category: "Hampers", name: "Date hamper", qty: 20, unitPrice: 120, unitCost: 55, technique: "Assembly", materials: [] },
  { id: "prd-tote", category: "Bags", name: "Canvas tote", qty: 100, unitPrice: 18, unitCost: 7, technique: "Screen printing", materials: [] },
]

export const GIFT_CITY_SETTINGS: CompanySettings = {
  ...defaultSettings("Gift City", "QAR"),
  legalName: "Gift City W.L.L.",
  tagline: "Corporate gifts · Doha, Qatar",
  address: "Building 18, Al Sadd Street, Doha, Qatar",
  phone: "+974 4442 1900",
  email: "hello@giftcity.qa",
  registrationNo: "CR 184422",
  orderPrefix: "GC",
  invoiceNote: "Qatar VAT is not added unless a rate is set on the order.",
  areas: ["West Bay", "Al Sadd", "Msheireb", "Lusail", "The Pearl", "Katara", "Aspire Zone", "Corniche", "Old Airport", "Al Wakrah", "Industrial Area"],
  teams: ["Print Bay", "Atelier", "Soft Goods", "Awards Bench", "Unassigned"],
  quoteTeam: "Atelier",
  manufacturingTechniques: ["Embroidery", "Assembly", "Engraving", "Debossing"],
}
