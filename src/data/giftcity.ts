// Gift City's own settings. Loaded into the database for the first company; the app reads them from there.
import { defaultSettings, type CompanySettings } from "../shared/settings.ts"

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
  catalog: [
    { category: "Drinkware", name: "Ceramic mug", qty: 100, unitPrice: 18, unitCost: 8, technique: "Pad printing" },
    { category: "Writing", name: "Metal pen", qty: 100, unitPrice: 10, unitCost: 4, technique: "Engraving" },
    { category: "Packaging", name: "Gift box", qty: 50, unitPrice: 45, unitCost: 18, technique: "Assembly" },
    { category: "Stationery", name: "Hardcover notebook", qty: 50, unitPrice: 22, unitCost: 9, technique: "Foil stamping" },
    { category: "Leather", name: "Leather folder", qty: 20, unitPrice: 85, unitCost: 40, technique: "Debossing" },
    { category: "Awards", name: "Crystal award", qty: 10, unitPrice: 180, unitCost: 70, technique: "Engraving" },
    { category: "Apparel", name: "Embroidered polo", qty: 50, unitPrice: 65, unitCost: 28, technique: "Embroidery" },
    { category: "Tech", name: "Power bank", qty: 25, unitPrice: 55, unitCost: 30, technique: "Pad printing" },
    { category: "Hampers", name: "Date hamper", qty: 20, unitPrice: 120, unitCost: 55, technique: "Assembly" },
    { category: "Bags", name: "Canvas tote", qty: 100, unitPrice: 18, unitCost: 7, technique: "Screen printing" },
  ],
  areas: ["West Bay", "Al Sadd", "Msheireb", "Lusail", "The Pearl", "Katara", "Aspire Zone", "Corniche", "Old Airport", "Al Wakrah", "Industrial Area"],
  teams: ["Print Bay", "Atelier", "Soft Goods", "Awards Bench", "Unassigned"],
  quoteTeam: "Atelier",
  manufacturingTechniques: ["Embroidery", "Assembly", "Engraving", "Debossing"],
}
