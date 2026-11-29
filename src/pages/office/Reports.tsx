import { useState } from "react"
import {
  customerName,
  formatDate,
  inRange,
  isOverdue,
  lastMonths,
  operatingExpenses,
  orderMoney,
  orderProfit,
  payState,
  pendingOf,
  personName,
  qar,
  supplierSpend,
  rangeFor,
  scopeOrders,
  scopePayments,
  todayISO,
} from "../../domain.ts"
import { useBooks } from "../../store.tsx"

type Preset = "today" | "week" | "month" | "year" | "custom"

export function Reports() {
  const { db, user } = useBooks()
  const today = todayISO()
  const [preset, setPreset] = useState<Preset>("month")
  const [from, setFrom] = useState(today.slice(0, 7) + "-01")
  const [to, setTo] = useState(today)
  const range = rangeFor(preset, today, from, to)
  const orders = scopeOrders(db, user).filter((order) => inRange(order.createdAt, range.from, range.to))
  const payments = scopePayments(db, user).filter((payment) => inRange(payment.date, range.from, range.to))
  const revenue = orders.reduce((sum, order) => sum + orderMoney(order).total, 0)
  const collected = payments.reduce((sum, payment) => sum + payment.amount, 0)
  const margin = orders.reduce((sum, order) => sum + orderMoney(order).profit, 0)
  const running = operatingExpenses(db, range.from, range.to)
  const suppliers = supplierSpend(db, range.from, range.to)
  const finished = orders.filter((order) => order.stage === "delivered").length
  const completion = orders.length ? Math.round((finished / orders.length) * 100) : 0
  const paidCount = orders.filter((order) => payState(db, order) === "paid").length
  const openCount = orders.filter((order) => payState(db, order) !== "paid").length
  const delayed = scopeOrders(db, user).filter((order) => isOverdue(order, today) && inRange(order.deliveryDate, "2000-01-01", today))

  const byPerson = new Map<string, number>()
  const byCustomer = new Map<string, number>()
  const byCategory = new Map<string, number>()
  for (const order of orders) {
    byPerson.set(order.salespersonId, (byPerson.get(order.salespersonId) ?? 0) + orderMoney(order).total)
    byCustomer.set(order.customerId, (byCustomer.get(order.customerId) ?? 0) + orderMoney(order).total)
    for (const item of order.items) {
      byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + item.qty * item.unitPrice)
    }
  }
  const months = lastMonths(6).map((month) => ({
    ...month,
    value: scopeOrders(db, user).filter((order) => order.createdAt.startsWith(month.key)).reduce((sum, order) => sum + orderMoney(order).total, 0),
  }))
  const maxMonth = Math.max(...months.map((month) => month.value), 1)
  const people = [...byPerson.entries()].sort((a, b) => b[1] - a[1])
  const customers = [...byCustomer.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  const categories = [...byCategory.entries()].sort((a, b) => b[1] - a[1])
  const maxPeople = Math.max(...people.map((row) => row[1]), 1)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Reports</h1>
          <p className="sub">{formatDate(range.from)} – {formatDate(range.to)}. Profit here is order value minus item cost, not a filed profit-and-loss.</p>
        </div>
      </header>
      <div className="filters">
        {(["today", "week", "month", "year", "custom"] as const).map((key) => (
          <button key={key} type="button" className={preset === key ? "btn primary small" : "btn small"} onClick={() => setPreset(key)}>{key}</button>
        ))}
        {preset === "custom" ? (
          <>
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="From" />
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="To" />
          </>
        ) : null}
      </div>
      <section className="answers">
        <article className="answer"><span>Sales</span><strong>{qar(revenue)}</strong><em>{orders.length} orders</em></article>
        <article className="answer"><span>Collected in range</span><strong>{qar(collected)}</strong><em>By payment date</em></article>
        <article className="answer"><span>Paid vs open</span><strong>{paidCount} / {openCount}</strong><em>Fully paid / still open</em></article>
        <article className="answer"><span>Profit after costs</span><strong>{qar(margin - running)}</strong><em>Item margin {qar(margin)}, minus operating costs dated in this range. Supplier payments {qar(suppliers)}. Completion {completion}%.</em></article>
      </section>
      <section className="grid-2">
        <article className="card">
          <h2>Sales by month</h2>
          <div className="bars">
            {months.map((month) => (
              <div key={month.key} className="bar-row">
                <span>{month.label}</span>
                <div className="bar-track"><i style={{ width: `${(month.value / maxMonth) * 100}%` }} /></div>
                <strong>{qar(month.value)}</strong>
              </div>
            ))}
          </div>
        </article>
        <article className="card">
          <h2>Sales by salesperson</h2>
          <div className="bars">
            {people.map(([id, value]) => (
              <div key={id} className="bar-row">
                <span>{personName(db, id).split(" ")[0]}</span>
                <div className="bar-track"><i style={{ width: `${(value / maxPeople) * 100}%` }} /></div>
                <strong>{qar(value)}</strong>
              </div>
            ))}
            {!people.length ? <p className="empty">No sales in this range.</p> : null}
          </div>
        </article>
        <article className="card">
          <h2>Top customers</h2>
          <ul className="timeline">
            {customers.map(([id, value]) => <li key={id}><strong>{customerName(db, id)}</strong><span>{qar(value)} · outstanding {qar(scopeOrders(db, user).filter((order) => order.customerId === id).reduce((sum, order) => sum + pendingOf(db, order), 0))}</span></li>)}
          </ul>
        </article>
        <article className="card">
          <h2>Orders by category</h2>
          <ul className="timeline">
            {categories.map(([name, value]) => <li key={name}><strong>{name}</strong><span>{qar(value)}</span></li>)}
          </ul>
        </article>
      </section>
      <article className="card">
        <h2>Profit by order</h2>
        <ul className="timeline">
          {orders
            .slice()
            .sort((a, b) => orderProfit(db, b) - orderProfit(db, a))
            .slice(0, 8)
            .map((order) => <li key={order.id}><strong>{order.id} · {customerName(db, order.customerId)}</strong><span>{qar(orderProfit(db, order))} after item cost and costs booked to this order</span></li>)}
          {!orders.length ? <li>No orders in this range.</li> : null}
        </ul>
      </article>
      <article className="card">
        <h2>Delayed deliveries</h2>
        <ul className="timeline">
          {delayed.map((order) => <li key={order.id}><strong>{order.id} · {customerName(db, order.customerId)}</strong><span>Due {formatDate(order.deliveryDate)}</span></li>)}
          {!delayed.length ? <li>No overdue orders.</li> : null}
        </ul>
      </article>
    </div>
  )
}
