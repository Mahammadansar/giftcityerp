import { useState } from "react"
import { Link, Navigate } from "react-router-dom"
import { AREAS, customerOf, formatDate, formatWhen, todayISO } from "../../domain.ts"
import { confirmDelivery, saveDelivery, type DeliveryInput } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Field } from "../../components/ui.tsx"

export function Deliveries() {
  const { db, user } = useBooks()
  const jobs = db.orders.filter((order) => ["ready", "out_for_delivery", "delivered"].includes(order.stage))
  const [selected, setSelected] = useState(jobs.find((order) => order.stage !== "delivered")?.id ?? jobs[0]?.id ?? "")
  if (user.role === "designer" || user.role === "production_staff") return <Navigate to="/production" replace />
  const order = db.orders.find((row) => row.id === selected)
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Deliveries</h1>
          <p className="sub">Assign the driver, then close the order with a name or a photo.</p>
        </div>
      </header>
      <section className="grid-2">
        <div className="table-wrap card">
          <table className="table">
            <thead><tr><th>Order</th><th>When</th><th>Status</th></tr></thead>
            <tbody>
              {jobs.map((job) => {
                const run = db.deliveries.find((delivery) => delivery.orderId === job.id)
                return (
                  <tr key={job.id} onClick={() => setSelected(job.id)} style={{ cursor: "pointer" }}>
                    <td><strong>{job.id}</strong><div className="muted">{customerOf(db, job.customerId)?.company}</div></td>
                    <td>{formatDate(job.deliveryDate)}</td>
                    <td>{run?.status ?? job.stage}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {order ? <RunSheet key={order.id} orderId={order.id} /> : <p className="empty">Nothing is ready to leave.</p>}
      </section>
    </div>
  )
}

function RunSheet({ orderId }: { orderId: string }) {
  const { db, user, run } = useBooks()
  const order = db.orders.find((row) => row.id === orderId)
  const customer = order ? customerOf(db, order.customerId) : undefined
  const current = db.deliveries.find((delivery) => delivery.orderId === orderId && delivery.status !== "delivered") ?? db.deliveries.find((delivery) => delivery.orderId === orderId)
  const [driver, setDriver] = useState(current?.driver || (user.role === "delivery" ? user.name : "Saoud Al-Kaabi"))
  const [contact, setContact] = useState(current?.contact || customer?.contact || "")
  const [phone, setPhone] = useState(current?.phone || customer?.phone || "")
  const [packages, setPackages] = useState(current?.packages || 1)
  const [area, setArea] = useState(current?.area || AREAS[0] || "Doha")
  const [proofNote, setProofNote] = useState(current?.proofNote || "")
  const [signature, setSignature] = useState(current?.signature || "")
  const [proofPhoto, setProofPhoto] = useState(current?.proofPhoto || "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  if (!order || !customer) return null

  const input: DeliveryInput = {
    orderId: order.id,
    driver,
    contact,
    phone,
    packages,
    area,
    scheduledDate: order.deliveryDate || todayISO(),
    proofNote,
    signature,
    proofPhoto,
  }

  async function save(closeJob: boolean) {
    setBusy(true)
    const result = await run((currentDb) => (closeJob ? confirmDelivery(currentDb, user, input) : saveDelivery(currentDb, user, input)))
    setBusy(false)
    setError(result.error ?? "")
  }

  return (
    <article className="card stack">
      <h2>{order.id}</h2>
      <p>{customer.company}<br />{order.address}</p>
      <p><Link to={`/production/orders/${order.id}`}>Open the job</Link></p>
      <Field label="Driver"><input value={driver} onChange={(event) => setDriver(event.target.value)} /></Field>
      <div className="fields two">
        <Field label="Receiver"><input value={contact} onChange={(event) => setContact(event.target.value)} /></Field>
        <Field label="Phone"><input value={phone} onChange={(event) => setPhone(event.target.value)} /></Field>
      </div>
      <div className="fields two">
        <Field label="Packages"><input type="number" min={1} value={packages} onChange={(event) => setPackages(Number(event.target.value))} /></Field>
        <Field label="Area">
          <select value={area} onChange={(event) => setArea(event.target.value)}>{AREAS.map((name) => <option key={name}>{name}</option>)}</select>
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
      {error ? <p className="form-error">{error}</p> : null}
      {order.stage !== "delivered" ? (
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void save(false)}>Save run sheet</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void save(true)}>Confirm delivery</button>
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
