import { useState } from "react"
import { canExpense, customerName, formatDate, qar, todayISO } from "../../domain.ts"
import { addExpense } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Drawer, Field, Pill } from "../../components/ui.tsx"
import type { ExpenseCategory } from "../../types.ts"

const CATEGORIES: ExpenseCategory[] = ["production", "delivery", "overhead"]

export function Expenses() {
  const { db, user } = useBooks()
  const [open, setOpen] = useState(false)
  const operating = db.expenses.filter((expense) => expense.category !== "supplier")
  const suppliers = db.expenses.filter((expense) => expense.category === "supplier")
  const operatingTotal = operating.reduce((sum, expense) => sum + expense.amount, 0)
  const supplierTotal = suppliers.reduce((sum, expense) => sum + expense.amount, 0)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Expenses</h1>
          <p className="sub">Workshop and delivery costs reduce the order margin. Supplier invoices are the stock you bought.</p>
        </div>
        {canExpense(user.role) ? <button type="button" className="btn primary" onClick={() => setOpen(true)}>Add expense</button> : null}
      </header>
      <section className="answers">
        <article className="answer"><span>Operating costs</span><strong>{qar(operatingTotal)}</strong><em>Production, delivery, overhead</em></article>
        <article className="answer"><span>Supplier payments</span><strong>{qar(supplierTotal)}</strong><em>Raised when goods are received</em></article>
      </section>
      <div className="table-wrap card">
        <table className="table">
          <thead><tr><th>Date</th><th>Kind</th><th>Note</th><th>Order</th><th>Amount</th></tr></thead>
          <tbody>
            {db.expenses.map((expense) => (
              <tr key={expense.id}>
                <td>{formatDate(expense.date)}</td>
                <td><Pill tone={expense.category === "supplier" ? "gold" : "neutral"}>{expense.category}</Pill></td>
                <td>{expense.note}<div className="muted">{expense.recordedBy}</div></td>
                <td>{expense.orderId ? `${expense.orderId} · ${customerName(db, db.orders.find((order) => order.id === expense.orderId)?.customerId ?? "")}` : "—"}</td>
                <td>{qar(expense.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? <ExpenseForm onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function ExpenseForm({ onClose }: { onClose: () => void }) {
  const { db, user, run } = useBooks()
  const [category, setCategory] = useState<ExpenseCategory>("delivery")
  const [amount, setAmount] = useState(0)
  const [date, setDate] = useState(todayISO())
  const [orderId, setOrderId] = useState("")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const result = await run((current) => addExpense(current, user, { category, amount, date, note, orderId }))
    setBusy(false)
    if (result.error) setError(result.error)
    else onClose()
  }

  return (
    <Drawer title="Add expense" onClose={onClose}>
      <div className="fields">
        <Field label="Kind">
          <select value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory)}>
            {CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </Field>
        <div className="fields two">
          <Field label="Amount (QAR)"><input type="number" min={0} value={amount} onChange={(event) => setAmount(Number(event.target.value))} /></Field>
          <Field label="Date"><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></Field>
        </div>
        <Field label="Order, if this cost belongs to one">
          <select value={orderId} onChange={(event) => setOrderId(event.target.value)}>
            <option value="">Company overhead</option>
            {db.orders.map((order) => <option key={order.id} value={order.id}>{order.id}</option>)}
          </select>
        </Field>
        <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>Save expense</button>
      </div>
    </Drawer>
  )
}
