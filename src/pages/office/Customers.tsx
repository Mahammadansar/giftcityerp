import { useState } from "react"
import { Link } from "react-router-dom"
import { canSell, formatDate, pendingOf, personName, qar, salesPeople, scopeCustomers, scopeOrders, todayISO, shiftDate } from "../../domain.ts"
import { addCustomer } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Drawer, Field } from "../../components/ui.tsx"

export function Customers() {
  const { db, user } = useBooks()
  const customers = scopeCustomers(db, user)
  const orders = scopeOrders(db, user)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState("")
  const active = customers.find((customer) => customer.id === selected)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Customers</h1>
          <p className="sub">Corporate history, open quotations, and what each account still owes.</p>
        </div>
        {canSell(user.role) ? <button type="button" className="btn primary" onClick={() => setOpen(true)}>Add customer</button> : null}
      </header>
      <div className="table-wrap card">
        <table className="table">
          <thead><tr><th>Company</th><th>Contact</th><th>Sector</th><th>Sales</th><th>Orders</th><th>Outstanding</th></tr></thead>
          <tbody>
            {customers.map((customer) => {
              const theirs = orders.filter((order) => order.customerId === customer.id)
              const due = theirs.reduce((sum, order) => sum + pendingOf(db, order), 0)
              return (
                <tr key={customer.id} onClick={() => setSelected(customer.id)} style={{ cursor: "pointer" }}>
                  <td><strong>{customer.company}</strong><div className="muted">{customer.address}</div></td>
                  <td>{customer.contact}<div className="muted">{customer.phone}</div></td>
                  <td>{customer.sector}</td>
                  <td>{personName(db, customer.salespersonId)}</td>
                  <td>{theirs.length}</td>
                  <td>{qar(due)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {active ? (
        <Drawer title={active.company} onClose={() => setSelected("")}>
          <p>{active.contact} · {active.phone}<br />{active.email}</p>
          <h2>Orders</h2>
          <ul className="timeline">
            {orders.filter((order) => order.customerId === active.id).map((order) => (
              <li key={order.id}><Link to={`/office/orders/${order.id}`}><strong>{order.id}</strong></Link><span>{formatDate(order.createdAt)} · due {qar(pendingOf(db, order))}</span></li>
            ))}
          </ul>
          <h2>Quotations</h2>
          <ul className="timeline">
            {db.quotations.filter((quote) => quote.customerId === active.id).map((quote) => (
              <li key={quote.id}><strong>{quote.id}</strong><span>{quote.status} · {formatDate(quote.createdAt)}</span></li>
            ))}
          </ul>
        </Drawer>
      ) : null}
      {open ? <CustomerForm onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function CustomerForm({ onClose }: { onClose: () => void }) {
  const { db, user, run } = useBooks()
  const [company, setCompany] = useState("")
  const [contact, setContact] = useState("")
  const [phone, setPhone] = useState("+974 ")
  const [email, setEmail] = useState("")
  const [address, setAddress] = useState("Doha, Qatar")
  const [sector, setSector] = useState("Corporate")
  const [salespersonId, setSalespersonId] = useState(user.id)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const result = await run((current) => addCustomer(current, user, { company, contact, phone, email, address, sector, salespersonId }))
    setBusy(false)
    if (result.error) setError(result.error)
    else onClose()
  }

  return (
    <Drawer title="Add customer" onClose={onClose}>
      <div className="fields">
        <Field label="Company"><input value={company} onChange={(event) => setCompany(event.target.value)} /></Field>
        <Field label="Contact person"><input value={contact} onChange={(event) => setContact(event.target.value)} /></Field>
        <Field label="Phone"><input value={phone} onChange={(event) => setPhone(event.target.value)} /></Field>
        <Field label="Email"><input value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
        <Field label="Address"><input value={address} onChange={(event) => setAddress(event.target.value)} /></Field>
        <Field label="Sector"><input value={sector} onChange={(event) => setSector(event.target.value)} /></Field>
        {user.role === "sales_executive" ? null : (
          <Field label="Salesperson">
            <select value={salespersonId} onChange={(event) => setSalespersonId(event.target.value)}>
              {salesPeople(db).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </Field>
        )}
        <p className="muted">Opened {formatDate(todayISO())}. Follow up by {formatDate(shiftDate(7))}.</p>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>Save customer</button>
      </div>
    </Drawer>
  )
}
