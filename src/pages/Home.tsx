// One home page per kind of work. Which one a person gets follows their permissions.
import { useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { explain } from "../api.ts"
import { formatDate, ITEM_LABEL, isOverdue, payLabel, payTone, QC_ITEMS, STAGES, stageTone } from "../domain.ts"
import type { HomeView, OrderSummary } from "../shared/api.ts"
import { canOpen, HOME_TITLES, homeKind, orderListPath, orderPath, type HomeKind } from "../shared/navigation.ts"
import { can, canAdvance, covers } from "../shared/permissions.ts"
import { useCompany, useUser } from "../store.tsx"
import { useResource } from "../useResource.ts"
import { PagePending, Pill } from "../components/ui.tsx"

export function Home() {
  const { user } = useUser()
  const kind = homeKind(user)
  // The route guard sends someone with no home elsewhere before this renders.
  return kind ? <Desk kind={kind} /> : null
}

export function Overview() {
  return <Desk kind="overview" />
}

const SUBTITLES: Record<HomeKind, string> = {
  "my-orders": "Where your orders are, what needs your approval, and your invoices.",
  pipeline: "Quotations, orders, and money still owed across the team.",
  "my-work": "Your customers, quotations, and orders.",
  payments: "Money received, and who still owes it.",
  overview: "How the business is doing today.",
  production: "Jobs on the floor, quality checks, and what is late.",
  artwork: "Orders still waiting on artwork.",
  "work-items": "Product lines waiting on your step.",
  deliveries: "What has to leave, and what has arrived.",
  stock: "What is short, and what is on the shelf.",
  summary: "What your role can see.",
}

function Desk({ kind }: { kind: HomeKind }) {
  const { user } = useUser()
  const { data, loadError, reload } = useResource<HomeView>("/home")
  const Body = DESKS[kind]
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{kind === "summary" ? `Hello, ${user.name}` : HOME_TITLES[kind]}</h1>
          <p className="sub">{SUBTITLES[kind]}</p>
        </div>
      </header>
      {!data ? (
        <PagePending error={loadError} retry={reload} />
      ) : (
        <>
          {loadError ? <p className="banner" role="alert">{loadError} Showing the last saved figures.</p> : null}
          <Body view={data} reload={reload} />
        </>
      )}
    </div>
  )
}

interface DeskProps {
  view: HomeView
  reload: () => Promise<void>
}

// ---- shared pieces ----

function Tiles({ items }: { items: ([string, ReactNode, string] | false)[] }) {
  const shown = items.filter((item) => item !== false)
  if (!shown.length) return null
  return (
    <section className="answers" aria-label="Figures">
      {shown.map(([label, value, note]) => <article className="answer" key={label}><span>{label}</span><strong>{value}</strong><em>{note}</em></article>)}
    </section>
  )
}

/** A column's heading and how to draw its cell. false leaves the column out. */
type Column<T> = [string, (item: T) => ReactNode] | false

/** A titled table. With nothing to show it says so. */
function Panel<T>({ title, empty, items, id, columns }: { title: string; empty: string; items: T[]; id: (item: T) => string; columns: Column<T>[] }) {
  const shown = columns.filter((column) => column !== false)
  return (
    <section className="stack">
      <h2>{title}</h2>
      {!items.length ? (
        <div className="card state"><strong>{empty}</strong></div>
      ) : (
        <div className="table-wrap card">
          <table className="table">
            <thead><tr>{shown.map(([label]) => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>
              {items.map((item) => <tr key={id(item)}>{shown.map(([label, cell]) => <td key={label}>{cell(item)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

const byId = (item: { id: string }) => item.id

function OrderRef({ id }: { id: string }) {
  const { user } = useUser()
  const path = orderPath(user, id)
  return path ? <Link to={path}><strong>{id}</strong></Link> : <strong>{id}</strong>
}

function Due({ order, today }: { order: OrderSummary; today: string }) {
  const late = isOverdue(order, today)
  return <span className={late ? "late" : ""}>{formatDate(order.deliveryDate)}{late ? " · late" : ""}</span>
}

function Stage({ order }: { order: OrderSummary }) {
  const { company } = useCompany()
  return <Pill tone={stageTone(order.stage)}>{company.stages[order.stage].label}</Pill>
}

/** Orders with their stage and date, and what is pending for someone who sees money. */
function Orders({ title, empty, orders, today }: { title: string; empty: string; orders: OrderSummary[]; today: string }) {
  const { user } = useUser()
  const { cash } = useCompany()
  const money = can(user, "prices.view")
  return (
    <Panel
      title={title}
      empty={empty}
      items={orders}
      id={byId}
      columns={[
        ["Order", (order) => <OrderRef id={order.id} />],
        ["Customer", (order) => order.customer?.company],
        ["Stage", (order) => <Stage order={order} />],
        ["Delivery date", (order) => <Due order={order} today={today} />],
        money && ["Pending", (order) => (order.money ? cash(order.money.pending) : "—")],
      ]}
    />
  )
}

function StageCounts({ orders }: { orders: OrderSummary[] }) {
  const { user } = useUser()
  const { company } = useCompany()
  const list = orderListPath(user)
  return (
    <section className="stack">
      <h2>Orders by stage</h2>
      {!orders.length ? (
        <div className="card state"><strong>No orders yet.</strong></div>
      ) : (
        <div className="chips">
          {STAGES.map((stage) => {
            const text = `${company.stages[stage].label} · ${orders.filter((order) => order.stage === stage).length}`
            return list ? <Link key={stage} className="chip" to={`${list}?stage=${stage}`}>{text}</Link> : <span key={stage} className="chip">{text}</span>
          })}
        </div>
      )}
    </section>
  )
}

const open = (orders: OrderSummary[]) => orders.filter((order) => order.stage !== "delivered")
const late = (view: HomeView) => view.orders.filter((order) => isOverdue(order, view.today))
const owing = (orders: OrderSummary[]) => orders.filter((order) => (order.money?.pending ?? 0) > 0)
/** Added in hundredths, so no fraction is lost. */
const total = (amounts: number[]) => amounts.reduce((sum, amount) => sum + Math.round(amount * 100), 0) / 100
const owed = (orders: OrderSummary[]) => total(orders.map((order) => order.money?.pending ?? 0))

function Quotes({ title, quotes }: { title: string; quotes: NonNullable<HomeView["quotes"]> }) {
  const { user } = useUser()
  const { cash } = useCompany()
  const money = can(user, "prices.view")
  return (
    <Panel
      title={title}
      empty="No quotations yet."
      items={quotes}
      id={byId}
      columns={[
        ["Quotation", (quote) => <strong>{quote.id}</strong>],
        ["Customer", (quote) => quote.company],
        ["Status", (quote) => <Pill tone={quote.status === "converted" || quote.status === "approved" ? "good" : "info"}>{quote.status[0]!.toUpperCase() + quote.status.slice(1)}</Pill>],
        ["Valid until", (quote) => formatDate(quote.validUntil)],
        money && ["Value", (quote) => (quote.total === undefined ? "—" : cash(quote.total))],
      ]}
    />
  )
}

function Customers({ title, customers }: { title: string; customers: NonNullable<HomeView["customers"]> }) {
  return (
    <Panel
      title={title}
      empty="No customers yet."
      items={customers}
      id={byId}
      columns={[
        ["Company", (row) => <strong>{row.company}</strong>],
        ["Contact", (row) => row.contact],
        ["Phone", (row) => row.phone],
      ]}
    />
  )
}

// ---- the desks ----

function BusinessOverview({ view }: DeskProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const month = view.orders.filter((order) => order.createdAt.startsWith(view.today.slice(0, 7)))
  return (
    <>
      <Tiles
        items={[
          view.collected !== undefined && ["Cash collected today", cash(view.collected.today), formatDate(view.today)],
          view.collected !== undefined && ["Collected this month", cash(view.collected.month), "Payments dated this month"],
          can(user, "prices.view") && ["Amount owed", cash(owed(view.orders)), `${owing(view.orders).length} orders with a balance`],
          can(user, "cost.view") && ["Profit this month", cash(total(month.map((order) => order.money?.profit ?? 0))), "Orders opened this month, after item cost"],
          ["Open orders", open(view.orders).length, "Not yet delivered"],
          ["Late orders", late(view).length, "Past the delivery date"],
        ]}
      />
      <StageCounts orders={view.orders} />
      <Orders title="Late orders" empty="Nothing is past its delivery date." orders={late(view)} today={view.today} />
    </>
  )
}

function Pipeline({ view }: DeskProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const live = view.quotes?.filter((quote) => quote.status !== "converted")
  const dues = owing(view.orders)
  const sellers = [...new Map(dues.map((order) => [order.salesperson?.id ?? "", order.salesperson?.name ?? "Unassigned"]))]
  return (
    <>
      <Tiles
        items={[
          live !== undefined && ["Open quotations", live.length, "Not yet turned into orders"],
          ["Open orders", open(view.orders).length, "Not yet delivered"],
          ["Late orders", late(view).length, "Past the delivery date"],
          can(user, "prices.view") && ["Team dues", cash(owed(view.orders)), `${dues.length} orders with a balance`],
        ]}
      />
      {view.quotes ? <Quotes title="Quotations" quotes={view.quotes} /> : null}
      <StageCounts orders={view.orders} />
      {can(user, "prices.view") ? (
        <Panel
          title="Dues by salesperson"
          empty="Nobody owes anything."
          items={sellers.map(([id, name]) => ({ id, name, orders: dues.filter((order) => (order.salesperson?.id ?? "") === id) }))}
          id={byId}
          columns={[
            ["Salesperson", (seller) => <strong>{seller.name}</strong>],
            ["Orders", (seller) => seller.orders.length],
            ["Owed", (seller) => cash(owed(seller.orders))],
          ]}
        />
      ) : null}
      <Orders title="Open orders" empty="No open orders." orders={open(view.orders)} today={view.today} />
    </>
  )
}

function MyWork({ view }: DeskProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const orders = view.orders.filter((order) => order.salesperson?.id === user.id)
  const quotes = view.quotes?.filter((quote) => quote.salespersonId === user.id)
  const customers = view.customers?.filter((row) => row.salespersonId === user.id)
  return (
    <>
      <Tiles
        items={[
          customers !== undefined && ["My customers", customers.length, "On your book"],
          ["My open orders", open(orders).length, "Not yet delivered"],
          ["Late", orders.filter((order) => isOverdue(order, view.today)).length, "Past the delivery date"],
          can(user, "prices.view") && ["Still to collect", cash(owed(orders)), `${owing(orders).length} orders with a balance`],
        ]}
      />
      <Orders title="My orders" empty="You have no open orders." orders={open(orders)} today={view.today} />
      {quotes ? <Quotes title="My quotations" quotes={quotes} /> : null}
      {customers ? <Customers title="My customers" customers={customers} /> : null}
    </>
  )
}

function MoneyDesk({ view }: DeskProps) {
  const { cash } = useCompany()
  const payments = view.payments
  if (!payments) return <div className="card state"><strong>Your role cannot see payments.</strong></div>
  return (
    <>
      <Tiles
        items={[
          ["Collected today", cash(payments.collectedToday), formatDate(payments.today)],
          ["Collected this month", cash(payments.collectedThisMonth), "Payments dated this month"],
          ["Total owed", cash(payments.outstanding), `${payments.ordersWithBalance} orders with a balance`],
        ]}
      />
      <Panel
        title="Who owes us"
        empty="Nobody owes anything. Every order is paid."
        items={payments.owing}
        id={byId}
        columns={[
          ["Order date", (row) => formatDate(row.createdAt)],
          ["Order", (row) => <OrderRef id={row.id} />],
          ["Customer", (row) => row.company],
          ["Pending", (row) => <strong>{cash(row.pending)}</strong>],
        ]}
      />
      <Panel
        title="Recent payments"
        empty="No payment recorded yet."
        items={payments.payments.slice(0, 8)}
        id={byId}
        columns={[
          ["Date", (payment) => formatDate(payment.date)],
          ["Order", (payment) => <OrderRef id={payment.orderId} />],
          ["Customer", (payment) => payment.company],
          ["Method", (payment) => payment.method],
          ["Amount", (payment) => <>{cash(payment.amount)} {payment.voidedAt ? <Pill tone="bad">Void</Pill> : null}</>],
        ]}
      />
    </>
  )
}

function ProductionBoard({ view }: DeskProps) {
  const checks = view.orders.filter((order) => order.stage === "qc")
  return (
    <>
      <Tiles
        items={[
          ["Open jobs", open(view.orders).length, "Not yet delivered"],
          ["Quality checks waiting", checks.length, "At the quality check"],
          ["Late jobs", late(view).length, "Past the delivery date"],
        ]}
      />
      <StageCounts orders={view.orders} />
      <Panel
        title="Quality checks waiting"
        empty="No job is waiting for a quality check."
        items={checks}
        id={byId}
        columns={[
          ["Order", (order) => <OrderRef id={order.id} />],
          ["Customer", (order) => order.customer?.company],
          ["Checks ticked", (order) => `${QC_ITEMS.filter((item) => order.qc[item.key]).length} of ${QC_ITEMS.length}`],
          ["Delivery date", (order) => <Due order={order} today={view.today} />],
        ]}
      />
      <Orders title="Late jobs" empty="No job is late." orders={late(view)} today={view.today} />
    </>
  )
}

function ArtworkQueue({ view }: DeskProps) {
  const { user } = useUser()
  const mine = open(view.orders).filter((order) => covers(user, "artwork.edit", order.salesperson?.id ?? ""))
  const groups = [
    ["awaiting", "Waiting for artwork", "No order is waiting for artwork."],
    ["in_review", "With the customer", "Nothing is with a customer."],
    ["approved", "Approved, waiting to be locked", "Nothing is waiting to be locked."],
  ] as const
  return (
    <>
      <Tiles items={groups.map(([status, title]) => [title, mine.filter((order) => order.artworkStatus === status).length, "Open orders"])} />
      {groups.map(([status, title, empty]) => (
        <Panel
          key={status}
          title={title}
          empty={empty}
          items={mine.filter((order) => order.artworkStatus === status)}
          id={byId}
          columns={[
            ["Order", (order) => <OrderRef id={order.id} />],
            ["Customer", (order) => order.customer?.company],
            ["Note", (order) => order.artworkNote || "—"],
            ["Delivery date", (order) => <Due order={order} today={view.today} />],
          ]}
        />
      ))}
    </>
  )
}

function WorkItems({ view }: DeskProps) {
  const { user } = useUser()
  // "Your step" is any stage this person may move an order on from.
  const rows = view.orders
    .filter((order) => canAdvance(user, order.stage))
    .flatMap((order) => order.items.filter((item) => item.stage !== "ready").map((item) => ({ order, item })))
  return (
    <>
      <Tiles items={[["Lines waiting", rows.length, "Not yet ready"], ["Orders", new Set(rows.map((row) => row.order.id)).size, "With lines waiting"]]} />
      <Panel
        title="Product lines"
        empty="Nothing is waiting on your step."
        items={rows}
        id={({ order, item }) => `${order.id}-${item.id}`}
        columns={[
          ["Order", ({ order }) => <OrderRef id={order.id} />],
          ["Product", ({ item }) => `${item.qty} × ${item.name}`],
          ["Line", ({ item }) => ITEM_LABEL[item.stage]],
          ["Order stage", ({ order }) => <Stage order={order} />],
          ["Delivery date", ({ order }) => <Due order={order} today={view.today} />],
        ]}
      />
    </>
  )
}

function DeliveryDay({ view }: DeskProps) {
  const { user } = useUser()
  const leaving = view.orders.filter((order) => order.stage === "ready" || order.stage === "out_for_delivery")
  const due = leaving.filter((order) => order.deliveryDate <= view.today)
  const later = leaving.filter((order) => order.deliveryDate > view.today)
  const done = view.orders.filter((order) => order.deliveredOn === view.today)
  const table = (title: string, empty: string, orders: OrderSummary[]) => (
    <Panel
      title={title}
      empty={empty}
      items={orders}
      id={byId}
      columns={[
        ["Order", (order) => <OrderRef id={order.id} />],
        ["Customer", (order) => order.customer?.company],
        ["Driver", (order) => order.delivery?.driver || "Not assigned"],
        ["Stage", (order) => <Stage order={order} />],
        ["Delivery date", (order) => <Due order={order} today={view.today} />],
      ]}
    />
  )
  return (
    <>
      <Tiles items={[["To deliver", due.length, "Due today or overdue"], ["Coming up", later.length, "Ready, due later"], ["Delivered today", done.length, formatDate(view.today)]]} />
      {canOpen(user, "/production/deliveries") ? <div><Link className="btn primary" to="/production/deliveries">Open deliveries</Link></div> : null}
      {table("Due today or overdue", "Nothing has to leave today.", due)}
      {table("Coming up", "Nothing else is ready.", later)}
      {table("Delivered today", "Nothing has been delivered today.", done)}
    </>
  )
}

function StockList({ view }: DeskProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const shortages = open(view.orders).flatMap((order) => order.items.filter((item) => item.shortage).map((item) => ({ order, item })))
  const stock = view.stock ?? []
  const low = stock.filter((item) => item.onHand - item.reserved < 0 || item.onHand <= item.reorderLevel)
  const cost = can(user, "cost.view")
  return (
    <>
      <Tiles items={[["Order shortages", shortages.length, "Product lines short of material"], view.stock !== undefined && ["Running low", low.length, "At or below the reorder level"]]} />
      <Panel
        title="Shortages on open orders"
        empty="No open order is short of material."
        items={shortages}
        id={({ order, item }) => `${order.id}-${item.id}`}
        columns={[
          ["Order", ({ order }) => <OrderRef id={order.id} />],
          ["Product", ({ item }) => `${item.qty} × ${item.name}`],
          ["What is short", ({ item }) => item.shortage],
          ["Delivery date", ({ order }) => <Due order={order} today={view.today} />],
        ]}
      />
      {view.stock ? (
        <Panel
          title="Stock"
          empty="No stock has been recorded. Entering stock is not built yet."
          items={stock}
          id={byId}
          columns={[
            ["Item", (item) => <><strong>{item.name}</strong> <span className="muted">{item.sku}</span> {low.includes(item) ? <Pill tone="bad">Low</Pill> : null}</>],
            ["On hand", (item) => `${item.onHand} ${item.unit}`],
            ["Reserved", (item) => item.reserved],
            ["Reorder at", (item) => item.reorderLevel],
            ["Supplier", (item) => item.supplier || "—"],
            cost && ["Buying price", (item) => (item.purchasePrice === undefined ? "—" : cash(item.purchasePrice))],
          ]}
        />
      ) : null}
    </>
  )
}

function MyOrders({ view, reload }: DeskProps) {
  const { user, request } = useUser()
  const { company, cash } = useCompany()
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const waiting = open(view.orders).filter((order) => order.artworkStatus === "awaiting" || order.artworkStatus === "in_review")
  const mayApprove = can(user, "artwork.approve")

  async function approve(id: string) {
    setBusy(id)
    setError("")
    try {
      await request("PATCH", `/orders/${encodeURIComponent(id)}`, { artworkStatus: "approved" })
      await reload()
    } catch (failure) {
      setError(explain(failure))
    } finally {
      setBusy("")
    }
  }

  return (
    <>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <Panel
        title="Artwork waiting for approval"
        empty="Nothing is waiting for your approval."
        items={waiting}
        id={byId}
        columns={[
          ["Order", (order) => <OrderRef id={order.id} />],
          ["Note", (order) => order.artworkNote || "—"],
          ["Delivery date", (order) => <Due order={order} today={view.today} />],
          mayApprove && ["Approval", (order) => <button type="button" className="btn small primary" disabled={busy === order.id} onClick={() => void approve(order.id)}>{busy === order.id ? "Saving…" : "Approve artwork"}</button>],
        ]}
      />
      <Panel
        title="Order status"
        empty="You have no orders yet."
        items={view.orders}
        id={byId}
        columns={[
          ["Order", (order) => <OrderRef id={order.id} />],
          ["Status", (order) => <Stage order={order} />],
          ["Delivery date", (order) => <Due order={order} today={view.today} />],
        ]}
      />
      {can(user, "prices.view") ? (
        <Panel
          title="Invoices"
          empty="No invoices yet."
          items={view.orders.flatMap((order) => (order.money && order.payStatus ? [{ id: order.id, money: order.money, status: order.payStatus }] : []))}
          id={byId}
          columns={[
            ["Invoice", (invoice) => <strong>{invoice.id.replace(/^[^-]+/, company.invoicePrefix)}</strong>],
            ["Order", (invoice) => <OrderRef id={invoice.id} />],
            ["Total", (invoice) => cash(invoice.money.total)],
            ["Paid", (invoice) => cash(invoice.money.paid)],
            ["Pending", (invoice) => cash(invoice.money.pending)],
            ["Status", (invoice) => <Pill tone={payTone(invoice.status)}>{payLabel(invoice.status)}</Pill>],
          ]}
        />
      ) : null}
    </>
  )
}

/** Built from whatever the role is allowed to see. */
function Summary({ view }: DeskProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const orders = can(user, "orders.view")
  const nothing = !orders && !view.customers && !view.quotes && !view.stock && !view.payments
  if (nothing) return <div className="card state"><strong>There are no figures for your role. Use the menu to open your pages.</strong></div>
  return (
    <>
      <Tiles
        items={[
          orders && ["Open orders", open(view.orders).length, "Not yet delivered"],
          orders && ["Late orders", late(view).length, "Past the delivery date"],
          orders && can(user, "prices.view") && ["Amount owed", cash(owed(view.orders)), `${owing(view.orders).length} orders with a balance`],
          view.payments !== undefined && ["Collected today", cash(view.payments.collectedToday), formatDate(view.today)],
        ]}
      />
      {orders ? <StageCounts orders={view.orders} /> : null}
      {orders ? <Orders title="Open orders" empty="No open orders." orders={open(view.orders)} today={view.today} /> : null}
      {view.quotes ? <Quotes title="Quotations" quotes={view.quotes} /> : null}
      {view.customers ? <Customers title="Customers" customers={view.customers} /> : null}
      {view.stock ? <StockList view={view} reload={async () => undefined} /> : null}
    </>
  )
}

const DESKS: Record<HomeKind, (props: DeskProps) => ReactNode> = {
  "my-orders": MyOrders,
  pipeline: Pipeline,
  "my-work": MyWork,
  payments: MoneyDesk,
  overview: BusinessOverview,
  production: ProductionBoard,
  artwork: ArtworkQueue,
  "work-items": WorkItems,
  deliveries: DeliveryDay,
  stock: StockList,
  summary: Summary,
}
