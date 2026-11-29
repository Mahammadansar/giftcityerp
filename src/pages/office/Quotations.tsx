import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { CATALOG, canSell, customerName, formatDate, qar, quoteMoney, scopeCustomers, scopeQuotes, shiftDate } from "../../domain.ts"
import { addQuotation, convertQuotation, setQuoteStatus } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { DocumentSheet, Drawer, Field, Pill } from "../../components/ui.tsx"
import type { LineDraft, QuoteStatus } from "../../types.ts"

type DraftLine = LineDraft & { key: string }

const TONE: Record<QuoteStatus, string> = { draft: "neutral", sent: "info", approved: "good", converted: "gold" }

export function Quotations() {
  const { db, user, run } = useBooks()
  const navigate = useNavigate()
  const quotes = scopeQuotes(db, user)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function update(quoteId: string, status: QuoteStatus) {
    setBusy(true)
    const result = await run((current) => setQuoteStatus(current, user, quoteId, status))
    setBusy(false)
    setError(result.error ?? "")
  }

  async function convert(quoteId: string) {
    setBusy(true)
    const result = await run((current) => convertQuotation(current, user, quoteId))
    setBusy(false)
    if (result.error) setError(result.error)
    else if (result.db) {
      const created = result.db.quotations.find((quote) => quote.id === quoteId)
      if (created?.orderId) navigate(`/office/orders/${created.orderId}`)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Quotations</h1>
          <p className="sub">An approved quote becomes an order and lands on the design desk.</p>
        </div>
        {canSell(user.role) ? <button type="button" className="btn primary" onClick={() => setOpen(true)}>New quotation</button> : null}
      </header>
      {error ? <p className="form-error">{error}</p> : null}
      <div className="stack">
        {quotes.map((quote) => (
          <article key={quote.id} className="card">
            <div className="card-head">
              <h2>{quote.id} · {customerName(db, quote.customerId)}</h2>
              <Pill tone={TONE[quote.status]}>{quote.status}</Pill>
            </div>
            <p className="muted">Valid until {formatDate(quote.validUntil)} · {qar(quoteMoney(quote).total)}</p>
            <ul className="mini-lines">{quote.items.map((item) => <li key={item.name}>{item.qty} × {item.name}</li>)}</ul>
            {quote.notes ? <p>{quote.notes}</p> : null}
            <div className="row-actions">
              {quote.status === "draft" ? <button type="button" className="btn small" disabled={busy} onClick={() => void update(quote.id, "sent")}>Mark sent</button> : null}
              {quote.status === "sent" ? <button type="button" className="btn small" disabled={busy} onClick={() => void update(quote.id, "approved")}>Customer approved</button> : null}
              {quote.status === "approved" ? <button type="button" className="btn small primary" disabled={busy} onClick={() => void convert(quote.id)}>Convert to order</button> : null}
              <button type="button" className="btn small" onClick={() => window.print()}>Print</button>
            </div>
            <DocumentSheet kind="Quotation" number={quote.id} date={quote.createdAt} party={customerName(db, quote.customerId)} address="" lines={quote.items} discount={quote.discount} vatRate={0} notes={quote.notes} />
          </article>
        ))}
      </div>
      {open ? <QuoteDrawer onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function QuoteDrawer({ onClose }: { onClose: () => void }) {
  const { db, user, run } = useBooks()
  const customers = scopeCustomers(db, user)
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "")
  const [validUntil, setValidUntil] = useState(shiftDate(14))
  const [notes, setNotes] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const result = await run((current) => addQuotation(current, user, { customerId, salespersonId: user.id, validUntil, discount: 0, notes, items: lines }))
    setBusy(false)
    if (result.error) setError(result.error)
    else onClose()
  }

  return (
    <Drawer title="New quotation" onClose={onClose}>
      <div className="fields">
        <Field label="Customer">
          <select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.company}</option>)}
          </select>
        </Field>
        <Field label="Valid until"><input type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} /></Field>
        <Field label="Add a product">
          <select defaultValue="" onChange={(event) => {
            const source = CATALOG[Number(event.target.value)]
            if (source) setLines((current) => [...current, { ...source, key: `${source.name}-${current.length}` }])
            event.target.value = ""
          }}>
            <option value="">Choose from the gift list</option>
            {CATALOG.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}
          </select>
        </Field>
        {lines.map((line) => (
          <div key={line.key} className="fields three">
            <Field label="Qty"><input type="number" value={line.qty} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, qty: Number(event.target.value) } : row))} /></Field>
            <Field label="Price"><input type="number" value={line.unitPrice} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, unitPrice: Number(event.target.value) } : row))} /></Field>
            <button type="button" className="btn small" onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}>Remove {line.name}</button>
          </div>
        ))}
        <Field label="Notes"><textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>Save draft</button>
      </div>
    </Drawer>
  )
}
