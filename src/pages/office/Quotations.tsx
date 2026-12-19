import { useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { formatDate, orderMoney } from "../../domain.ts"
import { orderPath } from "../../shared/navigation.ts"
import type { QuotationsView, QuotationView, QuoteOptions, QuoteRow } from "../../shared/api.ts"
import type { QuoteStatus } from "../../types.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useResource, useSave } from "../../useResource.ts"
import { chargesOf, draftOf, type ChargeDraft } from "../../charges.ts"
import { ChargeLines } from "../../components/ChargeLines.tsx"
import { Chip, CustomerName, Drawer, Field, PagePending, Pill } from "../../components/ui.tsx"

type State = QuoteStatus | "expired"

const FILTERS: [string, string][] = [["all", "All"], ["draft", "Draft"], ["sent", "Sent"], ["approved", "Approved"], ["rejected", "Rejected"], ["converted", "Converted"], ["expired", "Expired"]]
const LABEL: Record<State, string> = { draft: "Draft", sent: "Sent", approved: "Approved", rejected: "Rejected", converted: "Converted", expired: "Expired" }
const TONE: Record<State, string> = { draft: "neutral", sent: "info", approved: "good", rejected: "bad", converted: "gold", expired: "warn" }

function StatusPill({ state }: { state: State }) {
  return <Pill tone={TONE[state]}>{LABEL[state]}</Pill>
}

export function Quotations() {
  const [params, setParams] = useSearchParams()
  const q = params.get("q") ?? ""
  const customer = params.get("customer") ?? ""
  const owner = params.get("owner") ?? ""
  const status = FILTERS.find(([key]) => key === params.get("status"))?.[0] ?? "all"
  const query = new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(customer ? { customer } : {}), ...(owner ? { owner } : {}), status }).toString()
  const { data, loadError, reload } = useResource<QuotationsView>(`/quotations?${query}`)
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()

  // Filters live in the address, so they survive opening a quotation and coming back.
  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Quotations</h1>
          <p className="sub">Prices offered to customers, from draft to order.</p>
        </div>
        {data?.canAdd ? <button type="button" className="btn primary" onClick={() => setAdding(true)}>New quotation</button> : null}
      </header>

      <div className="toolbar">
        <input type="search" className="search" placeholder="Search number, customer, product, notes" aria-label="Search quotations" value={q} onChange={(event) => setFilter("q", event.target.value)} />
        <div className="chips" role="group" aria-label="Status">
          {FILTERS.map(([key, label]) => <Chip key={key} on={status === key} onClick={() => setFilter("status", key === "all" ? "" : key)}>{label}</Chip>)}
        </div>
        <div className="filter-fields">
          <Field label="Customer">
            <select value={customer} onChange={(event) => setFilter("customer", event.target.value)}>
              <option value="">All customers</option>
              {data?.customers.map((row) => <option key={row.id} value={row.id}>{row.company}</option>)}
            </select>
          </Field>
          {data?.manageAll ? (
            <Field label="Owner">
              <select value={owner} onChange={(event) => setFilter("owner", event.target.value)}>
                <option value="">Everyone</option>
                {data.owners.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </Field>
          ) : null}
        </div>
      </div>

      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved list.</p> : null}
      {!data ? <PagePending error={loadError} retry={reload} /> : !data.quotations.length ? (
        <div className="card state"><strong>{q || customer || owner || status !== "all" ? "No quotations match these filters." : "No quotations yet."}</strong></div>
      ) : (
        <div className="table-wrap card">
          <table className="table">
            <thead>
              <tr><th>Quotation</th><th>Customer</th><th>Owner</th><th>Valid until</th><th>Status</th><th className="num">Total</th></tr>
            </thead>
            <tbody>{data.quotations.map((row) => <Row key={row.id} row={row} />)}</tbody>
          </table>
        </div>
      )}

      {adding ? <QuoteDrawer quote={null} onClose={() => setAdding(false)} onSaved={(view) => { setAdding(false); navigate(`/office/quotations/${view.quote.id}`) }} /> : null}
    </div>
  )
}

function Row({ row }: { row: QuoteRow }) {
  const { cash } = useCompany()
  return (
    <tr>
      <td><Link to={`/office/quotations/${row.id}`}><strong>{row.id}</strong></Link></td>
      <td><CustomerName id={row.customerId} name={row.company} /></td>
      <td>{row.ownerName}</td>
      <td>{formatDate(row.validUntil)}</td>
      <td><StatusPill state={row.state} /></td>
      <td className="num">{cash(row.total)}</td>
    </tr>
  )
}

/** What each move is called on the button. A quotation taken back, or reopened, is a draft again. */
const MOVE: Record<QuoteStatus, (from: QuoteStatus) => string> = {
  draft: (from) => (from === "rejected" ? "Reopen as draft" : "Take back to draft"),
  sent: () => "Mark as sent",
  approved: () => "Mark as approved",
  rejected: () => "Reject",
  converted: () => "",
}

export function QuotationPage() {
  const { id = "" } = useParams()
  const { data, loadError, replace, reload } = useResource<QuotationView>(`/quotations/${encodeURIComponent(id)}`)
  const { company, cash } = useCompany()
  const { user } = useUser()
  const { busy, error, save } = useSave()
  const [editing, setEditing] = useState(false)
  const [converting, setConverting] = useState(false)

  if (!data) return <div className="page"><Link className="back" to="/office/quotations">← Quotations</Link><PagePending error={loadError} retry={reload} /></div>
  const { quote, money } = data
  const link = data.order ? orderPath(user, data.order.id) : null

  async function moveTo(status: QuoteStatus) {
    const next = await save<QuotationView>("POST", `/quotations/${encodeURIComponent(id)}/status`, { status })
    if (next) replace(next)
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <Link className="back" to="/office/quotations">← Quotations</Link>
          <h1>{quote.id} <StatusPill state={quote.state} /></h1>
          <p className="sub"><CustomerName id={quote.customerId} name={quote.company} /> · {quote.ownerName} · valid until {formatDate(quote.validUntil)}</p>
        </div>
        <div className="row-actions">
          {data.canEdit ? <button type="button" className="btn" onClick={() => setEditing(true)}>{data.validityOnly ? "Extend validity" : "Edit"}</button> : null}
          {data.moves.map((to) => <button key={to} type="button" className="btn" disabled={busy} onClick={() => void moveTo(to)}>{MOVE[to](quote.status)}</button>)}
          {data.canConvert ? <button type="button" className="btn primary" disabled={busy} onClick={() => setConverting(true)}>Convert to order</button> : null}
        </div>
      </header>
      {loadError ? <p className="banner" role="alert">{loadError} Showing the last saved page.</p> : null}
      {error ? <p className="banner" role="alert">{error}</p> : null}
      {quote.state === "expired" ? <p className="banner">This quotation expired on {formatDate(quote.validUntil)}. Extend its validity to send, approve or convert it.</p> : null}

      {data.order ? (
        <p className="banner">
          Converted into order {link ? <Link to={link}><strong>{data.order.id}</strong></Link> : <strong>{data.order.id}</strong>}{" "}
          ({data.order.cancelled ? "cancelled" : company.stages[data.order.stage].label}).
        </p>
      ) : quote.orderId ? <p className="banner">Converted into order {quote.orderId}.</p> : null}

      <section className="stack">
        <h2>Lines</h2>
        <div className="table-wrap card">
          <table className="table">
            <thead>
              <tr><th>Product</th><th className="num">Quantity</th><th className="num">Unit price</th>{money.cost !== undefined ? <th className="num">Unit cost</th> : null}<th className="num">Total</th></tr>
            </thead>
            <tbody>
              {data.items.map((item, index) => (
                <tr key={index}>
                  <td><strong>{item.name}</strong><br /><span className="muted">{item.category} · {item.technique}</span></td>
                  <td className="num">{item.qty}</td>
                  <td className="num">{cash(item.unitPrice)}</td>
                  {money.cost !== undefined ? <td className="num">{item.unitCost === undefined ? "" : cash(item.unitCost)}</td> : null}
                  <td className="num">{cash(item.total)}</td>
                </tr>
              ))}
              {data.charges.map((charge, index) => (
                <tr key={`charge-${index}`}>
                  <td><strong>{charge.description}</strong><br /><span className="muted">Charge</span></td>
                  <td className="num">{charge.qty}</td>
                  <td className="num">{cash(charge.rate)}</td>
                  {money.cost !== undefined ? <td className="num" /> : null}
                  <td className="num">{cash(charge.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card stack">
        <dl className="facts">
          <div><dt>Gross</dt><dd>{cash(money.gross)}</dd></div>
          <div><dt>Discount</dt><dd>{cash(money.discount)}</dd></div>
          <div><dt>Net</dt><dd>{cash(money.net)}</dd></div>
          <div><dt>VAT ({quote.vatRate}%)</dt><dd>{cash(money.vat)}</dd></div>
          <div><dt>Total</dt><dd><strong>{cash(money.total)}</strong></dd></div>
          {money.cost !== undefined ? <div><dt>Cost</dt><dd>{cash(money.cost)}</dd></div> : null}
          {money.profit !== undefined ? <div><dt>Profit</dt><dd>{cash(money.profit)}</dd></div> : null}
        </dl>
        {quote.notes ? <p className="muted">{quote.notes}</p> : null}
        <p className="muted">The VAT rate is the company's rate when the quotation was last a draft. It does not change once the quotation is sent.</p>
      </section>

      <section className="stack">
        <h2>Activity</h2>
        {!data.activity.length ? <p className="muted">Nothing recorded yet.</p> : (
          <ul className="card activity">
            {data.activity.map((entry) => <li key={entry.id}><span>{entry.message}</span> <span className="muted">{entry.actor} · {formatDate(entry.at.slice(0, 10))}</span></li>)}
          </ul>
        )}
      </section>

      {editing ? <QuoteDrawer quote={data} onClose={() => setEditing(false)} onSaved={(view) => { replace(view); setEditing(false) }} /> : null}
      {converting ? <ConvertDrawer id={quote.id} onClose={() => setConverting(false)} onSaved={(view) => { replace(view); setConverting(false) }} /> : null}
    </div>
  )
}

function fortnight(today: string) {
  const day = new Date(`${today}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 14)
  return day.toISOString().slice(0, 10)
}

function ConvertDrawer({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: (view: QuotationView) => void }) {
  const { data: options } = useResource<QuoteOptions>("/quotations/options")
  const { busy, error, save } = useSave()
  const [chosen, setChosen] = useState("")
  if (!options) return <Drawer title="Convert to order" onClose={onClose}><p className="muted">Loading…</p></Drawer>
  const deliveryDate = chosen || fortnight(options.today)
  async function convert() {
    const made = await save<QuotationView>("POST", `/quotations/${encodeURIComponent(id)}/convert`, { deliveryDate })
    if (made) onSaved(made)
  }
  return (
    <Drawer title="Convert to order" onClose={onClose}>
      <form className="fields" onSubmit={(event) => { event.preventDefault(); if (!busy) void convert() }}>
        <p>The order starts at Design, holds the materials it needs, and takes this quotation's prices and VAT rate. A quotation becomes an order only once.</p>
        <Field label="Delivery date"><input type="date" min={options.today} value={deliveryDate} onChange={(event) => setChosen(event.target.value)} /></Field>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="row-actions"><button type="submit" className="btn primary" disabled={busy}>Convert to order</button></div>
      </form>
    </Drawer>
  )
}

interface DraftLine {
  productId: string
  qty: string
  unitPrice: string
}

/** Writes a new quotation, or changes a draft. Once sent, only the validity can change. */
function QuoteDrawer({ quote, onClose, onSaved }: { quote: QuotationView | null; onClose: () => void; onSaved: (view: QuotationView) => void }) {
  const { data: options } = useResource<QuoteOptions>("/quotations/options")
  const { busy, error, save } = useSave()
  const { cash } = useCompany()
  const validityOnly = Boolean(quote?.validityOnly)
  const [customerId, setCustomerId] = useState(quote?.quote.customerId ?? "")
  const [salespersonId, setSalespersonId] = useState(quote?.quote.salespersonId ?? "")
  const [validUntil, setValidUntil] = useState(quote?.quote.validUntil ?? "")
  const [discount, setDiscount] = useState(String(quote?.quote.discount ?? 0))
  const [notes, setNotes] = useState(quote?.quote.notes ?? "")
  const [extras, setExtras] = useState<ChargeDraft[]>(quote?.charges.map(draftOf) ?? [])
  const [rows, setRows] = useState<DraftLine[]>(quote?.items.map((item) => ({ productId: item.productId, qty: String(item.qty), unitPrice: String(item.unitPrice) })) ?? [])

  if (!options) return <Drawer title={quote ? "Edit quotation" : "New quotation"} onClose={onClose}><p className="muted">Loading…</p></Drawer>
  const catalog = new Map(options.catalog.map((product) => [product.productId, product]))
  const update = (index: number, change: Partial<DraftLine>) => setRows(rows.map((row, at) => (at === index ? { ...row, ...change } : row)))
  const pick = (index: number, productId: string) => update(index, { productId, unitPrice: String(catalog.get(productId)?.unitPrice ?? ""), qty: rows[index]!.qty || String(catalog.get(productId)?.qty ?? 1) })
  const lines = rows.filter((row) => row.productId).map((row) => ({ productId: row.productId, qty: Number(row.qty), unitPrice: Number(row.unitPrice) }))
  const preview = orderMoney({ items: lines.map((line) => ({ qty: line.qty || 0, unitPrice: line.unitPrice || 0, unitCost: 0 })), charges: chargesOf(extras), discount: Number(discount) || 0, vatRate: quote && quote.quote.status !== "draft" ? quote.quote.vatRate : options.vatRate })

  async function submit() {
    const body = validityOnly
      ? { validUntil }
      : { customerId, validUntil: validUntil || undefined, discount: Number(discount) || 0, notes, items: lines, charges: chargesOf(extras), ...(options?.manageAll && salespersonId ? { salespersonId } : {}) }
    const done = quote ? await save<QuotationView>("PATCH", `/quotations/${encodeURIComponent(quote.quote.id)}`, body) : await save<QuotationView>("POST", "/quotations", body)
    if (done) onSaved(done)
  }

  return (
    <Drawer title={quote ? (validityOnly ? "Extend validity" : "Edit quotation") : "New quotation"} onClose={onClose}>
      <form className="fields" onSubmit={(event) => { event.preventDefault(); if (!busy) void submit() }}>
        {validityOnly ? null : (
          <>
            <Field label="Customer">
              <select value={customerId} onChange={(event) => setCustomerId(event.target.value)} required>
                <option value="">Choose a customer</option>
                {options.customers.map((row) => <option key={row.id} value={row.id}>{row.company}</option>)}
              </select>
            </Field>
            {options.manageAll ? (
              <Field label="Salesperson">
                <select value={salespersonId} onChange={(event) => setSalespersonId(event.target.value)}>
                  <option value="">Me</option>
                  {options.owners.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>
              </Field>
            ) : null}
          </>
        )}
        <Field label="Valid until"><input type="date" min={options.today} value={validUntil} onChange={(event) => setValidUntil(event.target.value)} /></Field>
        {validityOnly ? <p className="muted">This quotation has been sent, so only its validity can change. Take it back to draft to change anything else.</p> : (
          <>
            <fieldset className="stack">
              <legend>Products</legend>
              {rows.map((row, index) => (
                <div key={index} className="fields two">
                  <select aria-label={`Product ${index + 1}`} value={row.productId} onChange={(event) => pick(index, event.target.value)}>
                    <option value="">Choose a product</option>
                    {options.catalog.map((product) => <option key={product.productId} value={product.productId}>{product.name}</option>)}
                  </select>
                  <div className="row-actions">
                    <input type="number" min={1} step={1} aria-label={`Quantity ${index + 1}`} value={row.qty} onChange={(event) => update(index, { qty: event.target.value })} />
                    <input type="number" min={0} step="0.01" aria-label={`Unit price ${index + 1}`} value={row.unitPrice} onChange={(event) => update(index, { unitPrice: event.target.value })} />
                    <button type="button" className="btn small" onClick={() => setRows(rows.filter((_, at) => at !== index))}>Remove</button>
                  </div>
                </div>
              ))}
              <button type="button" className="btn small" onClick={() => setRows([...rows, { productId: "", qty: "", unitPrice: "" }])}>Add a product</button>
            </fieldset>
            <ChargeLines value={extras} onChange={setExtras} />
            <Field label="Discount"><input type="number" min={0} step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} /></Field>
            <Field label="Notes"><textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} /></Field>
            <p className="muted">Net {cash(preview.net)} · VAT {cash(preview.vat)} ({options.vatRate}% today) · <strong>Total {cash(preview.total)}</strong>. The rate is taken again each time a draft is saved, and is fixed once it is sent.</p>
          </>
        )}
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="row-actions"><button type="submit" className="btn primary" disabled={busy}>{quote ? "Save changes" : "Create quotation"}</button></div>
      </form>
    </Drawer>
  )
}
