import type { Grants, RoleKind } from "./shared/permissions.ts"
import type { CompanySettings } from "./shared/settings.ts"

/** The id of one of a company's roles. */
export type Role = string

export type Portal = "office" | "production"

export type OrderStage =
  | "confirmed"
  | "design"
  | "artwork_approved"
  | "materials"
  | "production"
  | "qc"
  | "packing"
  | "ready"
  | "out_for_delivery"
  | "delivered"

export type ItemStage =
  | "pending"
  | "design"
  | "printing"
  | "manufacturing"
  | "qc"
  | "packing"
  | "ready"

export type ArtworkStatus = "awaiting" | "in_review" | "approved" | "locked"

export type PayState = "unpaid" | "partial" | "paid"

export type QuoteStatus = "draft" | "sent" | "approved" | "rejected" | "converted"

/** One of the company's own payment methods. */
export type PayMethod = string

export type QcFlag = "design" | "quantity" | "logo" | "print" | "damage" | "packaging"

export interface User {
  id: string
  name: string
  email: string
  role: Role
  title: string
  customerId?: string
  /** From the person's role. A customer belongs to someone the company sells to. */
  kind: RoleKind
  roleName: string
  grants: Grants
  /** A disabled account cannot sign in. */
  active: boolean
}

export type DemoUser = Pick<User, "id" | "name" | "email" | "role" | "title" | "customerId">

export interface Customer {
  id: string
  company: string
  contact: string
  phone: string
  email: string
  address: string
  sector: string
  /** The salesperson who owns this customer. */
  salespersonId: string
  /** Switched off customers keep their history but cannot get new orders or quotations. */
  active: boolean
}

export interface LineDraft {
  /** The company's product this line was picked from. A typed product has none and reserves no materials. */
  productId?: string
  name: string
  category: string
  qty: number
  unitPrice: number
  unitCost: number
  technique: string
}

/** An extra line on an order or quotation, such as printing. It is not a product, so it reserves nothing and has no stage. */
export interface Charge {
  description: string
  qty: number
  rate: number
}

export interface OrderItem extends LineDraft {
  id: string
  stage: ItemStage
  shortage: string
}

export interface QcCheck {
  design: boolean
  quantity: boolean
  logo: boolean
  print: boolean
  damage: boolean
  packaging: boolean
  approvedBy: string
  approvedAt: string
}

export interface Order {
  id: string
  customerId: string
  salespersonId: string
  createdAt: string
  deliveryDate: string
  deliveredOn: string
  stage: OrderStage
  items: OrderItem[]
  charges: Charge[]
  discount: number
  vatRate: number
  instructions: string
  address: string
  artworkStatus: ArtworkStatus
  artworkNote: string
  productionTeam: string
  qc: QcCheck
  quotationId: string
  /** Set once the order is cancelled. It stays on record and can no longer change. */
  cancelledAt?: string
  cancelledBy?: string
  cancelReason?: string
}

export interface Payment {
  id: string
  orderId: string
  amount: number
  date: string
  method: PayMethod
  note: string
  recordedBy: string
  /** Set once the payment is voided. It stays on record but no longer counts. */
  voidedAt?: string
  voidedBy?: string
  voidReason?: string
}

export interface Quotation {
  id: string
  customerId: string
  salespersonId: string
  createdAt: string
  validUntil: string
  status: QuoteStatus
  items: LineDraft[]
  charges: Charge[]
  discount: number
  /** The VAT percentage, frozen when the quotation is sent. */
  vatRate: number
  notes: string
  orderId: string
}

export interface Delivery {
  id: string
  orderId: string
  driver: string
  contact: string
  phone: string
  packages: number
  area: string
  scheduledDate: string
  status: "scheduled" | "out" | "delivered"
  deliveredAt: string
  proofNote: string
  signature: string
  proofPhoto: string
}

export interface Activity {
  id: string
  at: string
  actor: string
  message: string
  entityId: string
}

export interface Supplier {
  id: string
  name: string
  contact: string
  phone: string
  email: string
  category: string
}

/** One material in a product's bill of materials: how much one unit of the product takes. */
export interface Material {
  stockId: string
  qty: number
}

/** Something the company sells. qty is the quantity a new order line starts with. */
export interface Product extends Omit<LineDraft, "productId"> {
  id: string
  materials: Material[]
}

/** Material held for an order line: held while the order is open, used on delivery, released on cancel. */
export interface Reservation {
  orderId: string
  itemId: string
  stockId: string
  qty: number
  status: "held" | "used" | "released"
}

export interface StockItem {
  id: string
  sku: string
  name: string
  unit: string
  onHand: number
  /** True while onHand is an estimate. A stock count clears it. Nothing else does. */
  onHandEstimated: boolean
  damaged: number
  reorderLevel: number
  purchasePrice: number
  /** A reference price for the material. Null when none is set. Orders use the product's price, not this. */
  sellingPrice: number | null
  supplierId: string
}

export interface StockMove {
  id: string
  stockId: string
  date: string
  /** "count" holds the difference a stock count found, so its quantity can be negative. */
  kind: "in" | "damage" | "used" | "returned" | "count"
  qty: number
  note: string
  actor: string
  orderId: string
  purchaseId: string
}

export interface PurchaseLine {
  id: string
  stockId: string
  qty: number
  unitCost: number
  received: number
}

export type PurchaseStatus = "sent" | "partly_received" | "received" | "cancelled"

export interface Purchase {
  id: string
  supplierId: string
  createdAt: string
  expectedOn: string
  status: PurchaseStatus
  note: string
  lines: PurchaseLine[]
}

export type ExpenseCategory = "production" | "delivery" | "overhead" | "supplier"

export interface Expense {
  id: string
  date: string
  category: ExpenseCategory
  amount: number
  note: string
  orderId: string
  supplierId: string
  purchaseId: string
  recordedBy: string
}

export interface Task {
  id: string
  orderId: string
  title: string
  assigneeId: string
  due: string
  status: "open" | "doing" | "done"
  createdAt: string
}

export interface Db {
  version: number
  revision: number
  /** The company these books belong to. */
  settings: CompanySettings
  /** The highest number handed out so far, keyed by "PREFIX-year". */
  numbers: Record<string, number>
  users: User[]
  customers: Customer[]
  orders: Order[]
  quotations: Quotation[]
  payments: Payment[]
  deliveries: Delivery[]
  activities: Activity[]
  suppliers: Supplier[]
  products: Product[]
  stocks: StockItem[]
  reservations: Reservation[]
  moves: StockMove[]
  purchases: Purchase[]
  expenses: Expense[]
  tasks: Task[]
}
