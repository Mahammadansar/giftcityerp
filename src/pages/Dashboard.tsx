// The CEO's dashboard: key numbers and charts from the live records. Every figure comes from the
// server. A part the person's permissions do not allow is missing from the answer, so it is not drawn.
import { useState } from "react"
import { Link } from "react-router-dom"
import { formatDate } from "../domain.ts"
import { orderPath } from "../shared/navigation.ts"
import type { DashboardView } from "../shared/api.ts"
import { useCompany, useUser } from "../store.tsx"
import { useResource } from "../useResource.ts"
import { Chip, PagePending, Pill } from "../components/ui.tsx"
import { shortDay, shortMonth } from "../chartFormat.ts"
import { Bars, Columns, Figure, Line } from "../components/charts.tsx"

const FUNNEL: Record<NonNullable<DashboardView["quotations"]>["funnel"][number]["status"], string> = {
  draft: "Draft",
  sent: "Sent, waiting",
  approved: "Approved",
  converted: "Converted to an order",
  rejected: "Rejected",
  expired: "Expired",
}

/** How often the figures are asked for again. The server keeps its answer for 10 seconds, so this is cheap. */
const REFRESH_MS = 30_000

export function Dashboard() {
  const { company } = useCompany()
  const [paused, setPaused] = useState(false)
  const { data, loadError, reload } = useResource<DashboardView>("/dashboard", { every: REFRESH_MS, paused, pauseWhenHidden: true })
  const updated = data ? new Date(data.generatedAt).toLocaleTimeString("en-GB", { timeZone: company.timezone || undefined, hour: "2-digit", minute: "2-digit", second: "2-digit" }) : ""
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="sub">{paused ? "Paused. The figures are not refreshing." : "Live figures from the company's records, refreshed every 30 seconds."}</p>
        </div>
        <div className="row-actions">
          {data ? <span className="muted" role="status">Updated at {updated}</span> : null}
          <button type="button" className="btn" aria-pressed={paused} onClick={() => setPaused((now) => !now)}>{paused ? "Resume updates" : "Pause updates"}</button>
        </div>
      </header>
      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last numbers.</p> : null}
      {!data ? <PagePending error={loadError} retry={reload} /> : <Figures view={data} />}
    </div>
  )
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className={`dash-tile${tone ? ` ${tone}` : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function Figures({ view }: { view: DashboardView }) {
  const { user } = useUser()
  const { company, cash } = useCompany()
  const [span, setSpan] = useState<"days" | "months">("days")
  const { orders, collected, dues, sales, quotations, stock } = view
  const stage = (key: keyof typeof company.stages) => company.stages[key].label
  const orderLink = (id: string) => {
    const path = orderPath(user, id)
    return path ? <Link to={path}>{id}</Link> : <span>{id}</span>
  }
  const some = orders || collected || dues || sales || quotations || stock
  const hidden = !orders || !collected || !dues || !sales || !quotations || !stock

  return (
    <>
      {!some ? <div className="card state"><strong>Your role has no figures on this page.</strong><p className="muted">Ask an owner to give your role access to orders, payments, quotations, or stock.</p></div> : null}

      <section className="dash-tiles" aria-label="Key numbers">
        {orders ? <Tile label="Open orders" value={String(orders.open)} /> : null}
        {orders ? <Tile label="Late orders" value={String(orders.late)} tone={orders.late ? "bad" : undefined} /> : null}
        {orders ? <Tile label="Delivered this month" value={String(orders.deliveredThisMonth)} /> : null}
        {collected ? <Tile label="Collected today" value={cash(collected.today)} /> : null}
        {collected ? <Tile label="Collected this month" value={cash(collected.month)} /> : null}
        {dues ? <Tile label="Total owed" value={cash(dues.owed)} /> : null}
        {quotations ? <Tile label="Quotations waiting" value={String(quotations.waiting)} /> : null}
      </section>

      <section className="dash-grid">
        {collected ? (
          <Figure
            title="Money collected"
            caption={<>Amounts in {company.currency}. <span className="chips"><Chip on={span === "days"} onClick={() => setSpan("days")}>Last 30 days</Chip><Chip on={span === "months"} onClick={() => setSpan("months")}>Last 12 months</Chip></span></>}
            empty={(span === "days" ? collected.last30 : collected.months).every((point) => !point.amount)}
            emptyText="No payments have been collected in this period."
            table={span === "days"
              ? { heads: ["Day", "Collected"], rows: collected.last30.map((point) => [point.date, cash(point.amount)]) }
              : { heads: ["Month", "Collected"], rows: collected.months.map((point) => [point.month, cash(point.amount)]) }}
          >
            {span === "days"
              ? <Line points={collected.last30.map((point) => ({ label: point.date, value: point.amount }))} startLabel={shortDay(collected.last30[0]!.date)} endLabel={shortDay(collected.last30.at(-1)!.date)} />
              : <Columns points={collected.months.map((point) => ({ label: shortMonth(point.month), value: point.amount }))} />}
          </Figure>
        ) : null}

        {collected ? (
          <Figure title="Payments by method" caption="All recorded payments that are not voided." empty={!collected.byMethod.length} emptyText="No payments have been recorded." table={{ heads: ["Method", "Collected"], rows: collected.byMethod.map((row) => [row.method, cash(row.amount)]) }}>
            <Bars bars={collected.byMethod.map((row) => ({ label: row.method, value: row.amount, text: cash(row.amount) }))} />
          </Figure>
        ) : null}

        {dues ? (
          <Figure title="Who owes the most" caption="Unpaid balance on orders that are not cancelled." empty={!dues.whoOwesMost.length} emptyText="Nobody owes anything." table={{ heads: ["Customer", "Owes"], rows: dues.whoOwesMost.map((row) => [row.name, cash(row.owed)]) }}>
            <Bars bars={dues.whoOwesMost.map((row) => ({ label: row.name, value: row.owed, text: cash(row.owed) }))} />
          </Figure>
        ) : null}

        {dues ? (
          <Figure title="Ageing of dues" caption="How long ago the unpaid orders were made." empty={dues.ageing.every((row) => !row.amount)} emptyText="Nothing is owed." table={{ heads: ["Age", "Owed", "Orders"], rows: dues.ageing.map((row) => [row.label, cash(row.amount), row.orders]) }}>
            <Bars bars={dues.ageing.map((row) => ({ label: row.label, value: row.amount, text: cash(row.amount), note: `${row.orders} ${row.orders === 1 ? "order" : "orders"}` }))} />
          </Figure>
        ) : null}

        {orders ? (
          <Figure title="Open orders by stage" caption="The workload waiting at each stage." empty={!orders.open} emptyText="No order is open." table={{ heads: ["Stage", "Orders"], rows: orders.byStage.map((row) => [stage(row.stage), row.count]) }}>
            <Bars bars={orders.byStage.map((row) => ({ label: stage(row.stage), value: row.count }))} />
          </Figure>
        ) : null}

        {orders ? (
          <Figure title="Orders created per month" caption="The last 12 months, cancelled orders left out." empty={orders.created.every((row) => !row.count)} emptyText="No orders were created in the last 12 months." table={{ heads: ["Month", "Orders"], rows: orders.created.map((row) => [row.month, row.count]) }}>
            <Columns points={orders.created.map((row) => ({ label: shortMonth(row.month), value: row.count }))} label={String} />
          </Figure>
        ) : null}

        {orders ? (
          <article className="chart card">
            <h3>On time delivery</h3>
            <p className="muted">Delivered in the last 12 months, against the date promised.</p>
            {orders.onTime.rate === null ? <p className="empty">No delivered order has a delivery date recorded yet.</p> : (
              <p className="big-rate"><strong>{orders.onTime.rate}%</strong> <span className="muted">{orders.onTime.onTime} of {orders.onTime.onTime + orders.onTime.late} on time</span></p>
            )}
            <p className="muted" role="note">
              {orders.onTime.leftOut
                ? `${orders.onTime.leftOut} delivered ${orders.onTime.leftOut === 1 ? "order was" : "orders were"} left out because no delivery date is recorded.`
                : "No delivered order was left out."}
            </p>
          </article>
        ) : null}

        {sales ? (
          <Figure title="Top customers" caption="By order value, last 12 months." empty={!sales.topCustomers.length} emptyText="No orders in the last 12 months." table={{ heads: ["Customer", "Value", "Orders"], rows: sales.topCustomers.map((row) => [row.name, cash(row.value), row.orders]) }}>
            <Bars bars={sales.topCustomers.map((row) => ({ label: row.name, value: row.value, text: cash(row.value), note: `${row.orders} ${row.orders === 1 ? "order" : "orders"}` }))} />
          </Figure>
        ) : null}

        {sales ? (
          <Figure title="Sales by salesperson" caption="By order value, last 12 months." empty={!sales.salespeople.length} emptyText="No orders in the last 12 months." table={{ heads: ["Salesperson", "Value", "Orders"], rows: sales.salespeople.map((row) => [row.name, cash(row.value), row.orders]) }}>
            <Bars bars={sales.salespeople.map((row) => ({ label: row.name, value: row.value, text: cash(row.value), note: `${row.orders} ${row.orders === 1 ? "order" : "orders"}` }))} />
          </Figure>
        ) : null}

        {quotations ? (
          <Figure
            title="Quotations today"
            caption={<>A snapshot of today, not a trend. {quotations.conversionRate === null ? "No quotation has left draft yet." : `${quotations.conversionRate}% of quotations that left draft became orders.`}</>}
            empty={quotations.funnel.every((row) => !row.count)}
            emptyText="There are no quotations."
            table={{ heads: ["Status", "Quotations"], rows: quotations.funnel.map((row) => [FUNNEL[row.status], row.count]) }}
          >
            <Bars bars={quotations.funnel.map((row) => ({ label: FUNNEL[row.status], value: row.count }))} />
          </Figure>
        ) : null}
      </section>

      {orders ? (
        <article className="card stack">
          <h2>Late orders</h2>
          {!orders.lateOrders.length ? <p className="empty">No order is late.</p> : (
            <ul className="mini-lines">
              {orders.lateOrders.map((row) => (
                <li key={row.id}>{orderLink(row.id)} · {row.customer} · due {formatDate(row.deliveryDate)} · <Pill tone="bad">{row.daysLate} {row.daysLate === 1 ? "day" : "days"} late</Pill> · {stage(row.stage)}</li>
              ))}
            </ul>
          )}
          {orders.late > orders.lateOrders.length ? <p className="muted">The {orders.lateOrders.length} longest overdue are shown, of {orders.late}.</p> : null}
        </article>
      ) : null}

      {stock ? (
        <section className="dash-grid">
          <article className="card stack">
            <h2>Materials that are short</h2>
            <p className="muted">What every open order needs, beyond what is on hand.</p>
            {!stock.short.length ? <p className="empty">No material is short.</p> : (
              <ul className="mini-lines">
                {stock.short.map((row) => <li key={row.id}><strong>{row.name}</strong> · short by {row.short} {row.unit} · {row.onHand} on hand{row.onHandEstimated ? <> <Pill tone="warn">Estimate</Pill> (estimated stock)</> : null}</li>)}
              </ul>
            )}
          </article>
          <article className="card stack">
            <h2>Stock at or below its reorder level</h2>
            {!stock.low.length ? <p className="empty">No material is at its reorder level.</p> : (
              <ul className="mini-lines">
                {stock.low.map((row) => <li key={row.id}><strong>{row.name}</strong> · {row.onHand} {row.unit} on hand, reorder at {row.reorderLevel}{row.onHandEstimated ? <> <Pill tone="warn">Estimate</Pill></> : null}</li>)}
              </ul>
            )}
          </article>
        </section>
      ) : null}

      {some && hidden ? <p className="muted">Some parts are not shown because your role does not include them.</p> : null}
    </>
  )
}
