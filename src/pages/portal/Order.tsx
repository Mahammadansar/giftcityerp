import { Link, useParams } from "react-router-dom"
import { formatDate } from "../../domain.ts"
import { useCompany, useUser } from "../../store.tsx"
import { can } from "../../shared/permissions.ts"
import { useOrder } from "../../useResource.ts"
import { DocumentSheet, MoneyCard, StagePill } from "../../components/ui.tsx"
import { DeliveryCard, ItemsCard, OrderPending, PaymentsCard, StageTimeline } from "../../components/order.tsx"

export function PortalOrder() {
  const { id = "" } = useParams()
  return <CustomerOrder key={id} id={id} />
}

/** The customer sees progress, their own money, and approves artwork. No internal steps or notes. */
function CustomerOrder({ id }: { id: string }) {
  const { user } = useUser()
  const { order, loadError, reload, ...actions } = useOrder(id)
  const { company } = useCompany()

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
          {can(user, "prices.view") && !order.cancelledAt ? <button type="button" className="btn" onClick={() => window.print()}>Download invoice</button> : null}
        </div>
      </header>
      {loadError ? <p className="banner no-print" role="alert">{loadError} Showing the last saved view.</p> : null}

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

      {order.money && !order.cancelledAt ? <div className="print-only">
        <DocumentSheet
          kind="Invoice"
          number={order.id.replace(/^[^-]+/, company.invoicePrefix)}
          date={order.createdAt}
          party={user.title}
          address={order.address}
          lines={order.items.map((item) => ({ ...item, unitPrice: item.unitPrice ?? 0 }))}
          discount={order.discount ?? 0}
          vatRate={order.vatRate ?? 0}
          paid={order.money.paid}
          notes={order.instructions}
        />
      </div> : null}
    </div>
  )
}
