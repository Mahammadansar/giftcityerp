import { useState } from "react"
import { availableStock, canBuy, qar, supplierName } from "../../domain.ts"
import { recordDamage } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Drawer, Field, Pill } from "../../components/ui.tsx"

export function Stock() {
  const { db, user, run } = useBooks()
  const [open, setOpen] = useState(false)
  const [stockId, setStockId] = useState(db.stocks[0]?.id ?? "")
  const [qty, setQty] = useState(1)
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const result = await run((current) => recordDamage(current, user, stockId, qty, note))
    setBusy(false)
    if (result.error) setError(result.error)
      else {
      setOpen(false)
      setNote("")
      setError("")
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Stock</h1>
          <p className="sub">Available is what is on the shelf after open orders have taken their share.</p>
        </div>
        {canBuy(user.role) ? <button type="button" className="btn" onClick={() => setOpen(true)}>Record damage</button> : null}
      </header>
      <div className="table-wrap card">
        <table className="table">
          <thead>
            <tr><th>Material</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Damaged</th><th>Reorder</th><th>Supplier</th><th>Cost</th></tr>
          </thead>
          <tbody>
            {db.stocks.map((item) => {
              const free = availableStock(item)
              return (
                <tr key={item.id}>
                  <td><strong>{item.name}</strong><div className="muted">{item.sku} · feeds {item.covers}</div></td>
                  <td>{item.onHand}</td>
                  <td>{item.reserved}</td>
                  <td>{free < 0 ? <Pill tone="bad">{free}</Pill> : free}</td>
                  <td>{item.damaged}</td>
                  <td>{item.onHand <= item.reorderLevel ? <Pill tone="warn">{item.reorderLevel}</Pill> : item.reorderLevel}</td>
                  <td>{supplierName(db, item.supplierId)}</td>
                  <td>{qar(item.purchasePrice)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <article className="card">
        <h2>Movements</h2>
        <ul className="timeline">
          {db.moves.slice(0, 8).map((move) => {
            const stock = db.stocks.find((item) => item.id === move.stockId)
            return <li key={move.id}><strong>{move.kind === "in" ? "In" : "Damaged"} · {move.qty} {stock?.name}</strong><span>{move.note} · {move.actor}</span></li>
          })}
        </ul>
      </article>
      {open ? (
        <Drawer title="Record damage" onClose={() => setOpen(false)}>
          <div className="fields">
            <Field label="Material">
              <select value={stockId} onChange={(event) => setStockId(event.target.value)}>
                {db.stocks.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.onHand} on hand</option>)}
              </select>
            </Field>
            <Field label="Quantity"><input type="number" min={1} value={qty} onChange={(event) => setQty(Number(event.target.value))} /></Field>
            <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Cracked in firing, print bleed…" /></Field>
            {error ? <p className="form-error">{error}</p> : null}
            <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>Save damage</button>
          </div>
        </Drawer>
      ) : null}
    </div>
  )
}
