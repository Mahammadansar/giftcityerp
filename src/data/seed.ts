import {
  DB_VERSION,
  doneQc,
  emptyQc,
  orderMoney,
  shiftDate,
  todayISO,
} from "../domain.ts"
import type { Activity, Customer, Db, Delivery, Expense, Order, OrderItem, Payment, Purchase, Quotation, StockItem, StockMove, Supplier, Task, User } from "../types.ts"

const year = new Date().getFullYear()
const gc = (n: number) => `GC-${year}-${String(n).padStart(5, "0")}`
const qt = (n: number) => `QT-${year}-${String(n).padStart(5, "0")}`

let lineNo = 0
function line(
  name: string,
  category: string,
  qty: number,
  unitPrice: number,
  unitCost: number,
  stage: OrderItem["stage"],
  technique: string,
  shortage = "",
): OrderItem {
  lineNo += 1
  return { id: `li-${lineNo}`, name, category, qty, unitPrice, unitCost, stage, technique, shortage }
}

export function seedDb(): Db {
  const today = todayISO()
  const users: User[] = [
    { id: "u-ceo", name: "Layla Al-Thani", email: "layla@giftcity.qa", password: "giftcity", role: "ceo", title: "CEO / Owner" },
    { id: "u-admin", name: "Yousef Al-Emadi", email: "yousef@giftcity.qa", password: "giftcity", role: "admin", title: "Administrator" },
    { id: "u-sales", name: "Nora Al-Kuwari", email: "nora@giftcity.qa", password: "giftcity", role: "sales_manager", title: "Sales Manager" },
    { id: "u-exec", name: "Hamad Al-Sulaiti", email: "hamad@giftcity.qa", password: "giftcity", role: "sales_executive", title: "Sales Executive" },
    { id: "u-acc", name: "Mariam Hassan", email: "mariam@giftcity.qa", password: "giftcity", role: "accountant", title: "Accountant" },
    { id: "u-pm", name: "Khalid Al-Mannai", email: "khalid@giftcity.qa", password: "giftcity", role: "production_manager", title: "Production Manager" },
    { id: "u-des", name: "Aisha Khan", email: "aisha@giftcity.qa", password: "giftcity", role: "designer", title: "Designer" },
    { id: "u-floor", name: "Ravi Menon", email: "ravi@giftcity.qa", password: "giftcity", role: "production_staff", title: "Production Staff" },
    { id: "u-del", name: "Saoud Al-Kaabi", email: "saoud@giftcity.qa", password: "giftcity", role: "delivery", title: "Delivery Staff" },
    { id: "u-store", name: "Noor Al-Sayed", email: "noor@giftcity.qa", password: "giftcity", role: "store_manager", title: "Store Manager" },
    { id: "u-faisal", name: "Faisal Rahman", email: "faisal@abctrading.qa", password: "giftcity", role: "customer", title: "ABC Trading Company", customerId: "c-abc" },
    { id: "u-sara", name: "Sara Al-Thani", email: "sara@katara.net", password: "giftcity", role: "customer", title: "Katara Hospitality", customerId: "c-kat" },
  ]

  const customers: Customer[] = [
    { id: "c-abc", company: "ABC Trading Company", contact: "Faisal Rahman", phone: "+974 5551 2201", email: "faisal@abctrading.qa", address: "Office 904, West Bay Tower, Doha", sector: "Trading", salespersonId: "u-exec" },
    { id: "c-qa", company: "Qatar Airways Corporate", contact: "Hessa Al-Nasr", phone: "+974 4010 8800", email: "hessa@qatarairways.qa", address: "Qatar Airways HQ, Doha", sector: "Aviation", salespersonId: "u-sales" },
    { id: "c-qe", company: "QatarEnergy", contact: "Jassim Al-Mohannadi", phone: "+974 4440 2200", email: "jassim@qatarenergy.qa", address: "QatarEnergy HQ, West Bay, Doha", sector: "Energy", salespersonId: "u-sales" },
    { id: "c-af", company: "Al Fardan Group", contact: "Maryam Fardan", phone: "+974 4448 1100", email: "maryam@alfardan.com.qa", address: "Al Fardan Centre, Al Sadd, Doha", sector: "Retail", salespersonId: "u-sales" },
    { id: "c-db", company: "Doha Bank", contact: "Omar Khalil", phone: "+974 4445 6000", email: "omar.khalil@dohabank.com.qa", address: "Doha Bank Tower, Corniche, Doha", sector: "Banking", salespersonId: "u-sales" },
    { id: "c-kat", company: "Katara Hospitality", contact: "Sara Al-Thani", phone: "+974 4408 0000", email: "sara@katara.net", address: "Building 10, Katara Cultural Village", sector: "Hospitality", salespersonId: "u-sales" },
    { id: "c-oo", company: "Ooredoo", contact: "Noora Al-Emadi", phone: "+974 4440 0444", email: "noora@ooredoo.qa", address: "Ooredoo Tower, West Bay, Doha", sector: "Telecom", salespersonId: "u-sales" },
    { id: "c-bal", company: "Baladna", contact: "Yusuf Khan", phone: "+974 4038 8888", email: "yusuf@baladna.com", address: "Baladna Complex, Al Wakrah", sector: "Food", salespersonId: "u-exec" },
    { id: "c-ms", company: "Msheireb Properties", contact: "Lulwa Al-Attiyah", phone: "+974 4040 1111", email: "lulwa@msheireb.com", address: "Msheireb Downtown, Doha", sector: "Real estate", salespersonId: "u-sales" },
    { id: "c-cb", company: "Commercial Bank", contact: "Adel Hassan", phone: "+974 4449 0000", email: "adel@cbq.qa", address: "Commercial Bank Plaza, West Bay", sector: "Banking", salespersonId: "u-exec" },
    { id: "c-asp", company: "Aspire Zone Foundation", contact: "Noura Saleh", phone: "+974 4413 8888", email: "noura@aspire.qa", address: "Aspire Zone, Baaya, Doha", sector: "Sports", salespersonId: "u-exec" },
  ]

  const checked = (on: string) => doneQc(on)
  const orders: Order[] = [
    {
      id: gc(101), customerId: "c-qa", salespersonId: "u-sales", createdAt: shiftDate(-150), deliveryDate: shiftDate(-140), deliveredOn: shiftDate(-140),
      stage: "delivered", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Awards Bench", artworkStatus: "locked", artworkNote: "Oryx mark engraved on the base.",
      address: "Qatar Airways HQ, Doha", instructions: "Executive visitor gifts.", qc: checked(shiftDate(-141)),
      items: [line("Crystal award", "Awards", 40, 180, 70, "ready", "Engraving")],
    },
    {
      id: gc(104), customerId: "c-af", salespersonId: "u-sales", createdAt: shiftDate(-110), deliveryDate: shiftDate(-100), deliveredOn: shiftDate(-100),
      stage: "delivered", discount: 500, vatRate: 0, quotationId: "", productionTeam: "Soft Goods", artworkStatus: "locked", artworkNote: "",
      address: "Al Fardan Centre, Al Sadd, Doha", instructions: "Staff polos for the retail opening.", qc: checked(shiftDate(-101)),
      items: [line("Embroidered polo", "Apparel", 80, 65, 28, "ready", "Embroidery")],
    },
    {
      id: gc(112), customerId: "c-oo", salespersonId: "u-sales", createdAt: shiftDate(-75), deliveryDate: shiftDate(-60), deliveredOn: shiftDate(-60),
      stage: "delivered", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "locked", artworkNote: "",
      address: "Ooredoo Tower, West Bay, Doha", instructions: "Conference tote bags.", qc: checked(shiftDate(-61)),
      items: [
        line("Canvas tote", "Bags", 400, 18, 7, "ready", "Screen printing"),
        line("Metal pen", "Writing", 400, 10, 4, "ready", "Engraving"),
      ],
    },
    {
      id: gc(118), customerId: "c-qe", salespersonId: "u-sales", createdAt: shiftDate(-20), deliveryDate: today, deliveredOn: today,
      stage: "delivered", discount: 0, vatRate: 0, quotationId: qt(87), productionTeam: "Atelier", artworkStatus: "locked", artworkNote: "",
      address: "QatarEnergy HQ, West Bay, Doha", instructions: "Board dinner hampers. Keep chilled dates separate.", qc: checked(shiftDate(-1)),
      items: [line("Date hamper", "Hampers", 60, 120, 55, "ready", "Assembly")],
    },
    {
      id: gc(121), customerId: "c-db", salespersonId: "u-sales", createdAt: shiftDate(-16), deliveryDate: shiftDate(-3), deliveredOn: "",
      stage: "ready", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "locked", artworkNote: "Bank wordmark approved.",
      address: "Doha Bank Tower, Corniche, Doha", instructions: "Reception will not accept delivery after 4pm.", qc: checked(shiftDate(-4)),
      items: [line("Hardcover notebook", "Stationery", 250, 22, 9, "ready", "Foil stamping")],
    },
    {
      id: gc(122), customerId: "c-kat", salespersonId: "u-sales", createdAt: shiftDate(-6), deliveryDate: shiftDate(12), deliveredOn: "",
      stage: "design", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Atelier", artworkStatus: "in_review", artworkNote: "Mockup sent to Sara on WhatsApp.",
      address: "Building 10, Katara Cultural Village", instructions: "Ramadan guest boxes. Gold foil only.", qc: emptyQc(),
      items: [line("Gift box", "Packaging", 80, 45, 18, "design", "Assembly")],
    },
    {
      id: gc(123), customerId: "c-oo", salespersonId: "u-sales", createdAt: shiftDate(-11), deliveryDate: shiftDate(-2), deliveredOn: "",
      stage: "qc", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "locked", artworkNote: "",
      address: "Ooredoo Tower, West Bay, Doha", instructions: "Campaign mugs for the retail shops.", qc: { ...emptyQc(), design: true, quantity: true, logo: true },
      items: [line("Ceramic mug", "Drinkware", 300, 18, 8, "qc", "Pad printing")],
    },
    {
      id: gc(124), customerId: "c-bal", salespersonId: "u-exec", createdAt: shiftDate(-8), deliveryDate: today, deliveredOn: "",
      stage: "packing", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Soft Goods", artworkStatus: "locked", artworkNote: "",
      address: "Baladna Complex, Al Wakrah", instructions: "Due at the plant gate this afternoon.", qc: checked(shiftDate(-1)),
      items: [line("Embroidered polo", "Apparel", 120, 65, 28, "packing", "Embroidery")],
    },
    {
      id: gc(125), customerId: "c-abc", salespersonId: "u-exec", createdAt: shiftDate(-5), deliveryDate: shiftDate(10), deliveredOn: "",
      stage: "production", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "locked",
      artworkNote: "Customer signed off the navy wordmark.",
      address: "Office 904, West Bay Tower, Doha", instructions: "One order, three products. Do not ship until every line is packed.", qc: emptyQc(),
      items: [
        line("Ceramic mug", "Drinkware", 500, 18, 8, "printing", "Pad printing", "Only 350 plain mugs are in stock. 150 still have to be purchased."),
        line("Metal pen", "Writing", 300, 10, 4, "manufacturing", "Engraving"),
        line("Gift box", "Packaging", 200, 15, 6, "packing", "Assembly"),
      ],
    },
    {
      id: gc(126), customerId: "c-cb", salespersonId: "u-exec", createdAt: today, deliveryDate: shiftDate(14), deliveredOn: "",
      stage: "confirmed", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Unassigned", artworkStatus: "awaiting", artworkNote: "",
      address: "Commercial Bank Plaza, West Bay", instructions: "Waiting for the branch list before production starts.", qc: emptyQc(),
      items: [line("Power bank", "Tech", 30, 55, 30, "pending", "Pad printing")],
    },
    {
      id: gc(127), customerId: "c-asp", salespersonId: "u-exec", createdAt: shiftDate(-9), deliveryDate: today, deliveredOn: "",
      stage: "out_for_delivery", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "locked", artworkNote: "",
      address: "Aspire Zone, Baaya, Doha", instructions: "Leave with academy reception.", qc: checked(shiftDate(-1)),
      items: [line("Hardcover notebook", "Stationery", 150, 22, 9, "ready", "Foil stamping")],
    },
    {
      id: gc(128), customerId: "c-ms", salespersonId: "u-sales", createdAt: today, deliveryDate: shiftDate(18), deliveredOn: "",
      stage: "design", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Atelier", artworkStatus: "awaiting", artworkNote: "Logo file not received yet.",
      address: "Msheireb Downtown, Doha", instructions: "VIP folders for the investor briefing.", qc: emptyQc(),
      items: [line("Leather folder", "Leather", 200, 85, 40, "design", "Debossing")],
    },
    {
      id: gc(129), customerId: "c-qa", salespersonId: "u-sales", createdAt: shiftDate(-3), deliveryDate: shiftDate(8), deliveredOn: "",
      stage: "materials", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "locked", artworkNote: "Crew gift set, locked yesterday.",
      address: "Qatar Airways HQ, Doha", instructions: "Pens and mugs ship together.", qc: emptyQc(),
      items: [
        line("Metal pen", "Writing", 400, 10, 4, "pending", "Engraving"),
        line("Ceramic mug", "Drinkware", 150, 18, 8, "pending", "Pad printing"),
      ],
    },
    {
      id: gc(130), customerId: "c-kat", salespersonId: "u-sales", createdAt: shiftDate(-18), deliveryDate: today, deliveredOn: today,
      stage: "delivered", discount: 200, vatRate: 0, quotationId: "", productionTeam: "Atelier", artworkStatus: "locked", artworkNote: "",
      address: "Building 10, Katara Cultural Village", instructions: "Delivered to the loading bay.", qc: checked(shiftDate(-1)),
      items: [line("Date hamper", "Hampers", 30, 120, 55, "ready", "Assembly")],
    },
    {
      id: gc(131), customerId: "c-af", salespersonId: "u-sales", createdAt: today, deliveryDate: shiftDate(16), deliveredOn: "",
      stage: "confirmed", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Unassigned", artworkStatus: "awaiting", artworkNote: "",
      address: "Al Fardan Centre, Al Sadd, Doha", instructions: "Hold for artwork from the marketing team.", qc: emptyQc(),
      items: [line("Canvas tote", "Bags", 200, 18, 7, "pending", "Screen printing")],
    },
    {
      id: gc(132), customerId: "c-bal", salespersonId: "u-exec", createdAt: shiftDate(-2), deliveryDate: shiftDate(6), deliveredOn: "",
      stage: "artwork_approved", discount: 0, vatRate: 0, quotationId: "", productionTeam: "Print Bay", artworkStatus: "approved",
      artworkNote: "Baladna approved the National Day crest. The file is not locked yet.",
      address: "Baladna Complex, Al Wakrah", instructions: "National Day staff gifts.", qc: emptyQc(),
      items: [
        line("Metal pen", "Writing", 100, 10, 4, "design", "Engraving"),
        line("Hardcover notebook", "Stationery", 100, 22, 9, "design", "Foil stamping"),
      ],
    },
  ]

  const hero = orders.find((order) => order.id === gc(125))
  if (!hero || orderMoney(hero).total !== 15000) {
    throw new Error("Sample order GC-…-00125 must total QAR 15,000.")
  }

  const full = (orderId: string, date: string, note: string): Payment => {
    const order = orders.find((row) => row.id === orderId)
    if (!order) throw new Error(`Missing ${orderId}`)
    return { id: `PAY-${orderId}`, orderId, amount: orderMoney(order).total, date, method: "Bank transfer", note, recordedBy: "Mariam Hassan" }
  }

  const payments: Payment[] = [
    full(gc(101), shiftDate(-140), "Paid on delivery"),
    full(gc(104), shiftDate(-100), "Paid on delivery"),
    full(gc(112), shiftDate(-60), "Paid on delivery"),
    { id: `PAY-${gc(118)}`, orderId: gc(118), amount: orderMoney(orders.find((order) => order.id === gc(118))!).total, date: shiftDate(-10), method: "Bank transfer", note: "Settled before the board dinner", recordedBy: "Mariam Hassan" },
    { id: `PAY-${gc(121)}`, orderId: gc(121), amount: 2000, date: today, method: "Bank transfer", note: "Part payment while the books wait at the dock", recordedBy: "Mariam Hassan" },
    { id: `PAY-${gc(122)}`, orderId: gc(122), amount: 1000, date: shiftDate(-5), method: "Card", note: "Advance to start design", recordedBy: "Nora Al-Kuwari" },
    full(gc(123), shiftDate(-8), "Paid in full before production"),
    { id: `PAY-${gc(124)}`, orderId: gc(124), amount: 4000, date: shiftDate(-4), method: "Bank transfer", note: "Advance on the polo run", recordedBy: "Hamad Al-Sulaiti" },
    { id: `PAY-${gc(125)}`, orderId: gc(125), amount: 10000, date: shiftDate(-4), method: "Bank transfer", note: "Advance on confirmation", recordedBy: "Mariam Hassan" },
    full(gc(127), shiftDate(-2), "Paid before dispatch"),
    { id: `PAY-${gc(128)}`, orderId: gc(128), amount: 12000, date: today, method: "Bank transfer", note: "Advance received with the order", recordedBy: "Nora Al-Kuwari" },
    { id: `PAY-${gc(129)}`, orderId: gc(129), amount: 3000, date: shiftDate(-1), method: "Cheque", note: "Advance for the crew set", recordedBy: "Mariam Hassan" },
    full(gc(130), shiftDate(-2), "Paid before delivery"),
    { id: `PAY-${gc(132)}`, orderId: gc(132), amount: 1000, date: shiftDate(-1), method: "Cash", note: "Advance", recordedBy: "Hamad Al-Sulaiti" },
  ]

  const heroPaid = payments.filter((payment) => payment.orderId === gc(125)).reduce((sum, payment) => sum + payment.amount, 0)
  if (heroPaid !== 10000) throw new Error("Sample advance must be QAR 10,000.")

  const quotations: Quotation[] = [
    {
      id: qt(87), customerId: "c-qe", salespersonId: "u-sales", createdAt: shiftDate(-24), validUntil: shiftDate(-5), status: "converted", orderId: gc(118),
      discount: 0, notes: "Board dinner hampers.", items: [{ name: "Date hamper", category: "Hampers", qty: 60, unitPrice: 120, unitCost: 55, technique: "Assembly" }],
    },
    {
      id: qt(88), customerId: "c-qe", salespersonId: "u-sales", createdAt: shiftDate(-1), validUntil: shiftDate(20), status: "draft", orderId: "",
      discount: 0, notes: "Year-end crystal awards. Prices hold for 20 days.", items: [{ name: "Crystal award", category: "Awards", qty: 25, unitPrice: 180, unitCost: 70, technique: "Engraving" }],
    },
    {
      id: qt(89), customerId: "c-cb", salespersonId: "u-exec", createdAt: shiftDate(-3), validUntil: shiftDate(10), status: "sent", orderId: "",
      discount: 300, notes: "Branch notebooks. Discount if they confirm this week.", items: [{ name: "Hardcover notebook", category: "Stationery", qty: 200, unitPrice: 22, unitCost: 9, technique: "Foil stamping" }],
    },
    {
      id: qt(90), customerId: "c-bal", salespersonId: "u-exec", createdAt: shiftDate(-1), validUntil: shiftDate(15), status: "approved", orderId: "",
      discount: 0, notes: "National Day staff gifts. Ready to convert.", items: [
        { name: "Ceramic mug", category: "Drinkware", qty: 200, unitPrice: 18, unitCost: 8, technique: "Pad printing" },
        { name: "Metal pen", category: "Writing", qty: 200, unitPrice: 10, unitCost: 4, technique: "Engraving" },
      ],
    },
  ]

  const deliveries: Delivery[] = [
    {
      id: "DLV-121", orderId: gc(121), driver: "", contact: "Omar Khalil", phone: "+974 4445 6000", packages: 8, area: "Corniche",
      scheduledDate: shiftDate(-3), status: "scheduled", deliveredAt: "", proofNote: "", signature: "", proofPhoto: "",
    },
    {
      id: "DLV-127", orderId: gc(127), driver: "Saoud Al-Kaabi", contact: "Noura Saleh", phone: "+974 4413 8888", packages: 4, area: "Aspire Zone",
      scheduledDate: today, status: "out", deliveredAt: "", proofNote: "", signature: "", proofPhoto: "",
    },
    {
      id: "DLV-130", orderId: gc(130), driver: "Saoud Al-Kaabi", contact: "Sara Al-Thani", phone: "+974 4408 0000", packages: 3, area: "Katara",
      scheduledDate: today, status: "delivered", deliveredAt: new Date().toISOString(), proofNote: "Received at the Katara loading bay.", signature: "Sara Al-Thani", proofPhoto: "",
    },
    {
      id: "DLV-118", orderId: gc(118), driver: "Nasser Ali", contact: "Jassim Al-Mohannadi", phone: "+974 4440 2200", packages: 10, area: "West Bay",
      scheduledDate: today, status: "delivered", deliveredAt: new Date().toISOString(), proofNote: "Left with the executive office coordinator.", signature: "Jassim Al-Mohannadi", proofPhoto: "",
    },
  ]

  const suppliers: Supplier[] = [
    { id: "s-print", name: "Doha Print Supplies", contact: "Hassan Iqbal", phone: "+974 4466 2100", email: "hassan@dohaprint.qa", category: "Blanks and inks" },
    { id: "s-pack", name: "Lusail Packaging", contact: "Amna Saleh", phone: "+974 4412 7700", email: "amna@lusailpack.qa", category: "Boxes and paper" },
    { id: "s-tex", name: "Al Sadd Textiles", contact: "Imran Yusuf", phone: "+974 4443 0900", email: "imran@alsaddtex.qa", category: "Apparel" },
  ]

  const stocks: StockItem[] = [
    { id: "stk-mug", sku: "BLK-MUG-11", name: "Ceramic mug blank", covers: "Ceramic mug", unit: "pcs", onHand: 350, reserved: 500, damaged: 12, reorderLevel: 400, purchasePrice: 8, supplierId: "s-print" },
    { id: "stk-pen", sku: "BLK-PEN-MT", name: "Metal pen barrel", covers: "Metal pen", unit: "pcs", onHand: 900, reserved: 400, damaged: 0, reorderLevel: 200, purchasePrice: 4, supplierId: "s-print" },
    { id: "stk-box", sku: "PKG-BOX-MD", name: "Gift box board", covers: "Gift box", unit: "pcs", onHand: 260, reserved: 200, damaged: 4, reorderLevel: 80, purchasePrice: 6, supplierId: "s-pack" },
    { id: "stk-note", sku: "STN-NB-A5", name: "Notebook cover", covers: "Hardcover notebook", unit: "pcs", onHand: 40, reserved: 0, damaged: 0, reorderLevel: 80, purchasePrice: 9, supplierId: "s-pack" },
    { id: "stk-polo", sku: "APP-POLO", name: "Polo shirt blank", covers: "Embroidered polo", unit: "pcs", onHand: 180, reserved: 120, damaged: 2, reorderLevel: 60, purchasePrice: 28, supplierId: "s-tex" },
  ]

  const moves: StockMove[] = [
    { id: "mov-1", stockId: "stk-mug", date: shiftDate(-6), kind: "in", qty: 350, note: "Opening count in Al Sadd store", actor: "Noor Al-Sayed" },
    { id: "mov-2", stockId: "stk-pen", date: shiftDate(-20), kind: "in", qty: 500, note: "Received on the pen barrel purchase", actor: "Noor Al-Sayed" },
  ]

  const purchases: Purchase[] = [
    {
      id: `PO-${year}-00012`, supplierId: "s-print", createdAt: shiftDate(-22), expectedOn: shiftDate(-20), status: "received", note: "Pen barrels for the crew gifts.",
      lines: [{ id: "pl-12", stockId: "stk-pen", qty: 500, unitCost: 4, received: 500 }],
    },
    {
      id: `PO-${year}-00014`, supplierId: "s-print", createdAt: shiftDate(-1), expectedOn: shiftDate(2), status: "sent", note: "Cover the 150 mug shortfall on the ABC order, plus a buffer.",
      lines: [{ id: "pl-14", stockId: "stk-mug", qty: 200, unitCost: 8, received: 0 }],
    },
  ]

  const expenses: Expense[] = [
    { id: "exp-pen", date: shiftDate(-20), category: "supplier", amount: 2000, note: "Doha Print Supplies, pen barrels", orderId: "", supplierId: "s-print", purchaseId: `PO-${year}-00012`, recordedBy: "Mariam Hassan" },
    { id: "exp-van", date: today, category: "delivery", amount: 180, note: "Aspire Zone run, fuel and parking", orderId: gc(127), supplierId: "", purchaseId: "", recordedBy: "Mariam Hassan" },
    { id: "exp-ot", date: shiftDate(-1), category: "production", amount: 1200, note: "Evening shift on the print bay", orderId: "", supplierId: "", purchaseId: "", recordedBy: "Mariam Hassan" },
    { id: "exp-rent", date: shiftDate(-3), category: "overhead", amount: 800, note: "Workshop tea, tape, and labels", orderId: "", supplierId: "", purchaseId: "", recordedBy: "Mariam Hassan" },
  ]

  const tasks: Task[] = [
    { id: "task-mugs", orderId: gc(125), title: "Chase the 200 mug blanks from Doha Print Supplies", assigneeId: "u-store", due: today, status: "open", createdAt: shiftDate(-1) },
    { id: "task-kat", orderId: gc(122), title: "Send the revised Katara mockup", assigneeId: "u-des", due: shiftDate(1), status: "doing", createdAt: shiftDate(-2) },
    { id: "task-db", orderId: gc(121), title: "Dispatch the Doha Bank notebooks", assigneeId: "u-del", due: shiftDate(-3), status: "open", createdAt: shiftDate(-4) },
  ]

  const activities: Activity[] = [
    { id: "act-1", at: new Date().toISOString(), actor: "Nora Al-Kuwari", message: `Opened ${gc(128)} for Msheireb Properties and recorded the advance.`, entityId: gc(128) },
    { id: "act-2", at: new Date().toISOString(), actor: "Mariam Hassan", message: `Recorded today's part payment on ${gc(121)}.`, entityId: gc(121) },
    { id: "act-3", at: new Date().toISOString(), actor: "Saoud Al-Kaabi", message: `${gc(127)} is out for delivery to Aspire Zone.`, entityId: gc(127) },
    { id: "act-4", at: new Date().toISOString(), actor: "Khalid Al-Mannai", message: `${gc(123)} is on the quality bench and already past the delivery date.`, entityId: gc(123) },
    { id: "act-5", at: new Date().toISOString(), actor: "Aisha Khan", message: `Mockup for ${gc(122)} is with Katara Hospitality.`, entityId: gc(122) },
    { id: "act-6", at: new Date().toISOString(), actor: "Ravi Menon", message: `${gc(125)} is split across printing, engraving, and packing.`, entityId: gc(125) },
  ]

  return {
    version: DB_VERSION,
    revision: 0,
    users,
    customers,
    orders,
    quotations,
    payments,
    deliveries,
    activities,
    suppliers,
    stocks,
    moves,
    purchases,
    expenses,
    tasks,
  }
}
