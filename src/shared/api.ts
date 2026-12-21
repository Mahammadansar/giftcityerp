// What the API sends and the screens read. Optional money fields are absent for roles that may not see them.
import type { Grants, PermissionKey, RoleKind, Scope } from "./permissions.ts"
import type { Activity, Charge, Customer, Delivery, LineDraft, Material, Order, OrderItem, OrderStage, Payment, PayState, Product, Purchase, PurchaseLine, QuoteStatus, StockItem, StockMove, Supplier, User } from "../types.ts"

export interface OrderMoney {
  gross: number
  discount: number
  net: number
  vat: number
  total: number
  paid: number
  pending: number
  cost?: number
  profit?: number
}

export type OrderItemView = Omit<OrderItem, "unitPrice" | "unitCost"> & { unitPrice?: number; unitCost?: number }

/** A charge with its amount worked out. Someone who may not see prices gets none. */
export type ChargeView = Charge & { amount: number }

interface OrderBase extends Omit<Order, "items" | "charges" | "discount" | "vatRate"> {
  items: OrderItemView[]
  charges: ChargeView[]
  discount?: number
  vatRate?: number
  money?: OrderMoney
  payStatus?: PayState
  customer: Pick<Customer, "id" | "company" | "contact" | "phone"> | null
  salesperson: Pick<User, "id" | "name"> | null
}

/** A row in GET /api/orders. */
export interface OrderSummary extends OrderBase {
  delivery: Pick<Delivery, "status" | "driver"> | null
}

/** An order that still owes money. */
export interface BalanceRow {
  id: string
  customerId: string
  company: string
  createdAt: string
  total: number
  paid: number
  pending: number
}

export type PaymentRow = Payment & { customerId: string; company: string }

/** GET /api/payments. Voided payments are listed but left out of every figure. */
export interface PaymentsView {
  /** The server's date, which "collected today" and the latest allowed payment date follow. */
  today: string
  collectedToday: number
  collectedThisMonth: number
  outstanding: number
  ordersWithBalance: number
  /** Orders with a balance, oldest first. */
  owing: BalanceRow[]
  /** Every payment, newest first. */
  payments: PaymentRow[]
}

/** A customer in GET /api/customers. owed is present only for someone who may see prices. */
export interface CustomerRow extends Customer {
  ownerName: string
  /** Orders this person can see for the customer. */
  orders: number
  owed?: number
}

/** GET /api/customers */
export interface CustomersView {
  customers: CustomerRow[]
  /** Who may own a customer. Sent only to someone who can change owners. */
  owners: Pick<User, "id" | "name">[]
  canAdd: boolean
  canEdit: boolean
  /** Manages all customers: can change the owner, and can keep a duplicate. */
  manageAll: boolean
}

export interface CustomerOrderRow {
  id: string
  createdAt: string
  deliveryDate: string
  stage: Order["stage"]
  cancelled: boolean
  total?: number
  paid?: number
  pending?: number
}

export interface CustomerLogin {
  id: string
  name: string
  email: string
  active: boolean
}

/** GET /api/customers/:id, and the answer to every change. */
export interface CustomerView {
  customer: CustomerRow
  orders: CustomerOrderRow[]
  /** Newest first. Absent for someone who may not see prices. */
  payments?: Payment[]
  owed?: number
  activity: Activity[]
  canEdit: boolean
  manageAll: boolean
  owners: Pick<User, "id" | "name">[]
  /** Customer logins on this company. Sent only to someone who manages users. */
  logins?: CustomerLogin[]
  /** Customer logins on another company, which could be moved here. */
  otherLogins?: (CustomerLogin & { company: string })[]
}

/** A row in GET /api/quotations. state is the status, or expired once the validity date has passed. */
export interface QuoteRow {
  id: string
  customerId: string
  company: string
  salespersonId: string
  ownerName: string
  createdAt: string
  validUntil: string
  status: QuoteStatus
  state: QuoteStatus | "expired"
  orderId: string
  lines: number
  total: number
}

/** GET /api/quotations */
export interface QuotationsView {
  quotations: QuoteRow[]
  /** Customers who have a quotation this person can see, for the filter. */
  customers: Pick<Customer, "id" | "company">[]
  /** Who holds quotations. Sent only to someone who manages all of them. */
  owners: Pick<User, "id" | "name">[]
  canAdd: boolean
  manageAll: boolean
}

export interface QuoteLineView {
  productId: string
  name: string
  category: string
  technique: string
  qty: number
  unitPrice: number
  /** Only for someone who may see cost. */
  unitCost?: number
  total: number
}

export interface QuoteMoney {
  gross: number
  discount: number
  net: number
  vat: number
  total: number
  cost?: number
  profit?: number
}

/** GET /api/quotations/:id, and the answer to every change. */
export interface QuotationView {
  quote: QuoteRow & { notes: string; vatRate: number; discount: number }
  items: QuoteLineView[]
  charges: ChargeView[]
  money: QuoteMoney
  /** The order made from it, when this person can see that order. */
  order: { id: string; stage: Order["stage"]; cancelled: boolean } | null
  activity: Activity[]
  /** Where the quotation can go next, for this person. */
  moves: QuoteStatus[]
  canEdit: boolean
  canConvert: boolean
  /** Only the validity can change: the quotation has left draft. */
  validityOnly: boolean
  manageAll: boolean
  owners: Pick<User, "id" | "name">[]
}

/** GET /api/quotations/options: what the form needs. */
export interface QuoteOptions {
  today: string
  vatRate: number
  customers: Pick<Customer, "id" | "company">[]
  owners: Pick<User, "id" | "name">[]
  manageAll: boolean
  catalog: { productId: string; name: string; category: string; technique: string; qty: number; unitPrice: number; unitCost?: number; reserves: boolean }[]
}

/** What the printed invoice shows, returned by POST /api/orders/:id/invoice. The number and date never change once issued. */
export interface InvoiceView {
  /** As printed, such as INV-26-00001. */
  number: string
  date: string
  /** The quotation the order came from, otherwise the order, as printed. */
  reference: string
  party: string
  address: string
  lines: { name: string; qty: number; unitPrice: number }[]
  charges: ChargeView[]
  money: Pick<OrderMoney, "gross" | "discount" | "vat" | "total">
  vatRate: number
}

/** One order in full, returned by GET /api/orders/:id and by every change. */
export interface OrderDetailView extends OrderBase {
  delivery: Delivery | null
  payments: Payment[]
  activity: Activity[]
  /** Why the order cannot move to the next stage yet, or "". */
  blocker: string
}

/** A user as shown on the access screen, with what the person looking may do to them. */
export interface ManagedUser extends Pick<User, "id" | "name" | "email" | "role" | "roleName" | "title" | "customerId" | "active"> {
  /** Whether their access is within the viewer's reach, so they can be changed at all. */
  manageable: boolean
  /** False for the last active person who can manage users or roles, and for anyone already disabled. */
  canDisable: boolean
  /** The WhatsApp number for stage notices, or "". Sent only to people who manage users. */
  phone: string
  /** Who recorded that the person agreed to WhatsApp messages, and when. Null when they have not. */
  whatsappConsent: { at: string; by: string } | null
  /** The person turned WhatsApp messages off themselves, so only they can turn them back on. */
  whatsappWithdrawn: boolean
  /** Whether a message could be sent to the person now, and if not, why in plain words. Never the number. */
  whatsappNow: { canReceive: boolean; reason: string }
  /** The test message check. Null for a customer login and for anyone who cannot manage WhatsApp. */
  whatsappTest: WhatsAppTest | null
}

/** One person's test message state, for people with whatsapp.manage. */
export interface WhatsAppTest {
  /** Whether a test can be sent now. When not, reason says why. */
  allowed: boolean
  reason: string
  /** The server runs the mock provider, so nothing really leaves it. */
  mock: boolean
  /** The latest test sent to this person. Waiting means queued or being retried. */
  last: { at: string; status: "waiting" | "sent" | "failed"; error: string } | null
}

/** GET /api/profile: the signed-in person, and nobody else. */
export interface ProfileView {
  name: string
  /** Staff only. A customer login sees its name and password and nothing more. */
  staff: {
    email: string
    title: string
    roleName: string
    /** What the person's role lets them do, in plain words. Read only. */
    permissions: { group: string; label: string; own: boolean }[]
    whatsapp: {
      /** The person's own number, set by an admin. Read only here. */
      phone: string
      /** When the agreement was recorded, and who recorded it. Null when not agreed. */
      consent: { at: string; by: string } | null
      /** The person turned messages off themselves. */
      withdrawn: boolean
      /** Whether the company has linked its WhatsApp number. The number itself is never sent. */
      companyLinked: boolean
      /** The stages the company's rules would tell this person about, with the company's wording. */
      stages: { stage: OrderStage; label: string }[]
    }
  } | null
}

/** One row of an import preview that would change something, or cannot be imported. */
export interface ImportRowView {
  /** The row's number in the Excel file. */
  line: number
  action: "new" | "update" | "error"
  /** The record, such as a company name or a stock code, when the row says which. */
  label: string
  /** For an update: what would change, in plain words. */
  changes: string[]
  /** For an error: why, in plain words. */
  problem: string
}

/** POST /api/{customers,stock}/import/preview. Nothing is saved. */
export interface ImportPreview {
  counts: { new: number; update: number; unchanged: number; error: number }
  rows: ImportRowView[]
  /** Columns in the file that the import does not read. */
  ignored: string[]
  note: string
}

/** POST /api/{customers,stock}/import/confirm */
export interface ImportResult {
  added: number
  updated: number
  skipped: number
}

/** GET /api/access/users */
export interface AccessUsers {
  users: ManagedUser[]
  /** assignable is false for a role with more access than the viewer may hand out. */
  roles: { id: string; name: string; kind: RoleKind; assignable: boolean }[]
  customers: Pick<Customer, "id" | "company">[]
}

export interface PermissionRow {
  key: PermissionKey
  group: string
  label: string
  /** Can be limited to the person's own records. */
  own: boolean
  /** Set when a customer role may hold it. */
  customer?: Scope
  customerOnly: boolean
}

/** GET /api/access/roles */
export interface AccessRoles {
  roles: { id: string; name: string; kind: RoleKind; grants: Grants }[]
  permissions: PermissionRow[]
}

/** A row of GET /api/access/activity. */
export interface AuditEntry {
  id: string
  at: string
  actor: string
  action: string
  target: string
  oldValue: string
  newValue: string
}

/**
 * purchasePrice needs cost.view. sellingPrice needs prices.view. margin is selling minus buying price, with its
 * percent of the selling price, and needs both. A margin is null while either price is missing.
 */
export type StockRow = Omit<StockItem, "purchasePrice" | "sellingPrice"> & {
  reserved: number
  supplier: string
  purchasePrice?: number
  sellingPrice?: number | null
  margin?: number | null
  marginPercent?: number | null
}

/** What a material is called, sent along wherever only its id is stored. */
interface MaterialName {
  material: string
  unit: string
}

export type ProductView = Omit<Product, "unitPrice" | "unitCost" | "materials"> & { unitPrice?: number; unitCost?: number; materials: (Material & MaterialName)[] }

export type PurchaseView = Omit<Purchase, "lines"> & {
  supplier: string
  lines: (Omit<PurchaseLine, "unitCost"> & MaterialName & { unitCost?: number })[]
  total?: number
}

/**
 * GET /api/stock, and the answer to every change there. Products come to anyone who may open the
 * page. The rest needs permission to see stock.
 */
export interface StockView {
  today: string
  products: ProductView[]
  materials?: StockRow[]
  /** The latest movements, newest first. */
  moves?: (StockMove & MaterialName)[]
  purchases?: PurchaseView[]
  suppliers?: Supplier[]
}

export interface OrderOptions {
  customers: Pick<Customer, "id" | "company" | "address">[]
  salespeople: Pick<User, "id" | "name">[]
  /** The company's products, ready to add to an order. reserves is false for one with no bill of materials. */
  catalog: (LineDraft & { reserves: boolean })[]
}

// ---- WhatsApp stage notices ----

export type WhatsAppStatus = "not_linked" | "connecting" | "connected" | "logged_out"
export type RuleTarget = "role" | "user" | "sales_owner"

/** Who hears about one stage. targetId is a role id, a user id, or "" for the order's salesperson. */
export interface NotificationRule {
  stage: OrderStage
  kind: RuleTarget
  targetId: string
  enabled: boolean
}

export interface NoticeRow {
  id: string
  createdAt: string
  /** A test message belongs to no order, so orderId and stage are empty for it. */
  kind: "stage" | "test"
  orderId: string
  stage: OrderStage | ""
  /** The person's name and their number with all but the last digits hidden. */
  recipient: string
  number: string
  status: "queued" | "sent" | "failed"
  attempts: number
  sentAt: string
  error: string
}

/** GET /api/access/whatsapp, for people with whatsapp.manage. */
export interface WhatsAppView {
  /** False when the server has no WHATSAPP_AUTH_KEY or runs no WhatsApp connections. */
  available: boolean
  /** "mock" sends nothing. */
  provider: string
  status: WhatsAppStatus
  numberHint: string
  linkedAt: string
  lastError: string
  /** An SVG of the QR code to scan while linking, or "". */
  qr: string
  limits: { hourly: number; daily: number; maxHourly: number; maxDaily: number }
  rules: (NotificationRule & { label: string; people: number; reachable: number })[]
  targets: { roles: { id: string; name: string }[]; users: { id: string; name: string }[] }
  stages: { id: OrderStage; label: string }[]
  /** The latest notices, newest first. */
  recent: NoticeRow[]
  /** Notices that failed in the last seven days. */
  failed: number
}

// ---- required materials ----

/** One order line that takes some of a material. need is the whole line: the quantity ordered times what one unit takes. */
export interface MaterialNeed {
  orderId: string
  itemId: string
  line: string
  deliveryDate: string
  stage: OrderStage
  /** How many units of the product the line orders. */
  ordered: number
  need: number
}

/** What the orders shown need of one material, against what is on the shelf. Never carries a price. */
export interface RequiredMaterial {
  id: string
  sku: string
  name: string
  unit: string
  /** What the orders shown need. */
  required: number
  onHand: number
  onHandEstimated: boolean
  /** Held for all open orders. */
  reserved: number
  available: number
  /** How much all open orders together need beyond what is on hand, whatever the filters. Zero when covered. */
  short: number
  needs: MaterialNeed[]
}

/** A line that reserves nothing, so no material is counted for it. */
export interface UnplannedLine {
  orderId: string
  itemId: string
  line: string
  ordered: number
  deliveryDate: string
  stage: OrderStage
  /** typed: the name was typed over the product. no_bill: the product lists no materials. */
  reason: "typed" | "no_bill"
}

export interface RequiredMaterialsView {
  /** The open orders that match the filters. */
  orders: number
  materials: RequiredMaterial[]
  unplanned: UnplannedLine[]
}

// ---- material requests ----

/** received is worked out from the purchase the request was ordered on. It is never stored. */
export type MaterialRequestStatus = "requested" | "ordered" | "received" | "declined" | "cancelled"

/** A production manager's ask for the store to buy a material. It carries no price or cost. */
export interface MaterialRequest {
  id: string
  stockId: string
  sku: string
  material: string
  unit: string
  qty: number
  /** The date the material is wanted by, or empty. */
  neededBy: string
  note: string
  status: MaterialRequestStatus
  requestedBy: string
  /** The person who asked, so only they are offered Cancel. */
  requestedById: string
  requestedAt: string
  decidedBy: string
  declineReason: string
  /** The purchase it was ordered on, while it is still waiting or once it has arrived. */
  purchaseId: string
}

export interface MaterialRequestsView {
  requests: MaterialRequest[]
  /** Every material that can be asked for, with no price. */
  materials: { id: string; sku: string; name: string; unit: string }[]
  /** Requests the store still has to act on. */
  waiting: number
}

// ---- dashboard ----


/** Each part is present only if the person's permissions allow it. A part that is left out carries no figure at all. */
export interface DashboardView {
  /** When the server worked these numbers out, as an instant. */
  generatedAt: string
  /** Today in the company's time zone. */
  today: string
  /** Needs orders.view. */
  orders?: {
    open: number
    late: number
    deliveredThisMonth: number
    /** Open orders at each stage, every open stage listed. */
    byStage: { stage: OrderStage; count: number }[]
    /** Orders created in each of the last 12 months, cancelled orders left out. */
    created: { month: string; count: number }[]
    /** Delivered orders with a delivery date recorded, in the last 12 months, against the date promised. */
    onTime: { onTime: number; late: number; rate: number | null; leftOut: number }
    lateOrders: { id: string; customer: string; deliveryDate: string; daysLate: number; stage: OrderStage }[]
  }
  /** Needs payments.view and prices.view. */
  collected?: {
    today: number
    month: number
    last30: { date: string; amount: number }[]
    months: { month: string; amount: number }[]
    byMethod: { method: string; amount: number }[]
  }
  /** Needs payments.view and prices.view. */
  dues?: {
    owed: number
    whoOwesMost: { customerId: string; name: string; owed: number }[]
    ageing: { label: string; amount: number; orders: number }[]
  }
  /** Needs prices.view. The last 12 months, cancelled orders left out. */
  sales?: {
    topCustomers: { customerId: string; name: string; value: number; orders: number }[]
    salespeople: { userId: string; name: string; value: number; orders: number }[]
  }
  /** Needs quotations.view. A snapshot of today, not a trend: quotations keep no history of their status. */
  quotations?: {
    waiting: number
    funnel: { status: "draft" | "sent" | "approved" | "converted" | "rejected" | "expired"; count: number }[]
    /** Converted, out of those no longer a draft. */
    conversionRate: number | null
  }
  /** Needs stock.view. */
  stock?: {
    short: { id: string; name: string; unit: string; short: number; onHand: number; onHandEstimated: boolean }[]
    low: { id: string; name: string; unit: string; onHand: number; reorderLevel: number; onHandEstimated: boolean }[]
  }
}

// ---- attendance ----

/** Times are the company's own clock, HH:MM. */
export interface AttendanceSession {
  id: string
  in: string
  out: string
  inOffice: string
  outOffice: string
  inDistance: number | null
  outDistance: number | null
  corrected: boolean
  /** What was changed by hand, and why, oldest first. */
  history: string[]
}

/** in: checked in now. missed: no check out. waiting: not in yet today. none: not counted as absent. */
export type AttendanceStatus = "in" | "done" | "missed" | "absent" | "off" | "waiting" | "none"

export interface AttendanceRow {
  userId: string
  name: string
  date: string
  status: AttendanceStatus
  sessions: AttendanceSession[]
  lateMinutes: number
  /** Worked, over the sessions that have a check out. */
  minutes: number
  /** A holiday's name, or "". */
  holiday: string
}

export interface AttendanceDay {
  date: string
  today: string
  rows: AttendanceRow[]
}

export interface AttendanceMonth {
  month: string
  userId: string
  people: { id: string; name: string }[]
  rows: AttendanceRow[]
  totals: { present: number; absent: number; late: number; minutes: number }
}

export interface AttendanceMe {
  userId: string
  company: string
  name: string
  today: string
  /** none: not set up and not allowed yet. setup: may register now. registered: ready. */
  phone: "none" | "setup" | "registered"
  next: "in" | "out"
  /** The time of the open check in, or "". */
  since: string
  days: AttendanceRow[]
}

export interface AttendancePerson {
  id: string
  name: string
  roleName: string
  tracked: boolean
  /** When the phone was registered, or "". */
  registeredAt: string
  /** Until when a phone may be registered, or "". */
  setupUntil: string
}

export interface AttendanceTry {
  id: string
  at: string
  name: string
  action: string
  reason: string
  distance: number | null
  accuracy: number | null
}

export interface AttendanceRules {
  startTime: string
  graceMinutes: number
  /** Days of the week, 0 for Sunday. */
  weeklyOff: number[]
  holidays: { date: string; name: string }[]
  maxAccuracyM: number
}

export interface AttendanceOffice {
  id: string
  name: string
  latitude: number
  longitude: number
  radiusM: number
}

export interface AttendanceSettings {
  rules: AttendanceRules
  offices: AttendanceOffice[]
  timezone: string
  canSetTimezone: boolean
}
