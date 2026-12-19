import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { ExportButton } from "../../components/excel.tsx"
import { chargeTotal, formatDate, isOverdue, payLabel, payTone, STAGES, shiftDate } from "../../domain.ts"
import { explain } from "../../api.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useResource } from "../../useResource.ts"
import { can, isOwnOnly } from "../../shared/permissions.ts"
import type { OrderOptions, OrderSummary } from "../../shared/api.ts"
import { orderFiltered, orderMatches, PAY_FILTERS, readOrderFilters } from "../../shared/filters.ts"
import { chargesOf, type ChargeDraft } from "../../charges.ts"
import { ChargeLines } from "../../components/ChargeLines.tsx"
import { Chip, CustomerName, Drawer, Field, Pill, StagePill } from "../../components/ui.tsx"
import type { LineDraft } from "../../types.ts"

/** picked is the catalog product the line started from. */
type DraftLine = LineDraft & { key: string; picked: OrderOptions["catalog"][number] }

/** A line stays linked to its product until its name is typed over. */
const linkedTo = (line: DraftLine) => (line.name === line.picked.name ? line.picked : null)

/** What to say about a line that will hold no material, or "". */
function noReservation(line: DraftLine) {
  const product = linkedTo(line)
  if (!product) return "Typed product: no materials will be reserved."
  return product.reserves ? "" : "No bill of materials: nothing will be reserved."
}


/** base picks where a row opens: the office record, the floor's work order, or the customer's page. */
export function Orders({ base }: { base: "/office" | "/production" | "/portal" }) {
  const { user } = useUser()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const { data, loadError, reload } = useResource<{ orders: OrderSummary[] }>("/orders")
  const { company, cash, today } = useCompany()
  const showMoney = can(user, "prices.view")
  const mine = base === "/portal"
  const orderPath = (id: string) => (mine ? `/portal/orders/${id}` : `${base}/orders/${id}`)

  // Filters live in the address, so they survive opening an order and coming back.
  const filters = readOrderFilters((key) => params.get(key), showMoney)
  const { q, stage, pay, late, cancelled } = filters
  const filtered = orderFiltered(filters)

  function setFilter(key: "q" | "stage" | "pay" | "late" | "cancelled", value: string | undefined) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const orders = data?.orders ?? []
  const visible = orders.filter((order) => orderMatches(order, filters, today))
  const lateCount = orders.filter((order) => isOverdue(order, today)).length

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{mine ? "Your orders" : "Orders"}</h1>
          <p className="sub">{data ? `${visible.length} of ${orders.length} orders` : " "}</p>
        </div>
        <div className="row-actions">
          {can(user, "orders.export") ? <ExportButton path={`/orders/export.xlsx?${params.toString()}`} /> : null}
          {can(user, "orders.create") ? <button type="button" className="btn primary" onClick={() => setOpen(true)}>New order</button> : null}
        </div>
      </header>

      <div className="toolbar">
        <input
          type="search"
          className="search"
          placeholder={mine ? "Search by order number" : "Search by order number or customer"}
          aria-label="Search orders"
          value={q}
          onChange={(event) => setFilter("q", event.target.value)}
        />
        <div className="chips" role="group" aria-label="Stage">
          <Chip on={!stage} onClick={() => setFilter("stage", undefined)}>All stages</Chip>
          {STAGES.map((key) => (
            <Chip key={key} on={stage === key} onClick={() => setFilter("stage", stage === key ? undefined : key)}>{company.stages[key].label}</Chip>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Payment and lateness">
          {showMoney
            ? PAY_FILTERS.map((key) => (
                <Chip key={key} on={pay === key} onClick={() => setFilter("pay", pay === key ? undefined : key)}>{payLabel(key)}</Chip>
              ))
            : null}
          <Chip on={late} tone="bad" onClick={() => setFilter("late", late ? undefined : "1")}>Late{data ? ` (${lateCount})` : ""}</Chip>
          {orders.some((order) => order.cancelledAt) ? <Chip on={cancelled} onClick={() => setFilter("cancelled", cancelled ? undefined : "1")}>Cancelled</Chip> : null}
          {filtered ? <button type="button" className="link" onClick={() => setParams({}, { replace: true })}>Clear filters</button> : null}
        </div>
      </div>

      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved list.</p> : null}

      {!data ? (
        <div className="card state" role={loadError ? "alert" : "status"}>
          <strong>{loadError || "Loading orders…"}</strong>
          {loadError ? <button type="button" className="btn primary" onClick={() => void reload()}>Try again</button> : null}
        </div>
      ) : !visible.length ? (
        <div className="card state">
          <strong>{orders.length ? "No orders match these filters." : "No orders yet."}</strong>
          {orders.length ? <button type="button" className="btn" onClick={() => setParams({}, { replace: true })}>Clear filters</button> : null}
        </div>
      ) : (
        <>
          <div className="table-wrap card orders-table">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  {mine ? null : <th>Customer</th>}
                  <th>Delivery date</th>
                  <th>Stage</th>
                  {showMoney ? <><th className="num">Total</th><th>Paid status</th></> : null}
                </tr>
              </thead>
              <tbody>
                {visible.map((order) => (
                  <tr key={order.id}>
                    <td><Link to={orderPath(order.id)}><strong>{order.id}</strong></Link></td>
                    {mine ? null : <td>{order.customer ? <CustomerName id={order.customer.id} name={order.customer.company} /> : null}</td>}
                    <td><DeliveryDate order={order} today={today} /></td>
                    <td><StagePill order={order} /></td>
                    {showMoney ? (
                      <>
                        <td className="num">{order.money ? cash(order.money.total) : null}</td>
                        <td>{order.payStatus ? <Pill tone={payTone(order.payStatus)}>{payLabel(order.payStatus)}</Pill> : null}</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="order-cards">
            {visible.map((order) => (
              <li key={order.id}>
                <Link className="card" to={orderPath(order.id)}>
                  <div className="split">
                    <strong>{order.id}</strong>
                    <StagePill order={order} />
                  </div>
                  {mine ? null : <span>{order.customer?.company}</span>}
                  <span className="muted">Deliver <DeliveryDate order={order} today={today} /></span>
                  {order.money && order.payStatus ? (
                    <div className="split">
                      <strong>{cash(order.money.total)}</strong>
                      <Pill tone={payTone(order.payStatus)}>{payLabel(order.payStatus)}</Pill>
                    </div>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {open ? <OrderDrawer onClose={() => setOpen(false)} onSaved={reload} /> : null}
    </div>
  )
}

function DeliveryDate({ order, today }: { order: OrderSummary; today: string }) {
  const late = isOverdue(order, today)
  return <span className={late ? "late" : ""}>{formatDate(order.deliveryDate)}{late ? " · late" : ""}</span>
}

function OrderDrawer({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { user, request } = useUser()
  const { data: options, loadError } = useResource<OrderOptions>("/orders/options")
  const customers = options?.customers ?? []
  const people = options?.salespeople ?? []
  const [pickedCustomer, setCustomerId] = useState("")
  const [pickedPerson, setSalespersonId] = useState("")
  const { company, cash, today } = useCompany()
  const [deliveryDate, setDeliveryDate] = useState(shiftDate(14, today))
  const [discount, setDiscount] = useState(0)
  const [instructions, setInstructions] = useState("")
  const [team, setTeam] = useState(company.teams[0] ?? "")
  const [lines, setLines] = useState<DraftLine[]>([])
  const [extras, setExtras] = useState<ChargeDraft[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  // Until someone picks, use what the dropdown is showing.
  const customerId = pickedCustomer || customers[0]?.id || ""
  const salespersonId = pickedPerson || (people.some((person) => person.id === user.id) ? user.id : people[0]?.id) || ""
  const total = lines.reduce((sum, line) => sum + Number(line.qty) * Number(line.unitPrice), 0) + chargeTotal(chargesOf(extras)) - discount

  function addLine(index: number) {
    const source = options?.catalog[index]
    if (!source) return
    setLines((current) => [...current, { ...source, picked: source, key: `${source.name}-${current.length}-${Date.now()}` }])
  }

  async function save() {
    setBusy(true)
    try {
      await request("POST", "/orders", {
        customerId,
        // The server assigns a sales executive's own orders to them.
        salespersonId: isOwnOnly(user, "orders.create") ? undefined : salespersonId,
        deliveryDate,
        discount,
        instructions,
        productionTeam: team,
        charges: chargesOf(extras),
        items: lines.map((line) => ({
          productId: linkedTo(line)?.productId,
          name: line.name, category: line.category, technique: line.technique, qty: line.qty, unitPrice: line.unitPrice, unitCost: line.unitCost,
        })),
      })
      onSaved()
      onClose()
    } catch (failure) {
      setError(explain(failure))
      setBusy(false)
    }
  }

  return (
    <Drawer title="New order" onClose={onClose}>
      {!options ? <p className={loadError ? "form-error" : "empty"} role={loadError ? "alert" : "status"}>{loadError || "Loading customers and products…"}</p> : null}
      {options && !customers.length ? <p className="empty">There is no customer to open an order for yet.</p> : null}
      <div className="fields">
        <Field label="Customer">
          <select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
            {customers.map((row) => <option key={row.id} value={row.id}>{row.company}</option>)}
          </select>
        </Field>
        {isOwnOnly(user, "orders.create") ? null : (
          <Field label="Salesperson">
            <select value={salespersonId} onChange={(event) => setSalespersonId(event.target.value)}>
              {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </Field>
        )}
        <div className="fields two">
          <Field label="Delivery date"><input type="date" value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></Field>
          <Field label={`Discount (${company.currency})`}><input type="number" min={0} value={discount} onChange={(event) => setDiscount(Number(event.target.value))} /></Field>
        </div>
        <Field label="Production team">
          <select value={team} onChange={(event) => setTeam(event.target.value)}>
            {company.teams.map((name) => <option key={name}>{name}</option>)}
          </select>
        </Field>
        <Field label="Special instructions"><textarea rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)} /></Field>
        <Field label="Add a product">
          <select defaultValue="" onChange={(event) => { if (event.target.value) addLine(Number(event.target.value)); event.target.value = "" }}>
            <option value="">Choose from the gift list</option>
            {options?.catalog.map((item, index) => <option key={item.name} value={index}>{item.name} · {cash(item.unitPrice)}</option>)}
          </select>
        </Field>
        <div className="line-editor">
          {lines.map((line) => (
            <div key={line.key} className="fields three">
              <Field label="Product"><input value={line.name} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, name: event.target.value } : row))} /></Field>
              <Field label="Qty"><input type="number" min={1} value={line.qty} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, qty: Number(event.target.value) } : row))} /></Field>
              <Field label="Price"><input type="number" min={0} value={line.unitPrice} onChange={(event) => setLines((current) => current.map((row) => row.key === line.key ? { ...row, unitPrice: Number(event.target.value) } : row))} /></Field>
              <button type="button" className="btn small danger" onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}>Remove</button>
              {noReservation(line) ? <p className="muted line-note">{noReservation(line)}</p> : null}
            </div>
          ))}
        </div>
        <ChargeLines value={extras} onChange={setExtras} />
        <p>Order value before VAT: <strong>{cash(total)}</strong></p>
        {error || loadError ? <p className="form-error" role="alert">{error || loadError}</p> : null}
        <button type="button" className="btn primary" disabled={busy || !options} onClick={() => void save()}>{busy ? "Saving…" : "Confirm order"}</button>
      </div>
    </Drawer>
  )
}
