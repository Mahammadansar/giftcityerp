import { Link } from "react-router-dom"
import { ARTWORK_LABEL, formatDate, payLabel, payState, payTone, pendingOf, qar, quoteMoney, STAGE_LABEL, stageTone } from "../../domain.ts"
import { useBooks } from "../../store.tsx"
import { Pill } from "../../components/ui.tsx"

export function PortalHome() {
  const { db, user } = useBooks()
  const orders = db.orders.filter((order) => order.customerId === user.customerId)
  const quotes = db.quotations.filter((quote) => quote.customerId === user.customerId)
  const owed = orders.reduce((sum, order) => sum + pendingOf(db, order), 0)
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{user.title}</h1>
          <p className="sub">Quotations, artwork, and where each order is. You still owe {qar(owed)}.</p>
        </div>
      </header>
      <div className="stack">
        {orders.map((order) => {
          const state = payState(db, order)
          return (
            <Link key={order.id} className="card" to={`/portal/orders/${order.id}`}>
              <div className="card-head">
                <h2>{order.id}</h2>
                <Pill tone={stageTone(order.stage)}>{STAGE_LABEL[order.stage]}</Pill>
              </div>
              <p className="muted">{order.items.map((item) => `${item.qty} × ${item.name}`).join(" · ")}</p>
              <p>Deliver by {formatDate(order.deliveryDate)} · <Pill tone={payTone(state)}>{payLabel(state)}</Pill> · artwork {ARTWORK_LABEL[order.artworkStatus]}</p>
            </Link>
          )
        })}
        {!orders.length ? <p className="empty">No orders yet.</p> : null}
      </div>
      <article className="card">
        <h2>Quotations</h2>
        <ul className="timeline">
          {quotes.map((quote) => (
            <li key={quote.id}><strong>{quote.id} · {quote.status}</strong><span>{qar(quoteMoney(quote).total)} · valid until {formatDate(quote.validUntil)}</span></li>
          ))}
          {!quotes.length ? <li>No quotations on this account.</li> : null}
        </ul>
      </article>
    </div>
  )
}
