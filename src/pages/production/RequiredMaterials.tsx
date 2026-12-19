// What the open orders need of each material, against what is on the shelf. Read only, and it never
// shows a price. The server works out every number; this page only lists them, and lets a request be made.
import { Fragment, useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { formatDate, STAGES } from "../../domain.ts"
import { orderPath } from "../../shared/navigation.ts"
import { can } from "../../shared/permissions.ts"
import type { MaterialRequest, MaterialRequestsView, RequiredMaterial, RequiredMaterialsView, UnplannedLine } from "../../shared/api.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useResource, useSave } from "../../useResource.ts"
import { Chip, Drawer, Field, PagePending, Pill } from "../../components/ui.tsx"

/** Open orders only, so a delivered order is not offered. */
const OPEN_STAGES = STAGES.filter((stage) => stage !== "delivered")
const KEYS = ["q", "stage", "from", "to", "short"] as const

export function RequiredMaterials() {
  const { user } = useUser()
  const { company } = useCompany()
  const [params, setParams] = useSearchParams()
  const q = params.get("q") ?? ""
  const stage = OPEN_STAGES.find((key) => key === params.get("stage"))
  const from = params.get("from") ?? ""
  const to = params.get("to") ?? ""
  const shortOnly = params.get("short") === "1"
  const filtered = Boolean(q || stage || from || to || shortOnly)

  const query = new URLSearchParams()
  if (q) query.set("q", q)
  if (stage) query.set("stage", stage)
  if (from) query.set("from", from)
  if (to) query.set("to", to)
  if (shortOnly) query.set("short", "1")
  const { data, loadError, reload } = useResource<RequiredMaterialsView>(`/required-materials${query.size ? `?${query}` : ""}`)
  // Keep the last answer on screen while a changed filter loads, so the page does not blink.
  const last = useRef<RequiredMaterialsView | undefined>(undefined)
  if (data) last.current = data
  const view = data ?? last.current

  // What the store has already been asked for, so a material is not asked for twice.
  const asked = useResource<MaterialRequestsView>("/material-requests")
  const openAsk = (stockId: string) => asked.data?.requests.find((entry) => entry.stockId === stockId && (entry.status === "requested" || entry.status === "ordered"))
  // A row asks for its own material; the page's button asks for any material.
  const [asking, setAsking] = useState<RequiredMaterial | "any" | null>(null)

  function setFilter(key: (typeof KEYS)[number], value: string | undefined) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  // Typing waits a moment before asking the server.
  const [text, setText] = useState(q)
  useEffect(() => setText(q), [q])
  useEffect(() => {
    if (text === q) return
    const timer = window.setTimeout(() => setFilter("q", text.trim() || undefined), 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const [open, setOpen] = useState<string[]>([])
  const toggle = (id: string) => setOpen((now) => (now.includes(id) ? now.filter((entry) => entry !== id) : [...now, id]))
  const orderLink = (id: string) => {
    const path = orderPath(user, id)
    return path ? <Link to={path}>{id}</Link> : <span>{id}</span>
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Required materials</h1>
          <p className="sub">{view ? `${view.orders} open ${view.orders === 1 ? "order" : "orders"} · ${view.materials.length} ${view.materials.length === 1 ? "material" : "materials"}` : " "}</p>
        </div>
        {can(user, "materials.request") && asked.data ? <button type="button" className="btn primary" onClick={() => setAsking("any")}>Request materials</button> : null}
      </header>

      <div className="toolbar">
        <input type="search" className="search" placeholder="Search by order number" aria-label="Search orders" value={text} onChange={(event) => setText(event.target.value)} />
        <div className="chips" role="group" aria-label="Stage">
          <Chip on={!stage} onClick={() => setFilter("stage", undefined)}>All stages</Chip>
          {OPEN_STAGES.map((key) => (
            <Chip key={key} on={stage === key} onClick={() => setFilter("stage", stage === key ? undefined : key)}>{company.stages[key].label}</Chip>
          ))}
        </div>
        <div className="filter-fields">
          <Field label="Delivery from"><input type="date" value={from} max={to || undefined} onChange={(event) => setFilter("from", event.target.value)} /></Field>
          <Field label="Delivery to"><input type="date" value={to} min={from || undefined} onChange={(event) => setFilter("to", event.target.value)} /></Field>
        </div>
        <div className="chips" role="group" aria-label="Shortage">
          <Chip on={shortOnly} tone="bad" onClick={() => setFilter("short", shortOnly ? undefined : "1")}>Short only</Chip>
          {filtered ? <button type="button" className="link" onClick={() => setParams({}, { replace: true })}>Clear filters</button> : null}
        </div>
      </div>

      {view && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved list.</p> : null}

      {!view ? <PagePending error={loadError} retry={reload} /> : (
        <>
          {view.unplanned.length ? <Unplanned lines={view.unplanned} orderLink={orderLink} stageLabel={(key) => company.stages[key].label} /> : null}
          {!view.materials.length ? (
            <div className="card state">
              <strong>{filtered ? "No material matches these filters." : "No open order needs a material."}</strong>
              {filtered ? <button type="button" className="btn" onClick={() => setParams({}, { replace: true })}>Clear filters</button> : null}
            </div>
          ) : (
            <div className="table-wrap card">
              <table className="table cards-on-phone">
                <thead>
                  <tr>{["Material", "Required", "On hand", "Reserved", "Available", "Short by (all open orders)", ""].map((head) => <th key={head}>{head || <span className="sr-only">Orders</span>}</th>)}</tr>
                </thead>
                <tbody>
                  {view.materials.map((row) => (
                    <Row key={row.id} row={row} open={open.includes(row.id)} toggle={() => toggle(row.id)} orderLink={orderLink} stageLabel={(key) => company.stages[key].label}
                      asked={openAsk(row.id)} onAsk={can(user, "materials.request") && asked.data ? () => setAsking(row) : undefined} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted">Required counts only the orders shown. Reserved, available and short by count every open order, so they do not change with the filters.</p>
        </>
      )}
      {asking && asked.data ? <RequestDrawer row={asking === "any" ? null : asking} view={asked.data} onClose={() => setAsking(null)} saved={(next) => asked.replace(next)} /> : null}
    </div>
  )
}

const Cell = ({ label, children }: { label: string; children: React.ReactNode }) => <td data-label={label}><div>{children}</div></td>

function Row({ row, open, toggle, orderLink, stageLabel, asked, onAsk }: {
  row: RequiredMaterial
  open: boolean
  toggle: () => void
  orderLink: (id: string) => React.ReactNode
  stageLabel: (stage: RequiredMaterial["needs"][number]["stage"]) => string
  asked?: MaterialRequest
  onAsk?: () => void
}) {
  return (
    <Fragment>
      <tr>
        <Cell label=""><strong>{row.name}</strong><div className="muted">{row.sku}</div></Cell>
        <Cell label="Required">{row.required} {row.unit}</Cell>
        <Cell label="On hand">{row.onHand} {row.unit}{row.onHandEstimated ? <div><Pill tone="warn">Estimate</Pill></div> : null}</Cell>
        <Cell label="Reserved">{row.reserved}</Cell>
        <Cell label="Available">{row.available < 0 ? <Pill tone="bad">{row.available}</Pill> : row.available}</Cell>
        <Cell label="Short by (all open orders)">
          {row.short > 0 ? <Pill tone="bad">{row.short} {row.unit}{row.onHandEstimated ? " (estimated stock)" : ""}</Pill> : "—"}
        </Cell>
        <td data-label="">
          <button type="button" className="btn small" aria-expanded={open} onClick={toggle}>
            {open ? "Hide orders" : `Orders (${new Set(row.needs.map((line) => line.orderId)).size})`}
          </button>
          {asked ? <div><Pill tone={asked.status === "ordered" ? "info" : "warn"}>{asked.status === "ordered" ? "Ordered" : "Requested"} · {asked.id}</Pill></div> : onAsk ? <div><button type="button" className="btn small" onClick={onAsk}>Request</button></div> : null}
        </td>
      </tr>
      {open ? (
        <tr>
          <td data-label="" colSpan={7}>
            <ul className="mini-lines">
              {row.needs.map((line) => (
                <li key={line.itemId}>
                  {orderLink(line.orderId)} · {line.line} · {line.ordered} ordered, needs {line.need} {row.unit} · {stageLabel(line.stage)} · due {formatDate(line.deliveryDate)}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      ) : null}
    </Fragment>
  )
}

/**
 * Asks the store to buy a material. From a row, the amount starts at what is short and the date at the earliest delivery
 * that needs it. Without a row, the person chooses any material that has not already been asked for.
 */
function RequestDrawer({ row, view, onClose, saved }: { row: RequiredMaterial | null; view: MaterialRequestsView; onClose: () => void; saved: (next: MaterialRequestsView) => void }) {
  const { busy, error, save } = useSave()
  const [stockId, setStockId] = useState(row?.id ?? "")
  const open = new Set(view.requests.filter((entry) => entry.status === "requested" || entry.status === "ordered").map((entry) => entry.stockId))
  const choices = view.materials.filter((material) => !open.has(material.id))
  const unit = row?.unit ?? view.materials.find((material) => material.id === stockId)?.unit ?? ""
  const [qty, setQty] = useState(row && row.short > 0 ? String(row.short) : "")
  const [neededBy, setNeededBy] = useState(row?.needs.map((line) => line.deliveryDate).toSorted()[0] ?? "")
  const [note, setNote] = useState("")
  return (
    <Drawer title="Ask the store for material" onClose={onClose}>
      <form
        className="fields"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save<MaterialRequestsView>("POST", "/material-requests", { stockId, qty: Number(qty), neededBy, note }).then((next) => {
            if (!next) return
            saved(next)
            onClose()
          })
        }}
      >
        {row ? (
          <p><strong>{row.name}</strong>. {row.onHand} {row.unit} on hand{row.onHandEstimated ? " (an estimate)" : ""}, {row.short > 0 ? `${row.short} ${row.unit} short for the open orders` : "not short for the open orders"}.</p>
        ) : (
          <Field label="Material">
            <select value={stockId} onChange={(event) => setStockId(event.target.value)} autoFocus>
              <option value="">Choose a material</option>
              {choices.map((material) => <option key={material.id} value={material.id}>{material.name} · {material.sku}</option>)}
            </select>
          </Field>
        )}
        <Field label={unit ? `Quantity to buy (${unit})` : "Quantity to buy"}><input type="number" min={1} step={1} value={qty} onChange={(event) => setQty(event.target.value)} autoFocus={Boolean(row)} /></Field>
        <Field label="Needed by"><input type="date" value={neededBy} onChange={(event) => setNeededBy(event.target.value)} /></Field>
        <Field label="Note for the store (optional)"><textarea rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
      </form>
    </Drawer>
  )
}

const WHY: Record<UnplannedLine["reason"], string> = {
  typed: "typed over the product, so it has no bill of materials",
  no_bill: "the product has no bill of materials",
}

function Unplanned({ lines, orderLink, stageLabel }: { lines: UnplannedLine[]; orderLink: (id: string) => React.ReactNode; stageLabel: (stage: UnplannedLine["stage"]) => string }) {
  return (
    <section className="card stack" aria-labelledby="unplanned-title">
      <h2 id="unplanned-title">Lines with no materials counted</h2>
      <p className="muted">These order lines reserve nothing, so they are not in the numbers below. Check what they need by hand.</p>
      <ul className="mini-lines">
        {lines.map((line) => (
          <li key={line.itemId}>
            {orderLink(line.orderId)} · <strong>{line.line}</strong> · {line.ordered} ordered · {stageLabel(line.stage)} · due {formatDate(line.deliveryDate)} <Pill tone="warn">{WHY[line.reason]}</Pill>
          </li>
        ))}
      </ul>
    </section>
  )
}
