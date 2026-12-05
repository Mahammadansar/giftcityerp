import { useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { explain } from "../../api.ts"
import { formatDate } from "../../domain.ts"
import type { CustomerLogin, CustomerRow, CustomersView, CustomerView } from "../../shared/api.ts"
import { useCompany, useDesk } from "../../store.tsx"
import { useResource, useSave } from "../../useResource.ts"
import { Chip, Drawer, Field, PagePending, Pill } from "../../components/ui.tsx"
import { ExportButton, ImportDrawer } from "../../components/excel.tsx"
import { can } from "../../shared/permissions.ts"
import { useUser } from "../../store.tsx"

const STATUSES = [["active", "Active"], ["inactive", "Switched off"], ["all", "All"]] as const
const BLANK = { company: "", contact: "", phone: "", email: "", address: "", sector: "", salespersonId: "" }

export function Customers() {
  const [params, setParams] = useSearchParams()
  const q = params.get("q") ?? ""
  const owner = params.get("owner") ?? ""
  const status = STATUSES.find(([key]) => key === params.get("status"))?.[0] ?? "active"
  const query = new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(owner ? { owner } : {}), status }).toString()
  const { data, loadError, reload } = useResource<CustomersView>(`/customers?${query}`)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const { user } = useUser()
  const navigate = useNavigate()
  // Only someone who may see prices is sent what customers owe.
  const owes = Boolean(data?.customers.some((row) => row.owed !== undefined))

  // Filters live in the address, so they survive opening a customer and coming back.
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
          <h1>Customers</h1>
          <p className="sub">The companies you sell to, and who looks after each.</p>
        </div>
        <div className="row-actions">
          {can(user, "customers.export") ? <ExportButton path={`/customers/export.xlsx?${query}`} /> : null}
          {can(user, "customers.import") ? <button type="button" className="btn" onClick={() => setImporting(true)}>Import from Excel</button> : null}
          {data?.canAdd ? <button type="button" className="btn primary" onClick={() => setAdding(true)}>Add customer</button> : null}
        </div>
      </header>

      <div className="toolbar">
        <input type="search" className="search" placeholder="Search name, contact, email, phone" aria-label="Search customers" value={q} onChange={(event) => setFilter("q", event.target.value)} />
        <div className="chips" role="group" aria-label="Status">
          {STATUSES.map(([key, label]) => <Chip key={key} on={status === key} onClick={() => setFilter("status", key === "active" ? "" : key)}>{label}</Chip>)}
        </div>
        {data?.manageAll ? (
          <Field label="Owner">
            <select value={owner} onChange={(event) => setFilter("owner", event.target.value)}>
              <option value="">Everyone</option>
              {data.owners.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </Field>
        ) : null}
      </div>

      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved list.</p> : null}
      {!data ? <PagePending error={loadError} retry={reload} /> : !data.customers.length ? (
        <div className="card state"><strong>{q || owner || status !== "active" ? "No customers match these filters." : "No customers yet."}</strong></div>
      ) : (
        <div className="table-wrap card">
          <table className="table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Contact</th>
                <th>Owner</th>
                <th className="num">Orders</th>
                {owes ? <th className="num">Owes</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.customers.map((row) => <Row key={row.id} row={row} owes={owes} />)}
            </tbody>
          </table>
        </div>
      )}

      {importing ? <ImportDrawer list="customers" title="Import customers" onClose={() => setImporting(false)} onDone={() => void reload()} /> : null}
      {adding && data ? <AddDrawer view={data} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); navigate(`/office/customers/${id}`) }} /> : null}
    </div>
  )
}

function Row({ row, owes }: { row: CustomerRow; owes: boolean }) {
  const { cash } = useCompany()
  return (
    <tr>
      <td>
        <Link to={`/office/customers/${row.id}`}><strong>{row.company}</strong></Link>
        {row.active ? null : <> <Pill tone="neutral">Switched off</Pill></>}
      </td>
      <td>{row.contact}<br /><span className="muted">{row.phone}</span></td>
      <td>{row.ownerName}</td>
      <td className="num">{row.orders}</td>
      {owes ? <td className="num">{row.owed ? cash(row.owed) : "–"}</td> : null}
    </tr>
  )
}

/** The fields of a customer, for adding or editing. A duplicate can be kept only by someone who manages all customers. */
function Form({ view, start, submit, busy, error, label }: {
  view: Pick<CustomersView, "owners" | "manageAll">
  start: typeof BLANK
  submit: (fields: typeof BLANK, allowDuplicate: boolean) => void
  busy: boolean
  error: string
  label: string
}) {
  const [fields, setFields] = useState(start)
  const set = (key: keyof typeof BLANK) => (event: { target: { value: string } }) => setFields({ ...fields, [key]: event.target.value })
  const duplicate = view.manageAll && error.startsWith("There is already")
  return (
    <form className="fields" onSubmit={(event) => { event.preventDefault(); if (!busy) submit(fields, false) }}>
      <Field label="Company"><input value={fields.company} onChange={set("company")} maxLength={200} required /></Field>
      <div className="fields two">
        <Field label="Contact"><input value={fields.contact} onChange={set("contact")} maxLength={100} required /></Field>
        <Field label="Phone"><input value={fields.phone} onChange={set("phone")} maxLength={50} required /></Field>
      </div>
      <div className="fields two">
        <Field label="Email"><input type="email" value={fields.email} onChange={set("email")} maxLength={200} /></Field>
        <Field label="Sector"><input value={fields.sector} onChange={set("sector")} maxLength={100} placeholder="Corporate" /></Field>
      </div>
      <Field label="Address"><input value={fields.address} onChange={set("address")} maxLength={500} /></Field>
      {view.manageAll ? (
        <Field label="Owner">
          <select value={fields.salespersonId} onChange={set("salespersonId")}>
            <option value="">Me</option>
            {view.owners.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </Field>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="row-actions">
        <button type="submit" className="btn primary" disabled={busy}>{label}</button>
        {duplicate ? <button type="button" className="btn" disabled={busy} onClick={() => submit(fields, true)}>Save it anyway</button> : null}
      </div>
    </form>
  )
}

function AddDrawer({ view, onClose, onSaved }: { view: CustomersView; onClose: () => void; onSaved: (id: string) => void }) {
  const { busy, error, save } = useSave()
  async function submit(fields: typeof BLANK, allowDuplicate: boolean) {
    const made = await save<CustomerView>("POST", "/customers", { ...fields, salespersonId: fields.salespersonId || undefined, ...(allowDuplicate ? { allowDuplicate } : {}) })
    if (made) onSaved(made.customer.id)
  }
  return (
    <Drawer title="Add customer" onClose={onClose}>
      <Form view={view} start={BLANK} submit={(fields, allow) => void submit(fields, allow)} busy={busy} error={error} label="Add customer" />
    </Drawer>
  )
}

export function CustomerPage() {
  const { id = "" } = useParams()
  const { data, loadError, replace, reload } = useResource<CustomerView>(`/customers/${encodeURIComponent(id)}`)
  const { cash } = useCompany()
  const { busy, error, save } = useSave()
  const [editing, setEditing] = useState(false)

  if (!data) return <div className="page"><Link className="back" to="/office/customers">← Customers</Link><PagePending error={loadError} retry={reload} /></div>
  const { customer } = data

  async function switchTo(active: boolean) {
    const next = await save<CustomerView>("PATCH", `/customers/${encodeURIComponent(id)}`, { active })
    if (next) replace(next)
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <Link className="back" to="/office/customers">← Customers</Link>
          <h1>{customer.company} {customer.active ? null : <Pill tone="neutral">Switched off</Pill>}</h1>
          <p className="sub">{customer.contact} · {customer.phone}{customer.email ? ` · ${customer.email}` : ""}</p>
        </div>
        {data.canEdit ? (
          <div className="row-actions">
            <button type="button" className="btn" onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className="btn" disabled={busy} onClick={() => void switchTo(!customer.active)}>{customer.active ? "Switch off" : "Switch on"}</button>
          </div>
        ) : null}
      </header>
      {loadError ? <p className="banner" role="alert">{loadError} Showing the last saved page.</p> : null}
      {error ? <p className="banner" role="alert">{error}</p> : null}
      {customer.active ? null : <p className="banner">This customer is switched off. Its orders and payments stay, but it cannot get new orders or quotations.</p>}

      <section className="card stack">
        <dl className="facts">
          <div><dt>Owner</dt><dd>{customer.ownerName}</dd></div>
          <div><dt>Sector</dt><dd>{customer.sector}</dd></div>
          <div><dt>Address</dt><dd>{customer.address || "–"}</dd></div>
          {data.owed !== undefined ? <div><dt>Owes</dt><dd><strong>{cash(data.owed)}</strong></dd></div> : null}
        </dl>
      </section>

      <section className="stack">
        <h2>Orders</h2>
        {!data.orders.length ? <div className="card state"><strong>No orders you can see.</strong></div> : (
          <div className="table-wrap card">
            <table className="table">
              <thead>
                <tr><th>Order</th><th>Opened</th><th>Delivery</th>{data.owed !== undefined ? <><th className="num">Total</th><th className="num">Paid</th><th className="num">Owes</th></> : null}</tr>
              </thead>
              <tbody>
                {data.orders.map((order) => (
                  <tr key={order.id}>
                    <td><Link to={`/office/orders/${order.id}`}><strong>{order.id}</strong></Link>{order.cancelled ? <> <Pill tone="bad">Cancelled</Pill></> : null}</td>
                    <td>{formatDate(order.createdAt)}</td>
                    <td>{formatDate(order.deliveryDate)}</td>
                    {data.owed !== undefined ? <><td className="num">{cash(order.total ?? 0)}</td><td className="num">{cash(order.paid ?? 0)}</td><td className="num">{order.pending ? cash(order.pending) : "–"}</td></> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {data.payments ? (
        <section className="stack">
          <h2>Payments</h2>
          {!data.payments.length ? <div className="card state"><strong>No payment recorded yet.</strong></div> : (
            <div className="table-wrap card">
              <table className="table">
                <thead><tr><th>Date</th><th>Order</th><th>Method</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {data.payments.map((payment) => (
                    <tr key={payment.id}>
                      <td>{formatDate(payment.date)}</td>
                      <td><Link to={`/office/orders/${payment.orderId}`}>{payment.orderId}</Link></td>
                      <td>{payment.method}</td>
                      <td className="num">{cash(payment.amount)}{payment.voidedAt ? <> <Pill tone="neutral">Voided</Pill></> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {data.logins ? <Logins data={data} onChange={reload} /> : null}

      <section className="stack">
        <h2>Activity</h2>
        {!data.activity.length ? <p className="muted">Nothing recorded yet.</p> : (
          <ul className="card activity">
            {data.activity.map((entry) => <li key={entry.id}><span>{entry.message}</span> <span className="muted">{entry.actor} · {formatDate(entry.at.slice(0, 10))}</span></li>)}
          </ul>
        )}
      </section>

      {editing ? (
        <Drawer title="Edit customer" onClose={() => setEditing(false)}>
          <EditForm data={data} onSaved={(next) => { replace(next); setEditing(false) }} />
        </Drawer>
      ) : null}
    </div>
  )
}

function EditForm({ data, onSaved }: { data: CustomerView; onSaved: (view: CustomerView) => void }) {
  const { busy, error, save } = useSave()
  const { customer } = data
  const start = { company: customer.company, contact: customer.contact, phone: customer.phone, email: customer.email, address: customer.address, sector: customer.sector, salespersonId: customer.salespersonId }
  async function submit(fields: typeof BLANK, allowDuplicate: boolean) {
    const next = await save<CustomerView>("PATCH", `/customers/${encodeURIComponent(customer.id)}`, { ...fields, ...(data.manageAll ? {} : { salespersonId: undefined }), ...(allowDuplicate ? { allowDuplicate } : {}) })
    if (next) onSaved(next)
  }
  // Someone limited to their own book cannot name an owner.
  return <Form view={{ owners: data.owners, manageAll: data.manageAll }} start={start} submit={(fields, allow) => void submit(fields, allow)} busy={busy} error={error} label="Save changes" />
}

/** Portal logins on this company. A login always belongs to a company: it moves to another, or is disabled. */
function Logins({ data, onChange }: { data: CustomerView; onChange: () => Promise<void> }) {
  const { request } = useDesk()
  const [message, setMessage] = useState("")
  const [target, setTarget] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [pick, setPick] = useState("")
  const others = [...new Map((data.otherLogins ?? []).map((login) => [login.id, login])).values()]
  const companies = useResource<CustomersView>("/customers?status=active").data?.customers.filter((row) => row.id !== data.customer.id) ?? []

  async function run(path: string, method: string, body: object) {
    setBusy(true)
    setMessage("")
    try {
      await request(method, path, body)
      await onChange()
    } catch (failure) {
      setMessage(explain(failure))
    } finally {
      setBusy(false)
    }
  }

  const row = (login: CustomerLogin) => (
    <li key={login.id}>
      <div className="split">
        <span><strong>{login.name}</strong> · {login.email} {login.active ? null : <Pill tone="neutral">Disabled</Pill>}</span>
        <span className="row-actions">
          <select aria-label={`Move ${login.name} to`} value={target[login.id] ?? ""} onChange={(event) => setTarget({ ...target, [login.id]: event.target.value })}>
            <option value="">Move to…</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.company}</option>)}
          </select>
          <button type="button" className="btn small" disabled={busy || !target[login.id]} onClick={() => void run(`/access/users/${login.id}/unlink-customer`, "POST", { customerId: target[login.id] })}>Move</button>
          {login.active ? <button type="button" className="btn small" disabled={busy} onClick={() => void run(`/access/users/${login.id}/unlink-customer`, "POST", { disable: true })}>Disable login</button> : null}
        </span>
      </div>
    </li>
  )

  return (
    <section className="stack">
      <h2>Portal logins</h2>
      {message ? <p className="banner" role="alert">{message}</p> : null}
      <ul className="card activity">
        {data.logins?.length ? data.logins.map(row) : <li className="muted">No one signs in to the portal for this company.</li>}
      </ul>
      {others.length ? (
        <div className="toolbar">
          <Field label="Link a login from another company">
            <select value={pick} onChange={(event) => setPick(event.target.value)}>
              <option value="">Choose a login</option>
              {others.map((login) => <option key={login.id} value={login.id}>{login.name} ({login.company})</option>)}
            </select>
          </Field>
          <button type="button" className="btn" disabled={busy || !pick} onClick={() => void run(`/access/users/${pick}/customer`, "PUT", { customerId: data.customer.id }).then(() => setPick(""))}>Link here</button>
        </div>
      ) : null}
      <p className="muted">Create a new portal login under Access, choosing this company.</p>
    </section>
  )
}
