import { useEffect, useState } from "react"
import { Link, useParams } from "react-router-dom"
import {
  advanceBlocker,
  ARTWORK_LABEL,
  canAdvance,
  canOffice,
  canQc,
  canSeePrices,
  customerName,
  formatDate,
  ITEM_LABEL,
  ITEM_STAGES,
  nextActionLabel,
  QC_ITEMS,
  qcPassed,
  STAGE_LABEL,
  todayISO,
} from "../../domain.ts"
import { advanceOrder, setArtwork, setItemStage, toggleQc } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Field, Pill, ProductTrack } from "../../components/ui.tsx"
import type { ArtworkStatus, ItemStage } from "../../types.ts"

export function WorkOrder() {
  const { id } = useParams()
  const { db, user, run } = useBooks()
  const order = db.orders.find((row) => row.id === id)
  const [error, setError] = useState("")
  const [note, setNote] = useState(order?.artworkNote ?? "")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setNote(order?.artworkNote ?? "")
  }, [order?.id, order?.artworkNote])
  if (!order) return <div className="page"><h1>Job not found</h1></div>
  const blocker = advanceBlocker(order, db)
  const allowed = canAdvance(user.role, order.stage)
  const showPrices = canSeePrices(user.role)

  async function act(task: Parameters<typeof run>[0]) {
    setBusy(true)
    const result = await run(task)
    setBusy(false)
    setError(result.error ?? "")
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{STAGE_LABEL[order.stage]}</p>
          <h1>{order.id}</h1>
          <p className="sub">{customerName(db, order.customerId)} · deliver {formatDate(order.deliveryDate)} · {order.productionTeam}</p>
        </div>
        {canOffice(user.role) ? <Link className="btn" to={`/office/orders/${order.id}`}>Open in the office</Link> : null}
      </header>
      {order.deliveryDate < todayISO() && order.stage !== "delivered" ? <p className="banner">This job is past its delivery date.</p> : null}
      <section className="grid-2">
        <article className="card stack">
          <h2>Product lines</h2>
          <ProductTrack items={order.items} showPrices={showPrices} />
          {order.items.map((item) => (
            <Field key={item.id} label={`${item.name} stage`}>
              <select
                value={item.stage}
                onChange={(event) => void act((current) => setItemStage(current, user, order.id, item.id, event.target.value as ItemStage))}
              >
                {ITEM_STAGES.map((stage) => <option key={stage} value={stage}>{ITEM_LABEL[stage]}</option>)}
              </select>
            </Field>
          ))}
        </article>
        <article className="card stack">
          <h2>Next step</h2>
          <p>{order.instructions || "No special instructions."}</p>
          {blocker ? <p className="form-error">{blocker}</p> : null}
          {order.stage !== "delivered" ? (
            <button type="button" className="btn primary" disabled={busy || !allowed || Boolean(blocker)} onClick={() => void act((current) => advanceOrder(current, user, order.id))}>
              {allowed ? nextActionLabel(order.stage) : "Waiting on another desk"}
            </button>
          ) : <Pill tone="good">Delivered</Pill>}
          <Field label={`Artwork · ${ARTWORK_LABEL[order.artworkStatus]}`}>
            <select value={order.artworkStatus} onChange={(event) => void act((current) => setArtwork(current, user, order.id, event.target.value as ArtworkStatus, note))}>
              {Object.entries(ARTWORK_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          <Field label="Artwork note">
            <textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <button type="button" className="btn small" disabled={busy} onClick={() => void act((current) => setArtwork(current, user, order.id, order.artworkStatus, note))}>Save note</button>
          <h2>Quality check</h2>
          {qcPassed(order.qc) ? <p>Signed by {order.qc.approvedBy} on {formatDate(order.qc.approvedAt)}.</p> : <p className="muted">The supervisor signs this before packing.</p>}
          <div className="checks">
            {QC_ITEMS.map((item) => (
              <label key={item.key}>
                <input type="checkbox" checked={order.qc[item.key]} disabled={!canQc(user.role) || busy} onChange={() => void act((current) => toggleQc(current, user, order.id, item.key))} />
                {item.label}
              </label>
            ))}
          </div>
          {error ? <p className="form-error">{error}</p> : null}
        </article>
      </section>
    </div>
  )
}
