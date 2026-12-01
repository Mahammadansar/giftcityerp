import { useEffect, useState } from "react"
import { Link, useParams } from "react-router-dom"
import {
  ARTWORK_LABEL,
  formatDate,
  ITEM_LABEL,
  ITEM_STAGES,
  QC_ITEMS,
  qcPassed,
} from "../../domain.ts"
import { canOffice, canQc } from "../../shared/permissions.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useOrder } from "../../useResource.ts"
import { Field, ProductTrack } from "../../components/ui.tsx"
import { NextStep, OrderPending, StageTimeline } from "../../components/order.tsx"
import type { ArtworkStatus, ItemStage } from "../../types.ts"

export function WorkOrder() {
  const { id = "" } = useParams()
  // A new key per order, so one job's half-typed note never carries to another.
  return <Job key={id} id={id} />
}

function Job({ id }: { id: string }) {
  const { user } = useUser()
  const { order, loadError, reload, error, failed, busy, send } = useOrder(id)
  const [note, setNote] = useState("")
  const { company, today } = useCompany()
  useEffect(() => {
    setNote(order?.artworkNote ?? "")
  }, [order?.id, order?.artworkNote])
  if (!order) return <OrderPending error={loadError} back="/production/orders" retry={reload} />

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{company.stages[order.stage].label}</p>
          <h1>{order.id}</h1>
          <p className="sub">{order.customer?.company} · deliver {formatDate(order.deliveryDate)} · {order.productionTeam}</p>
        </div>
        {canOffice(user.role) ? <Link className="btn" to={`/office/orders/${order.id}`}>Open in the office</Link> : null}
      </header>
      {order.deliveryDate < today && order.stage !== "delivered" ? <p className="banner">This job is past its delivery date.</p> : null}
      <article className="card stack">
        <StageTimeline stage={order.stage} />
        <NextStep order={order} actions={{ error, failed, busy, send }} onFloor />
      </article>
      <section className="grid-2">
        <article className="card stack">
          <h2>Product lines</h2>
          <ProductTrack items={order.items} />
          {order.items.map((item) => (
            <Field key={item.id} label={`${item.name} stage`}>
              <select
                value={item.stage}
                disabled={busy}
                onChange={(event) => void send("", { items: [{ id: item.id, stage: event.target.value as ItemStage }] })}
              >
                {ITEM_STAGES.map((stage) => <option key={stage} value={stage}>{ITEM_LABEL[stage]}</option>)}
              </select>
            </Field>
          ))}
        </article>
        <article className="card stack">
          <h2>Studio and quality</h2>
          <p>{order.instructions || "No special instructions."}</p>
          <Field label={`Artwork · ${ARTWORK_LABEL[order.artworkStatus]}`}>
            <select value={order.artworkStatus} disabled={busy} onChange={(event) => void send("", { artworkStatus: event.target.value as ArtworkStatus, artworkNote: note })}>
              {Object.entries(ARTWORK_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          <Field label="Artwork note">
            <textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <button type="button" className="btn small" disabled={busy} onClick={() => void send("", { artworkNote: note })}>Save note</button>
          <h2>Quality check</h2>
          {qcPassed(order.qc) ? <p>Signed by {order.qc.approvedBy} on {formatDate(order.qc.approvedAt)}.</p> : <p className="muted">The supervisor signs this before packing.</p>}
          <div className="checks">
            {QC_ITEMS.map((item) => (
              <label key={item.key}>
                <input type="checkbox" checked={order.qc[item.key]} disabled={!canQc(user.role) || busy} onChange={() => void send("", { qc: { [item.key]: !order.qc[item.key] } })} />
                {item.label}
              </label>
            ))}
          </div>
          {/* The next-step button shows its own errors above. */}
          {(failed !== "advance" && error) || loadError ? <p className="form-error" role="alert">{(failed !== "advance" && error) || loadError}</p> : null}
        </article>
      </section>
    </div>
  )
}
