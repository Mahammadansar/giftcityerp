import { Link, useParams } from "react-router-dom"
import { formatDate, isOverdue } from "../../domain.ts"
import { can, covers } from "../../shared/permissions.ts"
import { canOpen } from "../../shared/navigation.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useOrder } from "../../useResource.ts"
import { CustomerName, DocumentSheet, MoneyCard, Pill, StagePill } from "../../components/ui.tsx"
import { ActivityCard, CancelOrder, DeliveryCard, ItemsCard, NextStep, OrderPending, PaymentsCard, StageOverride, StageTimeline } from "../../components/order.tsx"

export function OrderDetail() {
  const { id = "" } = useParams()
  // A new key per order, so one order's half-typed payment never carries to another.
  return <OrderRecord key={id} id={id} />
}

function OrderRecord({ id }: { id: string }) {
  const { user } = useUser()
  const { order, loadError, reload, ...actions } = useOrder(id)
  const { company, today } = useCompany()

  if (!order) return <OrderPending error={loadError} back="/office/orders" retry={reload} />
  const late = isOverdue(order, today)
  const showMoney = can(user, "prices.view")

  return (
    <div className="page">
      <header className="page-head no-print">
        <div>
          <Link className="back" to="/office/orders">← Orders</Link>
          <h1>{order.id}</h1>
          <p className="sub">{order.customer ? <CustomerName id={order.customer.id} name={order.customer.company} /> : null} · {order.customer?.contact} · {order.customer?.phone}</p>
        </div>
        <div className="row-actions">
          {late ? <Pill tone="bad">Late</Pill> : null}
          <StagePill order={order} />
          {showMoney && !order.cancelledAt ? <button type="button" className="btn" onClick={() => window.print()}>Print invoice</button> : null}
          {canOpen(user, `/production/orders/${order.id}`) ? <Link className="btn" to={`/production/orders/${order.id}`}>Open on the floor</Link> : null}
        </div>
      </header>
      {loadError ? <p className="banner no-print" role="alert">{loadError} Showing the last saved view.</p> : null}

      <article className="card stack no-print">
        <StageTimeline stage={order.stage} />
        <dl className="facts row">
          <div><dt>Opened</dt><dd>{formatDate(order.createdAt)}</dd></div>
          <div><dt>Deliver by</dt><dd className={late ? "late" : ""}>{formatDate(order.deliveryDate)}</dd></div>
          <div><dt>Sales</dt><dd>{order.salesperson?.name}</dd></div>
          <div><dt>Team</dt><dd>{order.productionTeam}</dd></div>
        </dl>
        <NextStep order={order} actions={actions} />
        <StageOverride order={order} actions={actions} />
        <CancelOrder order={order} actions={actions} />
      </article>

      <section className="grid-2 columns no-print">
        <div className="stack">
          <ItemsCard order={order} actions={actions} approve={covers(user, "artwork.edit", order.salesperson?.id ?? "") ? "Customer approved the artwork" : undefined} />
          <DeliveryCard order={order} />
        </div>
        <div className="stack">
          {order.money && order.payStatus ? <article className="card"><MoneyCard order={order} /></article> : null}
          {showMoney ? <PaymentsCard order={order} actions={actions} /> : null}
          <ActivityCard order={order} />
        </div>
      </section>

      {order.money && !order.cancelledAt ? (
        <div className="print-only">
          <DocumentSheet
            kind="Invoice"
            number={order.id.replace(/^[^-]+/, company.invoicePrefix)}
            date={order.createdAt}
            party={order.customer?.company ?? ""}
            address={order.address}
            lines={order.items.map((item) => ({ ...item, unitPrice: item.unitPrice ?? 0 }))}
            discount={order.discount ?? 0}
            vatRate={order.vatRate ?? 0}
            paid={order.money.paid}
            notes={order.instructions}
          />
        </div>
      ) : null}
    </div>
  )
}
