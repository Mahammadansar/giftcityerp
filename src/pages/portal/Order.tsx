import { Link, useParams } from "react-router-dom"
import { formatDate } from "../../domain.ts"
import { useUser } from "../../store.tsx"
import { can } from "../../shared/permissions.ts"
import { useInvoice } from "../../useInvoice.ts"
import { useOrder } from "../../useResource.ts"
import { MoneyCard, StagePill } from "../../components/ui.tsx"
import { InvoiceSheet } from "../../components/InvoiceSheet.tsx"
import { DeliveryCard, ItemsCard, OrderPending, PaymentsCard, StageTimeline } from "../../components/order.tsx"

export function PortalOrder() {
  const { id = "" } = useParams()
  return <CustomerOrder key={id} id={id} />
}

/** The customer sees progress, their own money, and approves artwork. No internal steps or notes. */
function CustomerOrder({ id }: { id: string }) {
  const { user } = useUser()
  const { order, loadError, reload, ...actions } = useOrder(id)
  const invoice = useInvoice(id)

  if (!order) return <OrderPending error={loadError} back="/portal" retry={reload} />

  return (
    <div className="page">
      <header className="page-head no-print">
        <div>
          <Link className="back" to="/portal">← Your orders</Link>
          <h1>{order.id}</h1>
          <p className="sub">Deliver by {formatDate(order.deliveryDate)}</p>
        </div>
        <div className="row-actions">
          <StagePill order={order} />
          {can(user, "prices.view") && !order.cancelledAt ? <button type="button" className="btn" disabled={invoice.busy} onClick={() => void invoice.print()}>Download invoice</button> : null}
        </div>
      </header>
      {loadError ? <p className="banner no-print" role="alert">{loadError} Showing the last saved view.</p> : null}
      {invoice.error ? <p className="banner no-print" role="alert">{invoice.error}</p> : null}

      <article className="card no-print">
        <StageTimeline stage={order.stage} />
      </article>

      <section className="grid-2 columns no-print">
        <div className="stack">
          <ItemsCard order={order} actions={actions} approve={can(user, "artwork.approve") ? "Approve artwork" : undefined} />
          <DeliveryCard order={order} />
        </div>
        <div className="stack">
          {order.money && order.payStatus ? <article className="card"><MoneyCard order={order} /></article> : null}
          {can(user, "prices.view") ? <PaymentsCard order={order} /> : null}
        </div>
      </section>

      {invoice.invoice && !order.cancelledAt ? <div className="print-only"><InvoiceSheet invoice={invoice.invoice} /></div> : null}
    </div>
  )
}
