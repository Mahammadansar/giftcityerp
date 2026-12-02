import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import {
  ARTWORK_LABEL,
  formatDate,
  isOverdue,
  ITEM_LABEL,
  ITEM_STAGES,
  QC_ITEMS,
  qcPassed,
} from "../../domain.ts"
import { can, covers } from "../../shared/permissions.ts"
import { canOpen, landingFor } from "../../shared/navigation.ts"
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
  // What has been typed and not yet saved. Otherwise the saved note shows.
  const [draft, setDraft] = useState<string | null>(null)
  const { company, today } = useCompany()
  if (!order) return <OrderPending error={loadError} back={canOpen(user, "/production/orders") ? "/production/orders" : landingFor(user)} retry={reload} />

  // Nothing on a cancelled job can be changed.
  const live = !order.cancelledAt
  const designs = live && can(user, "items.stage.design")
  const produces = live && can(user, "items.stage.production")
  /** The stages this person may set, beside the one the line is at. */
  const choices = (current: ItemStage) => ITEM_STAGES.filter((stage) => stage === current || (stage === "pending" || stage === "design" ? designs : produces))
  const locks = can(user, "artwork.lock")
  // Locked artwork can only be touched by someone who may lock it.
  const editsArtwork = live && covers(user, "artwork.edit", order.salesperson?.id ?? "") && (order.artworkStatus !== "locked" || locks)
  const note = draft ?? order.artworkNote
  const saveArtwork = (change: { artworkStatus?: ArtworkStatus; artworkNote: string }) => void send("", change).then((saved) => saved && setDraft(null))

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{live ? company.stages[order.stage].label : "Cancelled"}</p>
          <h1>{order.id}</h1>
          <p className="sub">{order.customer?.company} · deliver {formatDate(order.deliveryDate)} · {order.productionTeam}</p>
        </div>
        {canOpen(user, `/office/orders/${order.id}`) ? <Link className="btn" to={`/office/orders/${order.id}`}>Open in the office</Link> : null}
      </header>
      {isOverdue(order, today) ? <p className="banner">This job is past its delivery date.</p> : null}
      <article className="card stack">
        <StageTimeline stage={order.stage} />
        <NextStep order={order} actions={{ error, failed, busy, send }} onFloor />
      </article>
      <section className="grid-2">
        <article className="card stack">
          <h2>Product lines</h2>
          <ProductTrack items={order.items} />
          {!order.items.length ? <p className="empty">This order has no product lines.</p> : null}
          {designs || produces ? order.items.map((item) => (
            <Field key={item.id} label={`${item.name} stage`}>
              <select
                value={item.stage}
                disabled={busy}
                onChange={(event) => void send("", { items: [{ id: item.id, stage: event.target.value as ItemStage }] })}
              >
                {choices(item.stage).map((stage) => <option key={stage} value={stage}>{ITEM_LABEL[stage]}</option>)}
              </select>
            </Field>
          )) : null}
        </article>
        <article className="card stack">
          <h2>Studio and quality</h2>
          <p>{order.instructions || "No special instructions."}</p>
          {editsArtwork ? (
            <>
              <Field label={`Artwork · ${ARTWORK_LABEL[order.artworkStatus]}`}>
                <select value={order.artworkStatus} disabled={busy} onChange={(event) => saveArtwork({ artworkStatus: event.target.value as ArtworkStatus, artworkNote: note })}>
                  {(Object.keys(ARTWORK_LABEL) as ArtworkStatus[]).filter((key) => key !== "locked" || locks).map((key) => <option key={key} value={key}>{ARTWORK_LABEL[key]}</option>)}
                </select>
              </Field>
              <Field label="Artwork note">
                <textarea rows={3} value={note} onChange={(event) => setDraft(event.target.value)} />
              </Field>
              <button type="button" className="btn small" disabled={busy} onClick={() => saveArtwork({ artworkNote: note })}>Save note</button>
            </>
          ) : (
            <p>Artwork: <strong>{ARTWORK_LABEL[order.artworkStatus]}</strong>{order.artworkNote ? <><br /><span className="muted">{order.artworkNote}</span></> : null}</p>
          )}
          <h2>Quality check</h2>
          {qcPassed(order.qc) ? <p>Signed by {order.qc.approvedBy} on {formatDate(order.qc.approvedAt)}.</p> : <p className="muted">The supervisor signs this before packing.</p>}
          {live && can(user, "qc.sign") ? (
            <div className="checks">
              {QC_ITEMS.map((item) => (
                <label key={item.key}>
                  <input type="checkbox" checked={order.qc[item.key]} disabled={busy} onChange={() => void send("", { qc: { [item.key]: !order.qc[item.key] } })} />
                  {item.label}
                </label>
              ))}
            </div>
          ) : (
            <ul className="tick-list">
              {QC_ITEMS.map((item) => <li key={item.key}><span aria-hidden="true">{order.qc[item.key] ? "✓" : "○"}</span> {item.label}<span className="sr-only">{order.qc[item.key] ? ", done" : ", not done"}</span></li>)}
            </ul>
          )}
          {/* The next-step button shows its own errors above. */}
          {(failed !== "advance" && error) || loadError ? <p className="form-error" role="alert">{(failed !== "advance" && error) || loadError}</p> : null}
        </article>
      </section>
    </div>
  )
}
