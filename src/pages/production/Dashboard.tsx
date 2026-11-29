import { Link } from "react-router-dom"
import { customerName, formatDate, isOverdue, ITEM_LABEL, todayISO } from "../../domain.ts"
import { useBooks } from "../../store.tsx"
import { ProductTrack } from "../../components/ui.tsx"
import type { Order } from "../../types.ts"

function queueFor(role: string, orders: Order[]) {
  if (role === "designer") return orders.filter((order) => order.stage === "design" || order.stage === "artwork_approved")
  if (role === "production_staff") return orders.filter((order) => ["materials", "production", "qc", "packing"].includes(order.stage))
  return orders
}

export function ProductionDashboard() {
  const { db, user } = useBooks()
  const today = todayISO()
  const orders = queueFor(user.role, db.orders)
  const cards = [
    ["Awaiting production", orders.filter((order) => order.stage === "confirmed").length],
    ["Artwork open", orders.filter((order) => order.artworkStatus === "awaiting" || order.artworkStatus === "in_review").length],
    ["Design", orders.filter((order) => order.stage === "design").length],
    ["Printing", orders.filter((order) => order.items.some((item) => item.stage === "printing")).length],
    ["Manufacturing", orders.filter((order) => order.items.some((item) => item.stage === "manufacturing")).length],
    ["Quality check", orders.filter((order) => order.stage === "qc").length],
    ["Packing", orders.filter((order) => order.stage === "packing").length],
    ["Ready for dispatch", orders.filter((order) => order.stage === "ready").length],
    ["Delayed", orders.filter((order) => isOverdue(order, today)).length],
  ]
  const spotlight = db.orders.find((order) => order.stage === "production" && new Set(order.items.map((item) => item.stage)).size > 1)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Floor</h1>
          <p className="sub">What the workshop has in hand today, {formatDate(today)}.</p>
        </div>
        <Link className="btn" to="/production/board">Open the workflow</Link>
      </header>
      <section className="kpis">
        {cards.map(([label, value]) => (
          <article key={String(label)} className={label === "Delayed" && Number(value) > 0 ? "kpi alert" : "kpi"}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </section>
      {spotlight ? (
        <article className="card">
          <div className="card-head">
            <h2>{spotlight.id} · {customerName(db, spotlight.customerId)} · {spotlight.items.length} product types</h2>
            <Link className="btn small" to={`/production/orders/${spotlight.id}`}>Update lines</Link>
          </div>
          <ProductTrack items={spotlight.items} showPrices={false} />
        </article>
      ) : null}
      <article className="card">
        <h2>Due or late</h2>
        <ul className="timeline">
          {orders.filter((order) => order.stage !== "delivered" && order.deliveryDate <= today).map((order) => (
            <li key={order.id}>
              <Link to={`/production/orders/${order.id}`}><strong>{order.id} · {customerName(db, order.customerId)}</strong></Link>
              <span>{order.items.map((item) => ITEM_LABEL[item.stage]).join(" · ")} · due {formatDate(order.deliveryDate)}</span>
            </li>
          ))}
        </ul>
      </article>
    </div>
  )
}
