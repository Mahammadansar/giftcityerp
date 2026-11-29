import { useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { CATALOG, customerName, formatDate, isOverdue, payLabel, payState, payTone, personName, qar, salesPeople, scopeCustomers, scopeOrders, STAGE_LABEL, stageTone, todayISO, canSell, shiftDate } from "../../domain.ts"
import { addOrder } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Drawer, Field, Pill } from "../../components/ui.tsx"
import type { LineDraft, OrderStage } from "../../types.ts"

type DraftLine = LineDraft & { key: string }

export function Orders() {
  const { db, user } = useBooks()
  const [params, setParams] = useSearchParams()
  const q = params.get("q") ?? ""
  const [stage, setStage] = useState<OrderStage | "all">("all")
  const [open, setOpen] = useState(false)
  const today = todayISO()
  const orders = scopeOrders(db, user)
  const visible = orders.filter((order) => {
    const company = customerName(db, order.customerId).toLowerCase()
    const haystack = `${order.id} ${company} ${order.items.map((item) => item.name).join(" ")}`.toLowerCase()
    const matchesQuery = !q || haystack.includes(q.toLowerCase())
    const matchesStage = stage === "all" || order.stage === stage
    return matchesQuery && matchesStage
  })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Orders</h1>
          <p className="sub">One order can carry several products. The floor tracks each line on its own.</p>
        </div>
        {canSell(user.role) ? <button type="button" className="btn primary" onClick={() => setOpen(true)}>New order</button> : null}
      </header>
      <div className="filters">
        <input className="search" style={{ marginLeft: 0 }} placeholder="Filter this list" value={q} onChange={(event) => {
          const next = new URLSearchParams(params)
          if (event.target.value) next.set("q", event.target.value)
          else next.delete("q")
          setParams(next, { replace: true })
        }} aria-label="Filter orders" />
        <select value={stage} onChange={(event) => setStage(event.target.value as OrderStage | "all")} aria-label="Stage">
          <option value="all">All stages</option>
          {Object.entries(STAGE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <div className="table-wrap card">
        <table className="table">
          <thead>
            <tr><th>Order</th><th>Customer</th><th>Products</th><th>Value</th><th>Payment</th><th>Stage</th><th>Delivery</th><th>Sales</th></tr>
          </thead>
          <tbody>
            {visible.map((order) => {
              const money = order.items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0) - order.discount
              const state = payState(db, order)
              return (
                <tr key={order.id}>
                  <td><Link to={`/office/orders/${order.id}`}><strong>{order.id}</strong></Link><div className="muted">{formatDate(order.createdAt)}</div></td>
                  <td>{customerName(db, order.customerId)}</td>
                  <td><ul className="mini-lines">{order.items.map((item) => <li key={item.id}>{item.qty} × {item.name}</li>)}</ul></td>
                  <td>{qar(money)}</td>
                  <td><Pill tone={payTone(state)}>{payLabel(state)}</Pill></td>
                  <td><Pill tone={stageTone(order.stage)}>{STAGE_LABEL[order.stage]}</Pill></td>
                  <td className={isOverdue(order, today) ? "late" : ""}>{formatDate(order.deliveryDate)}</td>
                  <td>{personName(db, order.salespersonId)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!visible.length ? <p className="empty">No orders match this filter.</p> : null}
      </div>
      {open ? <OrderDrawer onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function OrderDrawer({ onClose }: { onClose: () => void }) {
  const { db, user, run } = useBooks()
  const customers = scopeCustomers(db, user)
  const people = salesPeople(db)
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "")
  const [salespersonId, setSalespersonId] = useState(user.role === "sales_executive" ? user.id : user.id)
  const [deliveryDate, setDeliveryDate] = useState(shiftDate(14))
  const [discount, setDiscount] = useState(0)
  const [instructions, setInstructions] = useState("")
  const [team, setTeam] = useState("Print Bay")
  const [lines, setLines] = useState<DraftLine[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const customer = customers.find((row) => row.id === customerId)
  const total = useMemo(() => lines.reduce((sum, line) => sum + Number(line.qty) * Number(line.unitPrice), 0) - discount, [lines, discount])

  function addLine(index: number) {
    const source = CATALOG[index]
    if (!source) return
    setLines((current) => [...current, { ...source, key: `${source.name}-${current.length}-${Date.now()}` }])
  }

  async function save() {
    setBusy(true)
    const result = await run((current) => addOrder(current, user, {
      customerId,
      salespersonId,
      deliveryDate,
      discount,
      vatRate: 0,
      instructions,
      address: customer?.address ?? "",
      productionTeam: team,
      items: lines,
    }))
    setBusy(false)
    if (result.error) setError(result.error)
    else onClose()
  }

  return (
    <Drawer title="New order" onClose={onClose}>
      <div className="fields">
        <Field label="Customer">
          <select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
            {customers.map((row) => <option key={row.id} value={row.id}>{row.company}</option>)}
          </select>
        </Field>
        {user.role === "sales_executive" ? null : (
          <Field label="Salesperson">
            <select value={salespersonId} onChange={(event) => setSalespersonId(event.target.value)}>
              {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </Field>
        )}
        <div className="fields two">
          <Field label="Delivery date"><input type="date" value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></Field>
          <Field label="Discount (QAR)"><input type="number" min={0} value={discount} onChange={(event) => setDiscount(Number(event.target.value))} /></Field>
        </div>
        <Field label="Production team">
          <select value={team} onChange={(event) => setTeam(event.target.value)}>
            {["Print Bay", "Atelier", "Soft Goods", "Awards Bench", "Unassigned"].map((name) => <option key={name}>{name}</option>)}
          </select>
        </Field>
        <Field label="Special instructions"><textarea rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)} /></Field>
        <Field label="Add a product">
          <select defaultValue="" onChange={(event) => { if (event.target.value) addLine(Number(event.target.value)); event.target.value = "" }}>
            <option value="">Choose from the gift list</option>
            {CATALOG.map((item, index) => <option key={item.name} value={index}>{item.name} · {qar(item.unitPrice)}</option>)}
          </select>
        </Field>
        <div className="line-editor">
          {lines.map((line) => (
            <div key={line.key} className="fields three">
              <Field label="Product"><input value={line.name} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, name: event.target.value } : row))} /></Field>
              <Field label="Qty"><input type="number" min={1} value={line.qty} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, qty: Number(event.target.value) } : row))} /></Field>
              <Field label="Price"><input type="number" min={0} value={line.unitPrice} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, unitPrice: Number(event.target.value) } : row))} /></Field>
              <button type="button" className="btn small danger" onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}>Remove</button>
            </div>
          ))}
        </div>
        <p>Order value before VAT: <strong>{qar(total)}</strong></p>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Confirm order"}</button>
      </div>
    </Drawer>
  )
}
