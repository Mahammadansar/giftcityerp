// Hand-built records for rule tests. The seed's dates move with today, so these do not depend on it.
import { emptyQc } from "../src/domain.ts"
import { GIFT_CITY_SETTINGS } from "../src/data/giftcity.ts"
import type { Db, Delivery, Order, OrderItem, Payment } from "../src/types.ts"

export function item(over: Partial<OrderItem> = {}): OrderItem {
  return { id: "li-1", name: "Metal pen", category: "Writing", qty: 10, unitPrice: 10, unitCost: 4, technique: "Engraving", stage: "pending", shortage: "", ...over }
}

export function order(over: Partial<Order> = {}): Order {
  return {
    id: "T-1", customerId: "c-1", salespersonId: "u-1", createdAt: "2030-01-01", deliveryDate: "2030-02-01", deliveredOn: "",
    stage: "confirmed", items: [item()], charges: [], discount: 0, vatRate: 0, instructions: "", address: "Doha",
    artworkStatus: "awaiting", artworkNote: "", productionTeam: "", qc: emptyQc(), quotationId: "", ...over,
  }
}

export function delivery(over: Partial<Delivery> = {}): Delivery {
  return { id: "D-1", orderId: "T-1", driver: "", contact: "", phone: "", packages: 1, area: "", scheduledDate: "2030-02-01", status: "scheduled", deliveredAt: "", proofNote: "", signature: "", proofPhoto: "", ...over }
}

export function payment(amount: number, over: Partial<Payment> = {}): Payment {
  return { id: `P-${amount}`, orderId: "T-1", amount, date: "2030-01-02", method: "Cash", note: "", recordedBy: "Test", ...over }
}

export function books(over: Partial<Db> = {}): Db {
  return { version: 2, revision: 0, settings: GIFT_CITY_SETTINGS, numbers: {}, users: [], customers: [], orders: [], quotations: [], payments: [], deliveries: [], activities: [], products: [], suppliers: [], stocks: [], reservations: [], moves: [], purchases: [], expenses: [], tasks: [], ...over }
}
