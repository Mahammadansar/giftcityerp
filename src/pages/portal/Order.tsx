import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import { ARTWORK_LABEL, collected, formatDate, orderMoney, payLabel, payState, qar, STAGE_LABEL, STAGES } from "../../domain.ts"
import { setArtwork } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { DocumentSheet } from "../../components/ui.tsx"

export function PortalOrder() {
  const { id } = useParams()
  const { db, user, run } = useBooks()
  const order = db.orders.find((row) => row.id === id && row.customerId === user.customerId)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  if (!order) {
    return <div className="page"><h1>That order is not on your account.</h1><Link to="/portal">Back</Link></div>
  }
  const shown = order
  const paid = collected(db, shown.id)
  const money = orderMoney(shown)
  const receipts = db.payments.filter((payment) => payment.orderId === shown.id)
  const stageIndex = STAGES.indexOf(shown.stage)
  const canApprove = shown.artworkStatus === "awaiting" || shown.artworkStatus === "in_review"

  async function approve() {
    setBusy(true)
    const result = await run((current) => setArtwork(current, user, shown.id, "approved", shown.artworkNote))
    setBusy(false)
    setError(result.error ?? "")
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{payLabel(payState(db, order))}</p>
          <h1>{order.id}</h1>
          <p className="sub">Deliver by {formatDate(order.deliveryDate)} · {ARTWORK_LABEL[order.artworkStatus]}</p>
        </div>
        <button type="button" className="btn no-print" onClick={() => window.print()}>Download invoice</button>
      </header>
      <article className="card no-print">
        <h2>Status</h2>
        <div className="rail">
          {STAGES.map((stage, index) => (
            <span key={stage} className={index < stageIndex ? "done" : index === stageIndex ? "on" : ""}>{STAGE_LABEL[stage]}</span>
          ))}
        </div>
      </article>
      <section className="grid-2">
        <article className="card no-print">
          <h2>Products</h2>
          <ul className="timeline">
            {order.items.map((item) => <li key={item.id}><strong>{item.qty} × {item.name}</strong><span>{qar(item.qty * item.unitPrice)}</span></li>)}
          </ul>
          {order.instructions ? <p>{order.instructions}</p> : null}
          {canApprove ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => void approve()}>Approve artwork</button>
          ) : <p>Artwork: {order.artworkNote || ARTWORK_LABEL[order.artworkStatus]}</p>}
          {error ? <p className="form-error">{error}</p> : null}
        </article>
        <article className="card no-print">
          <h2>Receipts</h2>
          <p><strong>{qar(money.total)}</strong> order · {qar(paid)} collected · {qar(Math.max(0, money.total - paid))} pending</p>
          <ul className="timeline">
            {receipts.map((payment) => <li key={payment.id}><strong>{qar(payment.amount)} · {payment.method}</strong><span>{formatDate(payment.date)} · {payment.note || "Receipt"}</span></li>)}
            {!receipts.length ? <li>No receipt yet.</li> : null}
          </ul>
        </article>
      </section>
      <article className="card">
        <DocumentSheet
          kind="Invoice"
          number={order.id.replace("GC", "INV")}
          date={order.createdAt}
          party={user.title}
          address={order.address}
          lines={order.items}
          discount={order.discount}
          vatRate={order.vatRate}
          paid={paid}
          notes={order.instructions}
        />
      </article>
    </div>
  )
}
