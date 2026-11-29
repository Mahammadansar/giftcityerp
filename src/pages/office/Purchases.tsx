import { useState } from "react"
import { canBuy, formatDate, qar, supplierName } from "../../domain.ts"
import { addPurchase, receivePurchase } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Drawer, Field, Pill } from "../../components/ui.tsx"

export function Purchases() {
  const { db, user, run } = useBooks()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function receive(id: string) {
    setBusy(true)
    const result = await run((current) => receivePurchase(current, user, id))
    setBusy(false)
    setError(result.error ?? "")
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Purchases</h1>
          <p className="sub">Receive goods into the shelf. The supplier invoice lands in expenses at the same time.</p>
        </div>
        {canBuy(user.role) ? <button type="button" className="btn primary" onClick={() => setOpen(true)}>New purchase</button> : null}
      </header>
      {error ? <p className="form-error">{error}</p> : null}
      <div className="stack">
        {db.purchases.map((purchase) => {
          const total = purchase.lines.reduce((sum, line) => sum + line.qty * line.unitCost, 0)
          return (
            <article key={purchase.id} className="card">
              <div className="card-head">
                <h2>{purchase.id} · {supplierName(db, purchase.supplierId)}</h2>
                <Pill tone={purchase.status === "received" ? "good" : purchase.status === "sent" ? "warn" : "neutral"}>{purchase.status}</Pill>
              </div>
              <p className="muted">Sent {formatDate(purchase.createdAt)} · expected {formatDate(purchase.expectedOn)} · {qar(total)}</p>
              <ul className="mini-lines">
                {purchase.lines.map((line) => {
                  const stock = db.stocks.find((item) => item.id === line.stockId)
                  return <li key={line.id}>{line.qty} × {stock?.name ?? "Material"} · received {line.received}</li>
                })}
              </ul>
              {purchase.note ? <p>{purchase.note}</p> : null}
              {purchase.status === "sent" && canBuy(user.role) ? (
                <button type="button" className="btn primary small" disabled={busy} onClick={() => void receive(purchase.id)}>Receive into stock</button>
              ) : null}
            </article>
          )
        })}
      </div>
      {open ? <PurchaseForm onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function PurchaseForm({ onClose }: { onClose: () => void }) {
  const { db, user, run } = useBooks()
  const [supplierId, setSupplierId] = useState(db.suppliers[0]?.id ?? "")
  const [stockId, setStockId] = useState(db.stocks[0]?.id ?? "")
  const stock = db.stocks.find((item) => item.id === stockId)
  const [qty, setQty] = useState(100)
  const [unitCost, setUnitCost] = useState(stock?.purchasePrice ?? 0)
  const [expectedOn, setExpectedOn] = useState("")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const result = await run((current) => addPurchase(current, user, { supplierId, stockId, qty, unitCost, expectedOn, note }))
    setBusy(false)
    if (result.error) setError(result.error)
    else onClose()
  }

  return (
    <Drawer title="New purchase" onClose={onClose}>
      <div className="fields">
        <Field label="Supplier">
          <select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            {db.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
        </Field>
        <Field label="Material">
          <select value={stockId} onChange={(event) => {
            const next = db.stocks.find((item) => item.id === event.target.value)
            setStockId(event.target.value)
            if (next) setUnitCost(next.purchasePrice)
          }}>
            {db.stocks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <div className="fields two">
          <Field label="Quantity"><input type="number" min={1} value={qty} onChange={(event) => setQty(Number(event.target.value))} /></Field>
          <Field label="Unit cost"><input type="number" min={0} value={unitCost} onChange={(event) => setUnitCost(Number(event.target.value))} /></Field>
        </div>
        <Field label="Expected"><input type="date" value={expectedOn} onChange={(event) => setExpectedOn(event.target.value)} /></Field>
        <Field label="Note"><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>Send purchase</button>
      </div>
    </Drawer>
  )
}
