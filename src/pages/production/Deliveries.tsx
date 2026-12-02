import { useState } from "react"
import { Link } from "react-router-dom"
import { formatDate, formatWhen } from "../../domain.ts"
import { can } from "../../shared/permissions.ts"
import { canOpen } from "../../shared/navigation.ts"
import type { OrderDetailView, OrderSummary } from "../../shared/api.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useOrder, useResource } from "../../useResource.ts"
import { Field, PagePending } from "../../components/ui.tsx"

export function Deliveries() {
  const { company } = useCompany()
  const { data, loadError, reload } = useResource<{ orders: OrderSummary[] }>("/orders")
  const [selected, setSelected] = useState("")
  const jobs = (data?.orders ?? []).filter((order) => !order.cancelledAt && ["ready", "out_for_delivery", "delivered"].includes(order.stage))
  const first = jobs.find((order) => order.stage !== "delivered") ?? jobs[0]
  // Choose once, so the sheet stays on this order after it is delivered.
  if (!selected && first) setSelected(first.id)
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Deliveries</h1>
          <p className="sub">Assign the driver, then close the order with a name or a photo.</p>
        </div>
      </header>
      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved list.</p> : null}
      {!data ? <PagePending error={loadError} retry={reload} /> : !jobs.length ? <div className="card state"><strong>Nothing is ready to leave.</strong></div> : <section className="grid-2">
        <div className="table-wrap card">
          <table className="table">
            <thead><tr><th>Order</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} onClick={() => setSelected(job.id)} style={{ cursor: "pointer" }}>
                  <td><strong>{job.id}</strong><div className="muted">{job.customer?.company}</div></td>
                  <td>{formatDate(job.deliveryDate)}</td>
                  <td>{company.stages[job.stage].label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected ? <RunSheet key={selected} orderId={selected} onSaved={reload} /> : null}
      </section>}
    </div>
  )
}

function RunSheet({ orderId, onSaved }: { orderId: string; onSaved: () => void }) {
  const { order, loadError, reload, error, busy, send } = useOrder(orderId)
  if (!order) return <PagePending error={loadError} retry={reload} />
  return (
    <RunForm
      order={order}
      error={error || loadError}
      busy={busy}
      save={async (closeJob, body) => {
        if (await send(closeJob ? "deliver" : "", closeJob ? body : { delivery: body })) onSaved()
      }}
    />
  )
}

interface RunInput {
  driver: string
  contact: string
  phone: string
  packages: number
  area: string
  proofNote: string
  signature: string
  proofPhoto: string
}

/** Mounted once the order has loaded, so the fields start from what is saved and typing is never overwritten. */
function RunForm({ order, error, busy, save }: { order: OrderDetailView; error: string; busy: boolean; save: (closeJob: boolean, body: RunInput) => Promise<void> }) {
  const { user, company } = useUser()
  const { customer, delivery: current } = order
  const [driver, setDriver] = useState(current?.driver || (can(user, "production.orders") ? "" : user.name))
  const [contact, setContact] = useState(current?.contact || customer?.contact || "")
  const [phone, setPhone] = useState(current?.phone || customer?.phone || "")
  const [packages, setPackages] = useState(current?.packages || 1)
  const [area, setArea] = useState(current?.area || company.areas[0] || "")
  const [proofNote, setProofNote] = useState(current?.proofNote || "")
  const [signature, setSignature] = useState(current?.signature || "")
  const [proofPhoto, setProofPhoto] = useState(current?.proofPhoto || "")
  const input: RunInput = { driver, contact, phone, packages, area, proofNote, signature, proofPhoto }

  return (
    <article className="card stack">
      <h2>{order.id}</h2>
      <p>{customer?.company}<br />{order.address}</p>
      {canOpen(user, `/production/orders/${order.id}`) ? <p><Link to={`/production/orders/${order.id}`}>Open the job</Link></p> : null}
      <Field label="Driver"><input value={driver} onChange={(event) => setDriver(event.target.value)} /></Field>
      <div className="fields two">
        <Field label="Receiver"><input value={contact} onChange={(event) => setContact(event.target.value)} /></Field>
        <Field label="Phone"><input value={phone} onChange={(event) => setPhone(event.target.value)} /></Field>
      </div>
      <div className="fields two">
        <Field label="Packages"><input type="number" min={1} value={packages} onChange={(event) => setPackages(Number(event.target.value))} /></Field>
        <Field label="Area">
          <select value={area} onChange={(event) => setArea(event.target.value)}>{company.areas.map((name) => <option key={name}>{name}</option>)}</select>
        </Field>
      </div>
      <Field label="Proof note"><textarea rows={3} value={proofNote} onChange={(event) => setProofNote(event.target.value)} placeholder="Who received it, and where." /></Field>
      <Field label="Signature name"><input value={signature} onChange={(event) => setSignature(event.target.value)} /></Field>
      <Field label="Photo">
        <input type="file" accept="image/*" onChange={(event) => {
          const file = event.target.files?.[0]
          if (!file) return
          void shrink(file).then(setProofPhoto)
        }} />
      </Field>
      {proofPhoto ? <img className="photo-proof" src={proofPhoto} alt="Proof of delivery" /> : null}
      {current?.deliveredAt ? <p className="muted">Delivered {formatWhen(current.deliveredAt)}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {order.cancelledAt ? <p>This order is cancelled.</p> : order.stage !== "delivered" ? (
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void save(false, input)}>Save run sheet</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void save(true, input)}>Confirm delivery</button>
        </div>
      ) : <p>This order is closed.</p>}
    </article>
  )
}

async function shrink(file: File) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 720 / bitmap.width)
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext("2d")
  if (!context) return ""
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL("image/jpeg", 0.62)
}
