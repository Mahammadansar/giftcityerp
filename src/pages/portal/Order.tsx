import { Link, useParams } from "react-router-dom"
import { formatDate, STAGE_LABEL, stageTone } from "../../domain.ts"
import { useUser } from "../../store.tsx"
import { useOrder } from "../../useResource.ts"
import { DocumentSheet, MoneyCard, Pill } from "../../components/ui.tsx"
import { DeliveryCard, ItemsCard, OrderPending, PaymentsCard, StageTimeline } from "../../components/order.tsx"

export function PortalOrder() {
  const { id = "" } = useParams()
  return <CustomerOrder key={id} id={id} />
}

/** The customer sees progress, their own money, and approves artwork. No internal steps or notes. */
function CustomerOrder({ id }: { id: string }) {
  const { user } = useUser()
  const { order, loadError, reload, ...actions } = useOrder(id)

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
          <Pill tone={stageTone(order.stage)}>{STAGE_LABEL[order.stage]}</Pill>
          <button type="button" className="btn" onClick={() => window.print()}>Download invoice</button>
        </div>
      </header>
      {loadError ? <p className="banner no-print" role="alert">{loadError} Showing the last saved view.</p> : null}

      <article className="card no-print">
        <StageTimeline stage={order.stage} />
      </article>

      <section className="grid-2 columns no-print">
        <div className="stack">
          <ItemsCard order={order} actions={actions} approve="Approve artwork" />
          <DeliveryCard order={order} />
        </div>
        <div className="stack">
          <article className="card"><MoneyCard order={order} /></article>
          <PaymentsCard order={order} />
        </div>
      </section>

      <div className="print-only">
        <DocumentSheet
          kind="Invoice"
          number={order.id.replace("GC", "INV")}
          date={order.createdAt}
          party={user.title}
          address={order.address}
          lines={order.items.map((item) => ({ ...item, unitPrice: item.unitPrice ?? 0 }))}
          discount={order.discount ?? 0}
          vatRate={order.vatRate ?? 0}
          paid={order.money?.paid ?? 0}
          notes={order.instructions}
        />
      </div>
    </div>
  )
}
