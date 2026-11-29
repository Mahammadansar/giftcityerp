import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import {
  advanceBlocker,
  ARTWORK_LABEL,
  canAdvance,
  canProduction,
  canRecordPayment,
  canSell,
  collected,
  customerOf,
  formatDate,
  formatWhen,
  nextActionLabel,
  orderMoney,
  personName,
  STAGE_LABEL,
  stageTone,
  todayISO,
} from "../../domain.ts"
import { addPayment, advanceOrder, overrideStage, setArtwork } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { DocumentSheet, Field, MoneyCard, Pill, ProductTrack } from "../../components/ui.tsx"
import type { OrderStage, PayMethod } from "../../types.ts"

const METHODS: PayMethod[] = ["Bank transfer", "Cash", "Card", "Cheque"]

export function OrderDetail() {
  const { id } = useParams()
  const { db, user, run } = useBooks()
  const order = db.orders.find((row) => row.id === id)
  const [amount, setAmount] = useState("")
  const [method, setMethod] = useState<PayMethod>("Bank transfer")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  if (!order) return <div className="page"><h1>Order not found</h1></div>
  if (user.role === "sales_executive" && order.salespersonId !== user.id) {
    return <div className="page"><h1>This order is on another book.</h1></div>
  }
  const customer = customerOf(db, order.customerId)
  const paid = collected(db, order.id)
  const blocker = advanceBlocker(order, db)
  const payments = db.payments.filter((payment) => payment.orderId === order.id)
  const activity = db.activities.filter((entry) => entry.entityId === order.id)

  async function savePayment() {
    setBusy(true)
    const result = await run((current) => addPayment(current, user, { orderId: order!.id, amount: Number(amount), method, note, date: todayISO() }))
    setBusy(false)
    if (result.error) setError(result.error)
    else {
      setAmount("")
      setNote("")
      setError("")
    }
  }

  async function act(mutate: Parameters<typeof run>[0]) {
    setBusy(true)
    const result = await run(mutate)
    setBusy(false)
    setError(result.error ?? "")
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{customer?.company}</p>
          <h1>{order.id}</h1>
          <p className="sub">{customer?.contact} · {customer?.phone}</p>
        </div>
        <div className="row-actions no-print">
          <Pill tone={stageTone(order.stage)}>{STAGE_LABEL[order.stage]}</Pill>
          <button type="button" className="btn" onClick={() => window.print()}>Print invoice</button>
          {canProduction(user.role) ? <Link className="btn" to={`/production/orders/${order.id}`}>Open on the floor</Link> : null}
        </div>
      </header>
      <section className="grid-2">
        <article className="card stack no-print">
          <div className="split">
            <span className="muted">Sales · {personName(db, order.salespersonId)}</span>
            <span className="muted">Team · {order.productionTeam}</span>
          </div>
          <p>Opened {formatDate(order.createdAt)} · Deliver by <strong className={order.stage !== "delivered" && order.deliveryDate < todayISO() ? "late" : ""}>{formatDate(order.deliveryDate)}</strong></p>
          <p>{order.address}</p>
          {order.instructions ? <p>{order.instructions}</p> : null}
          <h2>Products</h2>
          <ProductTrack items={order.items} showPrices />
          <h2>Artwork · {ARTWORK_LABEL[order.artworkStatus]}</h2>
          <p>{order.artworkNote || "No artwork note yet."}</p>
          {canSell(user.role) && order.artworkStatus !== "approved" && order.artworkStatus !== "locked" ? (
            <button type="button" className="btn" disabled={busy} onClick={() => void act((current) => setArtwork(current, user, order.id, "approved", order.artworkNote))}>Customer approved the artwork</button>
          ) : null}
          {order.stage === "confirmed" && canAdvance(user.role, order.stage) ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => void act((current) => advanceOrder(current, user, order.id))}>{nextActionLabel(order.stage)}</button>
          ) : null}
          {(user.role === "ceo" || user.role === "admin") ? (
            <Field label="Owner override">
              <select value={order.stage} onChange={(event) => void act((current) => overrideStage(current, user, order.id, event.target.value as OrderStage))}>
                {Object.entries(STAGE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </Field>
          ) : null}
          {error ? <p className="form-error">{error}</p> : null}
        </article>
        <article className="card no-print">
          <MoneyCard db={db} order={order} />
          {canRecordPayment(user.role) && paid + 0.5 < orderMoney(order).total ? (
            <div className="fields" style={{ marginTop: 16 }}>
              <div className="fields two">
                <Field label="Amount (QAR)"><input type="number" min={0} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
                <Field label="Method">
                  <select value={method} onChange={(event) => setMethod(event.target.value as PayMethod)}>
                    {METHODS.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Advance, balance, receipt no." /></Field>
              <button type="button" className="btn primary" disabled={busy} onClick={() => void savePayment()}>Record payment</button>
            </div>
          ) : null}
          <h2 style={{ marginTop: 18 }}>Receipts</h2>
          <ul className="timeline">
            {payments.map((payment) => (
              <li key={payment.id}><strong>{payment.method} · {formatDate(payment.date)}</strong><span>{payment.note || "Receipt"} · {payment.recordedBy}</span></li>
            ))}
            {!payments.length ? <li>No money recorded yet.</li> : null}
          </ul>
        </article>
      </section>
      <article className="card">
        <DocumentSheet
          kind="Invoice"
          number={order.id.replace("GC", "INV")}
          date={order.createdAt}
          party={customer?.company ?? ""}
          address={order.address}
          lines={order.items}
          discount={order.discount}
          vatRate={order.vatRate}
          paid={paid}
          notes={order.instructions}
        />
      </article>
      {blocker && order.stage !== "delivered" ? <p className="banner no-print">{blocker}</p> : null}
      <article className="card no-print">
        <h2>Activity</h2>
        <ul className="timeline">
          {activity.map((entry) => <li key={entry.id}><strong>{entry.actor} · {formatWhen(entry.at)}</strong><span>{entry.message}</span></li>)}
          {!activity.length ? <li>No activity on this order yet.</li> : null}
        </ul>
      </article>
    </div>
  )
}
