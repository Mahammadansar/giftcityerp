import { useState } from "react"
import { Link } from "react-router-dom"
import { customerName, formatDate, payLabel, payState, payTone, pendingOf, qar, scopeOrders, scopePayments } from "../../domain.ts"
import { useBooks } from "../../store.tsx"
import { Pill } from "../../components/ui.tsx"
import type { PayState } from "../../types.ts"

export function Payments() {
  const { db, user } = useBooks()
  const [filter, setFilter] = useState<PayState | "all">("all")
  const orders = scopeOrders(db, user)
  const payments = scopePayments(db, user)
  const rows = orders.filter((order) => filter === "all" || payState(db, order) === filter)
  const outstanding = orders.reduce((sum, order) => sum + pendingOf(db, order), 0)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Payments</h1>
          <p className="sub">{qar(outstanding)} is still outstanding. Supplier bills sit in the next phase.</p>
        </div>
      </header>
      <div className="filters">
        {(["all", "paid", "partial", "unpaid"] as const).map((key) => (
          <button key={key} type="button" className={filter === key ? "btn primary small" : "btn small"} onClick={() => setFilter(key)}>
            {key === "all" ? "All" : payLabel(key)}
          </button>
        ))}
      </div>
      <div className="table-wrap card">
        <table className="table">
          <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Pending</th></tr></thead>
          <tbody>
            {rows.map((order) => {
              const state = payState(db, order)
              return (
                <tr key={order.id}>
                  <td><Link to={`/office/orders/${order.id}`}>{order.id}</Link></td>
                  <td>{customerName(db, order.customerId)}</td>
                  <td><Pill tone={payTone(state)}>{payLabel(state)}</Pill></td>
                  <td>{qar(pendingOf(db, order))}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <article className="card">
        <h2>Recent receipts</h2>
        <ul className="timeline">
          {payments.slice(0, 12).map((payment) => (
            <li key={payment.id}>
              <strong>{qar(payment.amount)} · {payment.method} · {formatDate(payment.date)}</strong>
              <span>{payment.orderId} · {payment.note || "Receipt"} · {payment.recordedBy}</span>
            </li>
          ))}
        </ul>
      </article>
    </div>
  )
}
