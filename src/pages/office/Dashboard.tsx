import { Link } from "react-router-dom"
import {
  businessBrief,
  collected,
  customerName,
  formatDate,
  formatLong,
  greeting,
  isOverdue,
  notices,
  orderMoney,
  pendingOf,
  personName,
  qar,
  STAGE_LABEL,
  stageTone,
  todayISO,
} from "../../domain.ts"
import { useBooks } from "../../store.tsx"
import { Meter, Pill, ProductTrack } from "../../components/ui.tsx"

export function OfficeDashboard() {
  const { db, user } = useBooks()
  const today = todayISO()
  const mine = user.role === "sales_executive"
  const orders = mine ? db.orders.filter((order) => order.salespersonId === user.id) : db.orders
  const payments = mine ? db.payments.filter((payment) => orders.some((order) => order.id === payment.orderId)) : db.payments
  const month = today.slice(0, 7)
  const monthOrders = orders.filter((order) => order.createdAt.startsWith(month))
  const monthPayments = payments.filter((payment) => payment.date.startsWith(month))
  const monthValue = monthOrders.reduce((sum, order) => sum + orderMoney(order).total, 0)
  const monthProfit = monthOrders.reduce((sum, order) => sum + orderMoney(order).profit, 0)
  const pending = orders.reduce((sum, order) => sum + pendingOf(db, order), 0)
  const overdue = orders.filter((order) => isOverdue(order, today))
  const ready = orders.filter((order) => order.stage === "ready")
  const inProduction = orders.filter((order) => ["production", "qc", "packing"].includes(order.stage))
  const notStarted = orders.filter((order) => ["confirmed", "design", "artwork_approved", "materials"].includes(order.stage))
  const artwork = orders.filter((order) => order.stage !== "delivered" && (order.artworkStatus === "awaiting" || order.artworkStatus === "in_review"))
  const floorLate = overdue.filter((order) => ["design", "artwork_approved", "materials", "production", "qc", "packing"].includes(order.stage))
  const shortages = orders.filter((order) => order.items.some((item) => item.shortage))
  const spotlight = orders.find((order) => order.stage === "production" && new Set(order.items.map((item) => item.stage)).size > 1)
  const highlights = [
    artwork.length ? `${artwork.length} order${artwork.length === 1 ? "" : "s"} awaiting artwork approval` : "",
    floorLate.length ? `${floorLate.length} order${floorLate.length === 1 ? "" : "s"} delayed on the floor` : "",
    ready.length ? `${ready.length} order${ready.length === 1 ? "" : "s"} ready for dispatch` : "",
    pending > 0 ? `${qar(pending)} outstanding from customers` : "",
    shortages.length ? `${shortages.length} order${shortages.length === 1 ? "" : "s"} short on materials` : "",
  ].filter(Boolean)

  const kpis = [
    ["Total orders", String(orders.length), "Everything on the books"],
    ["Today's orders", String(orders.filter((order) => order.createdAt === today).length), formatLong(today)],
    ["Total revenue", qar(orders.reduce((sum, order) => sum + orderMoney(order).total, 0)), "Confirmed order value"],
    ["Amount collected", qar(payments.reduce((sum, payment) => sum + payment.amount, 0)), "Advances and balances"],
    ["Pending payments", qar(pending), "Still to collect"],
    ["Production pending", String(notStarted.length), "Not on the machines yet"],
    ["In production", String(inProduction.length), "Printing, QC, or packing"],
    ["Ready for delivery", String(ready.length), "Waiting for a driver"],
    ["Delivered orders", String(orders.filter((order) => order.stage === "delivered").length), "Closed with the customer"],
    ["Overdue orders", String(overdue.length), "Past the delivery date"],
  ]

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{greeting()}, {user.name.split(" ")[0]}.</h1>
          <p className="sub">{mine ? "This is your book only." : "Gift City, from the desk you are standing at."}</p>
        </div>
      </header>

      <section className="summary">
        <div>
          <p className="eyebrow">Daily business summary</p>
          <p className="summary-date">{formatLong(today)}</p>
        </div>
        <div className="summary-stats">
          <div><span>New orders</span><strong>{orders.filter((order) => order.createdAt === today).length}</strong></div>
          <div><span>Payments received</span><strong>{qar(payments.filter((payment) => payment.date === today).reduce((sum, payment) => sum + payment.amount, 0))}</strong></div>
          <div><span>Orders completed</span><strong>{orders.filter((order) => order.deliveredOn === today).length}</strong></div>
          <div><span>Pending deliveries</span><strong>{orders.filter((order) => order.stage === "ready" || order.stage === "out_for_delivery").length}</strong></div>
        </div>
        <div>
          <p className="eyebrow">Today's highlights</p>
          <ul className="highlights">
            {highlights.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      </section>

      {(user.role === "ceo" || user.role === "admin") ? (
        <article className="card">
          <div className="card-head">
            <h2>Business brief</h2>
            <Link className="btn small" to="/office/alerts">{notices(db).length} alerts</Link>
          </div>
          {businessBrief(db, today).map((line) => <p key={line}>{line}</p>)}
        </article>
      ) : null}

      <section className="answers">
        <article className="answer"><span>Business this month</span><strong>{qar(monthValue)}</strong><em>Orders opened in {today.slice(0, 7)}</em></article>
        <article className="answer"><span>Collected this month</span><strong>{qar(monthPayments.reduce((sum, payment) => sum + payment.amount, 0))}</strong><em>Money dated this month</em></article>
        <article className="answer"><span>Still pending</span><strong>{qar(pending)}</strong><em>Across open and closed orders</em></article>
        <article className="answer"><span>Estimated profit</span><strong>{qar(monthProfit)}</strong><em>This month's orders, after item cost</em></article>
      </section>

      <section className="kpis">
        {kpis.map(([label, value, hint]) => (
          <article key={label} className={label === "Overdue orders" || label === "Pending payments" ? "kpi alert" : "kpi"}>
            <span>{label}</span>
            <strong>{value}</strong>
            <em>{hint}</em>
          </article>
        ))}
      </section>

      <section className="grid-2">
        <article className="card">
          <div className="card-head"><h2>Where the work sits</h2></div>
          {(["confirmed", "design", "artwork_approved", "materials", "production", "qc", "packing", "ready", "out_for_delivery", "delivered"] as const).map((stage) => (
            <Meter key={stage} label={STAGE_LABEL[stage]} value={orders.filter((order) => order.stage === stage).length} max={Math.max(orders.length, 1)} />
          ))}
        </article>
        <article className="card stack">
          <div className="card-head"><h2>Needs a decision</h2></div>
          {overdue.slice(0, 4).map((order) => (
            <Link key={order.id} to={`/office/orders/${order.id}`}>
              <strong>{order.id}</strong> · {customerName(db, order.customerId)}
              <div className="muted">Due {formatDate(order.deliveryDate)} · <Pill tone={stageTone(order.stage)}>{STAGE_LABEL[order.stage]}</Pill></div>
            </Link>
          ))}
          {ready.slice(0, 3).map((order) => (
            <Link key={order.id} to={`/office/orders/${order.id}`}>
              <strong>{order.id}</strong> is packed for {customerName(db, order.customerId)}
            </Link>
          ))}
          {!overdue.length && !ready.length ? <p className="empty">Nothing is late or waiting on a driver.</p> : null}
        </article>
      </section>

      {spotlight ? (
        <article className="card">
          <div className="card-head">
            <h2>{spotlight.id} · {customerName(db, spotlight.customerId)}</h2>
            <Link className="btn small" to={`/office/orders/${spotlight.id}`}>Open order</Link>
          </div>
          <p className="muted">{spotlight.items.length} product types · {personName(db, spotlight.salespersonId)} · {qar(orderMoney(spotlight).total)} with {qar(collected(db, spotlight.id))} collected</p>
          <ProductTrack items={spotlight.items} showPrices={false} />
        </article>
      ) : null}

      <article className="card">
        <div className="card-head"><h2>Latest activity</h2></div>
        <ul className="timeline">
          {db.activities.slice(0, 6).map((activity) => (
            <li key={activity.id}>
              <strong>{activity.actor}</strong>
              <span>{activity.message}</span>
            </li>
          ))}
        </ul>
      </article>
    </div>
  )
}
