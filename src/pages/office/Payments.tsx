import { Link, Navigate, useSearchParams } from "react-router-dom"
import { formatDate, payLabel, payTone, qar } from "../../domain.ts"
import { canOpenPayments } from "../../shared/permissions.ts"
import type { PaymentsView } from "../../shared/api.ts"
import { useUser } from "../../store.tsx"
import { useResource } from "../../useResource.ts"
import { Chip, Pill } from "../../components/ui.tsx"
import type { PayState } from "../../types.ts"

const FILTERS: PayState[] = ["unpaid", "partial", "paid"]

export function Payments() {
  const { user } = useUser()
  if (!canOpenPayments(user.role)) return <Navigate to="/office/orders" replace />
  return <PaymentsDesk />
}

function PaymentsDesk() {
  const { data, loadError, reload } = useResource<PaymentsView>("/payments")
  // The filter lives in the address, so it survives opening an order and coming back.
  const [params, setParams] = useSearchParams()
  const status = FILTERS.find((key) => key === params.get("status"))
  const orders = data?.orders ?? []
  const visible = orders.filter((order) => !status || order.payStatus === status)
  const show = (value: PayState | undefined) => setParams(value ? { status: value } : {}, { replace: true })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Payments</h1>
          <p className="sub">{data ? `${qar(data.outstanding)} is still outstanding across all orders.` : " "}</p>
        </div>
      </header>

      <div className="chips" role="group" aria-label="Payment status">
        <Chip on={!status} onClick={() => show(undefined)}>All</Chip>
        {FILTERS.map((key) => <Chip key={key} on={status === key} onClick={() => show(key)}>{payLabel(key)}</Chip>)}
      </div>

      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved figures.</p> : null}

      {!data ? (
        <div className="card state" role={loadError ? "alert" : "status"}>
          <strong>{loadError || "Loading payments…"}</strong>
          {loadError ? <button type="button" className="btn primary" onClick={() => void reload()}>Try again</button> : null}
        </div>
      ) : (
        <>
          {!visible.length ? (
            <div className="card state">
              <strong>{orders.length ? "No orders have this payment status." : "No orders yet."}</strong>
              {orders.length ? <button type="button" className="btn" onClick={() => show(undefined)}>Show all orders</button> : null}
            </div>
          ) : (
            <>
              <div className="table-wrap card orders-table">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Customer</th>
                      <th className="num">Total</th>
                      <th className="num">Paid</th>
                      <th className="num">Pending</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((order) => (
                      <tr key={order.id}>
                        <td><Link to={`/office/orders/${order.id}`}><strong>{order.id}</strong></Link></td>
                        <td>{order.company}</td>
                        <td className="num">{qar(order.total)}</td>
                        <td className="num">{qar(order.paid)}</td>
                        <td className="num"><strong>{qar(order.pending)}</strong></td>
                        <td><Pill tone={payTone(order.payStatus)}>{payLabel(order.payStatus)}</Pill></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="order-cards">
                {visible.map((order) => (
                  <li key={order.id}>
                    <Link className="card" to={`/office/orders/${order.id}`}>
                      <div className="split">
                        <strong>{order.id}</strong>
                        <Pill tone={payTone(order.payStatus)}>{payLabel(order.payStatus)}</Pill>
                      </div>
                      <span>{order.company}</span>
                      <span className="muted">Paid {qar(order.paid)} of {qar(order.total)}</span>
                      <strong>{qar(order.pending)} pending</strong>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}

          <article className="card stack">
            <h2>Recent receipts</h2>
            <ul className="timeline">
              {data.receipts.map((payment) => (
                <li key={payment.id}>
                  <div className="split"><strong>{qar(payment.amount)} · {payment.method}</strong><span className="muted">{formatDate(payment.date)}</span></div>
                  <div><Link to={`/office/orders/${payment.orderId}`}>{payment.orderId}</Link> · {payment.company}</div>
                  <div className="muted">{payment.note || "Receipt"} · {payment.recordedBy}</div>
                </li>
              ))}
            </ul>
            {!data.receipts.length ? <p className="empty">No payment recorded yet.</p> : null}
          </article>
        </>
      )}
    </div>
  )
}
