import { useState } from "react"
import { Link, Navigate, useSearchParams } from "react-router-dom"
import { formatDate } from "../../domain.ts"
import { explain } from "../../api.ts"
import { canOpenPayments, canRecordPayment, canVoidPayment } from "../../shared/permissions.ts"
import type { PaymentRow, PaymentsView } from "../../shared/api.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useResource } from "../../useResource.ts"
import { Chip, Drawer, Field, Pill } from "../../components/ui.tsx"
import type { PayMethod } from "../../types.ts"

type FilterKey = "q" | "from" | "to" | "method" | "customer"

export function Payments() {
  const { user } = useUser()
  if (!canOpenPayments(user.role)) return <Navigate to="/office/orders" replace />
  return <PaymentsDesk />
}

function PaymentsDesk() {
  const { user } = useUser()
  const { data, loadError, reload } = useResource<PaymentsView>("/payments")
  const [recording, setRecording] = useState(false)
  const [voiding, setVoiding] = useState("")
  const { cash } = useCompany()

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Payments</h1>
          <p className="sub">Money received, and who still owes it.</p>
        </div>
        {data && canRecordPayment(user.role) ? <button type="button" className="btn primary" onClick={() => setRecording(true)}>Record payment</button> : null}
      </header>

      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved figures.</p> : null}

      {!data ? (
        <div className="card state" role={loadError ? "alert" : "status"}>
          <strong>{loadError || "Loading payments…"}</strong>
          {loadError ? <button type="button" className="btn primary" onClick={() => void reload()}>Try again</button> : null}
        </div>
      ) : (
        <>
          <section className="answers" aria-label="Payment totals">
            <Total label="Collected today" value={cash(data.collectedToday)} note={formatDate(data.today)} />
            <Total label="Collected this month" value={cash(data.collectedThisMonth)} note="Payments dated this month" />
            <Total label="Total owed" value={cash(data.outstanding)} note="Across all orders" />
            <Total label="Orders with a balance" value={String(data.ordersWithBalance)} note="Still to be paid" />
          </section>
          <PaymentList data={data} onVoid={canVoidPayment(user.role) ? setVoiding : undefined} />
          <Owing rows={data.owing} />
          {recording ? <RecordDrawer data={data} onClose={() => setRecording(false)} onSaved={reload} /> : null}
          {voiding ? <VoidDrawer payment={data.payments.find((row) => row.id === voiding)} onClose={() => setVoiding("")} onSaved={reload} /> : null}
        </>
      )}
    </div>
  )
}

function Total({ label, value, note }: { label: string; value: string; note: string }) {
  return <article className="answer"><span>{label}</span><strong>{value}</strong><em>{note}</em></article>
}

function PaymentList({ data, onVoid }: { data: PaymentsView; onVoid?: (id: string) => void }) {
  // Filters live in the address, so they survive opening an order and coming back.
  const [params, setParams] = useSearchParams()
  const q = params.get("q") ?? ""
  const from = params.get("from") ?? ""
  const to = params.get("to") ?? ""
  const { company, cash } = useCompany()
  // Earlier payments may use a method the company has since removed.
  const methods = [...new Set([...company.paymentMethods, ...data.payments.map((payment) => payment.method)])]
  const method = methods.find((name) => name === params.get("method"))
  const customer = params.get("customer") ?? ""
  const filtered = Boolean(q || from || to || method || customer)
  const clear = () => setParams({}, { replace: true })

  function setFilter(key: FilterKey, value: string | undefined) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const needle = q.trim().toLowerCase()
  const visible = data.payments.filter(
    (payment) =>
      (!needle || payment.orderId.toLowerCase().includes(needle)) &&
      (!from || payment.date >= from) &&
      (!to || payment.date <= to) &&
      (!method || payment.method === method) &&
      (!customer || payment.customerId === customer),
  )
  const customers = [...new Map(data.payments.map((payment) => [payment.customerId, payment.company]))].sort((a, b) => a[1].localeCompare(b[1]))

  return (
    <section className="stack">
      <div className="toolbar">
        <input type="search" className="search" placeholder="Search by order number" aria-label="Search by order number" value={q} onChange={(event) => setFilter("q", event.target.value)} />
        <div className="filter-fields">
          <Field label="From"><input type="date" value={from} onChange={(event) => setFilter("from", event.target.value)} /></Field>
          <Field label="To"><input type="date" value={to} onChange={(event) => setFilter("to", event.target.value)} /></Field>
          <Field label="Customer">
            <select value={customer} onChange={(event) => setFilter("customer", event.target.value)}>
              <option value="">All customers</option>
              {customers.map(([id, company]) => <option key={id} value={id}>{company}</option>)}
            </select>
          </Field>
        </div>
        <div className="chips" role="group" aria-label="Method">
          <Chip on={!method} onClick={() => setFilter("method", undefined)}>All methods</Chip>
          {methods.map((name) => <Chip key={name} on={method === name} onClick={() => setFilter("method", method === name ? undefined : name)}>{name}</Chip>)}
          {filtered ? <button type="button" className="link" onClick={clear}>Clear filters</button> : null}
        </div>
        <p className="muted">{visible.length} of {data.payments.length} payments</p>
      </div>

      {!visible.length ? (
        <div className="card state">
          <strong>{!data.payments.length ? "No payment recorded yet." : from && to && from > to ? "The “From” date is after the “To” date." : "No payments match these filters."}</strong>
          {data.payments.length ? <button type="button" className="btn" onClick={clear}>Clear filters</button> : null}
        </div>
      ) : (
        <>
          <div className="table-wrap card orders-table">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Method</th>
                  <th className="num">Amount</th>
                  <th>Recorded by</th>
                  {onVoid ? <th><span className="sr-only">Action</span></th> : null}
                </tr>
              </thead>
              <tbody>
                {visible.map((payment) => (
                  <tr key={payment.id} className={payment.voidedAt ? "voided" : ""}>
                    <td>{formatDate(payment.date)}</td>
                    <td><Link to={`/office/orders/${payment.orderId}`}><strong>{payment.orderId}</strong></Link></td>
                    <td>{payment.company}</td>
                    <td>{payment.method}</td>
                    <td className="num"><span className="amount">{cash(payment.amount)}</span></td>
                    <td>
                      {payment.recordedBy}
                      {payment.voidedAt ? <VoidNote payment={payment} /> : null}
                    </td>
                    {onVoid ? <td className="num">{payment.voidedAt ? null : <VoidButton payment={payment} onVoid={onVoid} />}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="order-cards">
            {visible.map((payment) => (
              <li key={payment.id}>
                <div className={payment.voidedAt ? "card voided" : "card"}>
                  <div className="split"><strong className="amount">{cash(payment.amount)}</strong><span className="muted">{formatDate(payment.date)}</span></div>
                  <span><Link to={`/office/orders/${payment.orderId}`}>{payment.orderId}</Link> · {payment.company}</span>
                  <span className="muted">{payment.method} · {payment.recordedBy}</span>
                  {payment.voidedAt ? <VoidNote payment={payment} /> : null}
                  {onVoid && !payment.voidedAt ? <VoidButton payment={payment} onVoid={onVoid} /> : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function VoidNote({ payment }: { payment: PaymentRow }) {
  return (
    <div className="void-note">
      <Pill tone="bad">Void</Pill>
      <span className="muted">{payment.voidedBy}: {payment.voidReason}</span>
    </div>
  )
}

function VoidButton({ payment, onVoid }: { payment: PaymentRow; onVoid: (id: string) => void }) {
  const { cash } = useCompany()
  return (
    <button type="button" className="btn small danger" aria-label={`Void ${cash(payment.amount)} on ${payment.orderId}`} onClick={() => onVoid(payment.id)}>
      Void
    </button>
  )
}

function Owing({ rows }: { rows: PaymentsView["owing"] }) {
  const { cash } = useCompany()
  return (
    <section className="stack">
      <h2>Who owes us</h2>
      {!rows.length ? (
        <div className="card state"><strong>Nobody owes anything. Every order is paid.</strong></div>
      ) : (
        <>
          <div className="table-wrap card orders-table">
            <table className="table">
              <thead>
                <tr><th>Order date</th><th>Order</th><th>Customer</th><th className="num">Total</th><th className="num">Paid</th><th className="num">Pending</th></tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDate(row.createdAt)}</td>
                    <td><Link to={`/office/orders/${row.id}`}><strong>{row.id}</strong></Link></td>
                    <td>{row.company}</td>
                    <td className="num">{cash(row.total)}</td>
                    <td className="num">{cash(row.paid)}</td>
                    <td className="num"><strong>{cash(row.pending)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="order-cards">
            {rows.map((row) => (
              <li key={row.id}>
                <Link className="card" to={`/office/orders/${row.id}`}>
                  <div className="split"><strong>{row.id}</strong><span className="muted">{formatDate(row.createdAt)}</span></div>
                  <span>{row.company}</span>
                  <span className="muted">Paid {cash(row.paid)} of {cash(row.total)}</span>
                  <strong>{cash(row.pending)} pending</strong>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** Two steps: fill the form, then read the check message and save. */
function RecordDrawer({ data, onClose, onSaved }: { data: PaymentsView; onClose: () => void; onSaved: () => Promise<void> }) {
  const { request } = useUser()
  const [orderId, setOrderId] = useState("")
  const [amount, setAmount] = useState("")
  const { company, cash } = useCompany()
  const [method, setMethod] = useState<PayMethod>(company.paymentMethods[0] ?? "")
  const [date, setDate] = useState(data.today)
  const [note, setNote] = useState("")
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  // Read from the live list, so the balance shown is never stale.
  const order = data.owing.find((row) => row.id === orderId)
  const value = Number(amount)

  function problem() {
    if (!orderId) return "Choose an order."
    if (!order) return "This order no longer has a balance."
    if (!(value > 0)) return "Enter a payment amount."
    if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) return "Amount can have at most two decimal places."
    if (value > order.pending) return `The pending balance is ${cash(order.pending)}.`
    if (!date) return "Choose a payment date."
    if (date > data.today) return "The payment date cannot be in the future."
    return ""
  }
  // While checking, the balance can still change under us.
  const stale = checking ? problem() : ""
  const left = order ? (Math.round(order.pending * 100) - Math.round(value * 100)) / 100 : 0

  function check() {
    const found = problem()
    setError(found)
    setChecking(!found)
  }

  async function save() {
    setBusy(true)
    setError("")
    try {
      await request("POST", `/orders/${encodeURIComponent(orderId)}/payments`, { amount: value, method, date, note })
      onClose()
      void onSaved()
    } catch (failure) {
      setError(explain(failure))
      setBusy(false)
    }
  }

  return (
    <Drawer title="Record payment" onClose={onClose}>
      <form
        className="fields"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!checking) check()
          else if (!stale && !busy) void save()
        }}
      >
        {!data.owing.length ? <p className="empty">No order has a balance to pay.</p> : null}
        {!checking ? (
          <>
            <Field label="Order">
              <select value={orderId} onChange={(event) => setOrderId(event.target.value)}>
                <option value="">Choose an order</option>
                {data.owing.map((row) => <option key={row.id} value={row.id}>{row.id} · {row.company}</option>)}
              </select>
            </Field>
          </>
        ) : null}
        {order ? (
          <dl className="facts">
            <div><dt>Total</dt><dd>{cash(order.total)}</dd></div>
            <div><dt>Paid</dt><dd>{cash(order.paid)}</dd></div>
            <div><dt>Pending</dt><dd><strong>{cash(order.pending)}</strong></dd></div>
          </dl>
        ) : null}
        {!checking ? (
          <>
            <div className="fields two">
              <Field label={`Amount (${company.currency})`}><input type="number" min={0} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
              <Field label="Method">
                <select value={method} onChange={(event) => setMethod(event.target.value as PayMethod)}>
                  {company.paymentMethods.map((name) => <option key={name}>{name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Date"><input type="date" max={data.today} value={date} onChange={(event) => setDate(event.target.value)} /></Field>
            <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Advance, balance, receipt no." /></Field>
          </>
        ) : !stale ? (
          <p className="check" role="status">
            Record <strong>{cash(value)}</strong> by {method}, dated {formatDate(date)}, on {orderId} ({order?.company}).{" "}
            {left > 0 ? `${cash(left)} will still be pending.` : "This pays the order in full."}
          </p>
        ) : null}
        {stale || error ? <p className="form-error" role="alert">{stale || error}</p> : null}
        {checking ? (
          <div className="row-actions">
            {/* Distinct keys, so a double click on "Check" cannot land on the save button. */}
            <button key="save" type="submit" className="btn primary" disabled={busy || Boolean(stale)}>{busy ? "Saving…" : "Confirm and save"}</button>
            <button key="back" type="button" className="btn" disabled={busy} onClick={() => { setChecking(false); setError("") }}>Back</button>
          </div>
        ) : (
          <button key="check" type="submit" className="btn primary" disabled={!data.owing.length}>Check payment</button>
        )}
      </form>
    </Drawer>
  )
}

function VoidDrawer({ payment, onClose, onSaved }: { payment: PaymentRow | undefined; onClose: () => void; onSaved: () => Promise<void> }) {
  const { request } = useUser()
  const { cash } = useCompany()
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    if (!payment) return
    setBusy(true)
    setError("")
    try {
      await request("POST", `/orders/${encodeURIComponent(payment.orderId)}/payments/${encodeURIComponent(payment.id)}/void`, { reason })
      onClose()
      void onSaved()
    } catch (failure) {
      setError(explain(failure))
      setBusy(false)
    }
  }

  return (
    <Drawer title="Void payment" onClose={onClose}>
      {!payment || payment.voidedAt ? (
        <p className="empty">{payment ? "This payment is already void." : "This payment is no longer listed."}</p>
      ) : (
        <form
          className="fields"
          onSubmit={(event) => {
            event.preventDefault()
            if (reason.trim() && !busy) void save()
          }}
        >
          <p><strong>{cash(payment.amount)}</strong> by {payment.method}, dated {formatDate(payment.date)}, on {payment.orderId} ({payment.company}). Recorded by {payment.recordedBy}.</p>
          <p className="check">The amount will count as unpaid again. The payment stays on record, and voiding cannot be undone.</p>
          <Field label="Reason"><textarea rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button type="submit" className="btn danger" disabled={busy || !reason.trim()}>{busy ? "Voiding…" : "Void payment"}</button>
        </form>
      )}
    </Drawer>
  )
}
