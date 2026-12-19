// Materials, bills of materials and products, purchases, and suppliers. A part or a button shows
// only to someone whose permissions allow it.
import { useState, type ReactNode } from "react"
import { useSearchParams } from "react-router-dom"
import { formatDate } from "../../domain.ts"
import { can } from "../../shared/permissions.ts"
import type { MaterialRequest, MaterialRequestsView, ProductView, PurchaseView, StockRow, StockView } from "../../shared/api.ts"
import type { Material, PurchaseStatus, StockMove, Supplier } from "../../types.ts"
import { useCompany, useUser } from "../../store.tsx"
import { useResource, useSave } from "../../useResource.ts"
import { Chip, Drawer, Field, PagePending, Pill } from "../../components/ui.tsx"
import { ExportButton, ImportDrawer } from "../../components/excel.tsx"

const TABS = [
  { id: "materials", label: "Materials", allowed: ["stock.view"] },
  { id: "bom", label: "Bills of materials", allowed: ["stock.view", "settings.manage"] },
  { id: "purchases", label: "Purchases", allowed: ["stock.view"] },
  { id: "requests", label: "Requests", allowed: ["purchases.manage"] },
  { id: "suppliers", label: "Suppliers", allowed: ["stock.view"] },
] as const

interface TabProps {
  data: StockView
  /** Shows the page as the server returned it after a change. */
  saved: (next: StockView) => void
}

export function Stock() {
  const { user } = useUser()
  const [params, setParams] = useSearchParams()
  const { data, loadError, replace, reload } = useResource<StockView>("/stock")
  const [importing, setImporting] = useState(false)
  const tabs = TABS.filter((tab) => tab.allowed.some((key) => can(user, key)))
  const current = tabs.find((tab) => tab.id === params.get("tab")) ?? tabs[0]
  // The route guard only lets someone in who has at least one tab.
  if (!current) return null
  const Section = { materials: Materials, bom: Bills, purchases: Purchases, requests: Requests, suppliers: Suppliers }[current.id]

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Stock</h1>
          <p className="sub">What is on the shelf, what open orders are holding, and what is on its way.</p>
        </div>
        {can(user, "stock.view") ? (
          <div className="row-actions">
            {can(user, "stock.export") ? <ExportButton path="/stock/export.xlsx" /> : null}
            {can(user, "stock.edit") && can(user, "stock.import") ? <button type="button" className="btn" onClick={() => setImporting(true)}>Import stock items</button> : null}
          </div>
        ) : null}
      </header>
      {importing ? <ImportDrawer list="stock" title="Import stock items" onClose={() => setImporting(false)} onDone={() => void reload()} /> : null}
      <div className="chips" role="group" aria-label="Section">
        {tabs.map((tab) => <Chip key={tab.id} on={tab.id === current.id} onClick={() => setParams({ tab: tab.id }, { replace: true })}>{tab.label}{tab.id === "requests" ? <Waiting /> : null}</Chip>)}
      </div>
      {data && loadError ? <p className="banner" role="alert">{loadError} Showing the last saved view.</p> : null}
      {!data ? <PagePending error={loadError} retry={reload} /> : <Section data={data} saved={replace} />}
    </div>
  )
}

/** A drawer with one form. It closes once the server has accepted the change. */
function SaveDrawer<T = StockView>({ title, label, method = "POST", path, body, saved, onClose, children }: {
  title: string
  label: string
  method?: "POST" | "PATCH" | "PUT"
  path: string
  body: () => unknown
  saved: (next: T) => void
  onClose: () => void
  children: ReactNode
}) {
  const { busy, error, save } = useSave()
  return (
    <Drawer title={title} onClose={onClose}>
      <form
        className="fields"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save<T>(method, path, body()).then((next) => {
            if (!next) return
            saved(next)
            onClose()
          })
        }}
      >
        {children}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : label}</button>
      </form>
    </Drawer>
  )
}

/** An empty box means "leave it out". */
const amount = (value: string) => (value.trim() === "" ? undefined : Number(value))
const address = (value: string) => encodeURIComponent(value)

function Table({ heads, children, cards }: { heads: (string | false)[]; children: ReactNode; cards?: boolean }) {
  return (
    <div className="table-wrap card">
      <table className={cards ? "table cards-on-phone" : "table"}>
        <thead>
          <tr>{heads.filter((head) => head !== false).map((head) => <th key={head}>{head || <span className="sr-only">Actions</span>}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/** One cell. On a phone the table becomes one card per row, and the label heads each value. */
const Cell = ({ label, children }: { label: string; children: ReactNode }) => <td data-label={label}><div>{children}</div></td>

const Nothing = ({ children }: { children: ReactNode }) => <div className="card state"><strong>{children}</strong></div>

// ---- materials ----

type MaterialPanel = { kind: "add" } | { kind: "edit" | "count" | "estimate" | "damage"; id: string } | null

const MOVE_LABEL: Record<StockMove["kind"], string> = { in: "Received", damage: "Damaged", used: "Used", returned: "Returned", count: "Count" }

function Materials({ data, saved }: TabProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const [panel, setPanel] = useState<MaterialPanel>(null)
  const materials = data.materials ?? []
  const edits = can(user, "stock.edit")
  const cost = can(user, "cost.view")
  const prices = can(user, "prices.view")
  const target = panel && panel.kind !== "add" ? materials.find((row) => row.id === panel.id) : undefined
  const close = () => setPanel(null)
  const props = { data, saved, onClose: close }

  return (
    <section className="stack">
      {edits ? <div><button type="button" className="btn primary" onClick={() => setPanel({ kind: "add" })}>Add material</button></div> : null}
      {!materials.length ? <Nothing>No materials have been recorded yet.</Nothing> : (
        <Table cards heads={["Material", "On hand", "Reserved", "Available", "Damaged", "Reorder at", "Supplier", cost && "Buying price", prices && "Selling price", cost && prices && "Margin", edits && ""]}>
          {materials.map((row) => {
            const free = row.onHand - row.reserved
            return (
              <tr key={row.id}>
                <Cell label=""><strong>{row.name}</strong><div className="muted">{row.sku}</div></Cell>
                <Cell label="On hand">{row.onHand} {row.unit}{row.onHandEstimated ? <div><Pill tone="warn">Estimate</Pill></div> : null}{row.onHand < 0 ? <div><Pill tone="bad">Count needed</Pill></div> : null}</Cell>
                <Cell label="Reserved">{row.reserved}</Cell>
                <Cell label="Available">{free < 0 ? <Pill tone="bad">{free}</Pill> : free}</Cell>
                <Cell label="Damaged">{row.damaged}</Cell>
                <Cell label="Reorder at">{row.onHand <= row.reorderLevel ? <Pill tone="warn">{row.reorderLevel}</Pill> : row.reorderLevel}</Cell>
                <Cell label="Supplier">{row.supplier || "—"}</Cell>
                {cost ? <Cell label="Buying price">{row.purchasePrice === undefined ? "—" : cash(row.purchasePrice)}</Cell> : null}
                {prices ? <Cell label="Selling price">{row.sellingPrice == null ? "—" : cash(row.sellingPrice)}</Cell> : null}
                {cost && prices ? <Cell label="Margin">{row.margin == null ? "—" : <><span>{cash(row.margin)}{row.marginPercent == null ? "" : ` · ${row.marginPercent}%`}</span>{row.margin < 0 ? <div><Pill tone="warn">Below cost</Pill></div> : null}</>}</Cell> : null}
                {edits ? (
                  <td data-label="">
                    <div className="row-actions nowrap">
                      <button type="button" className="btn small" onClick={() => setPanel({ kind: "edit", id: row.id })}>Edit</button>
                      <button type="button" className="btn small" onClick={() => setPanel({ kind: "count", id: row.id })}>Count</button>
                      <button type="button" className="btn small" onClick={() => setPanel({ kind: "estimate", id: row.id })}>Estimate</button>
                      <button type="button" className="btn small danger" onClick={() => setPanel({ kind: "damage", id: row.id })}>Damage</button>
                    </div>
                  </td>
                ) : null}
              </tr>
            )
          })}
        </Table>
      )}
      <article className="card stack">
        <h2>Movements</h2>
        {!data.moves?.length ? <p className="empty">Nothing has moved yet.</p> : (
          <ul className="timeline">
            {data.moves.map((move) => (
              <li key={move.id}>
                <strong>{MOVE_LABEL[move.kind]} · {move.kind === "count" && move.qty > 0 ? "+" : ""}{move.qty} {move.unit} {move.material}</strong>
                <span className="muted">{move.note} · {move.actor} · {formatDate(move.date)}</span>
              </li>
            ))}
          </ul>
        )}
      </article>
      {panel?.kind === "add" ? <MaterialForm {...props} /> : null}
      {target && panel?.kind === "edit" ? <MaterialForm {...props} material={target} /> : null}
      {target && panel?.kind === "count" ? <CountForm {...props} material={target} /> : null}
      {target && panel?.kind === "estimate" ? <EstimateForm {...props} material={target} /> : null}
      {target && panel?.kind === "damage" ? <DamageForm {...props} material={target} /> : null}
    </section>
  )
}

type PanelProps = TabProps & { onClose: () => void }

function MaterialForm({ data, saved, onClose, material }: PanelProps & { material?: StockRow }) {
  const { user, company } = useUser()
  const { cash } = useCompany()
  const [sku, setSku] = useState(material?.sku ?? "")
  const [name, setName] = useState(material?.name ?? "")
  const [unit, setUnit] = useState(material?.unit ?? "pcs")
  const [reorder, setReorder] = useState(String(material?.reorderLevel ?? 0))
  const [supplierId, setSupplierId] = useState(material?.supplierId ?? "")
  const [price, setPrice] = useState(String(material?.purchasePrice ?? ""))
  const [selling, setSelling] = useState(String(material?.sellingPrice ?? ""))
  const [opening, setOpening] = useState("0")
  const [estimate, setEstimate] = useState(false)
  const usedIn = material ? data.products.filter((product) => product.materials.some((row) => row.stockId === material.id)) : []
  return (
    <SaveDrawer
      title={material ? "Edit material" : "Add material"}
      label={material ? "Save material" : "Add material"}
      method={material ? "PATCH" : "POST"}
      path={material ? `/stock/materials/${address(material.id)}` : "/stock/materials"}
      body={() => ({
        sku, name, unit, supplierId,
        reorderLevel: Number(reorder),
        purchasePrice: can(user, "cost.view") ? amount(price) : undefined,
        // Empty clears it.
        sellingPrice: can(user, "prices.view") ? (selling.trim() === "" ? null : Number(selling)) : undefined,
        openingCount: material ? undefined : Number(opening),
        openingEstimate: material ? undefined : estimate,
      })}
      saved={saved}
      onClose={onClose}
    >
      <Field label="Name"><input value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <div className="fields two">
        <Field label="Code"><input value={sku} onChange={(event) => setSku(event.target.value)} /></Field>
        <Field label="Unit (quantities are whole numbers)"><input value={unit} onChange={(event) => setUnit(event.target.value)} placeholder="pcs, ml, sheets" /></Field>
      </div>
      <div className="fields two">
        <Field label="Reorder at"><input type="number" min={0} step={1} value={reorder} onChange={(event) => setReorder(event.target.value)} /></Field>
        {material ? null : <Field label="On the shelf now"><input type="number" min={0} step={1} value={opening} onChange={(event) => setOpening(event.target.value)} /></Field>}
      </div>
      {material ? null : (
        <label className="checks">
          <span><input type="checkbox" checked={estimate} onChange={(event) => setEstimate(event.target.checked)} /> This quantity is an estimate. A stock count will confirm it.</span>
        </label>
      )}
      <Field label="Supplier">
        <select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
          <option value="">No supplier</option>
          {data.suppliers?.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </Field>
      {can(user, "cost.view") ? <Field label={`Buying price (${company.currency})`}><input type="number" min={0} step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} /></Field> : null}
      {can(user, "prices.view") ? (
        <>
          <Field label={`Selling price (${company.currency})`}><input type="number" min={0} step="0.01" value={selling} onChange={(event) => setSelling(event.target.value)} /></Field>
          <p className="muted">A reference price for this material. Orders and quotations use the order price of the product.</p>
          {usedIn.length ? <p className="muted">Used in: {usedIn.map((product) => (product.unitPrice === undefined ? product.name : `${product.name} (order price ${cash(product.unitPrice)})`)).join(", ")}.</p> : null}
        </>
      ) : null}
    </SaveDrawer>
  )
}

function CountForm({ saved, onClose, material }: PanelProps & { material: StockRow }) {
  // The record as it was when the count began. The server refuses if it has moved since.
  const [from] = useState(material.onHand)
  const [counted, setCounted] = useState("")
  const [note, setNote] = useState("")
  return (
    <SaveDrawer title="Stock count" label="Save count" path={`/stock/materials/${address(material.id)}/count`} body={() => ({ counted: amount(counted), from, note })} saved={saved} onClose={onClose}>
      <p><strong>{material.name}</strong>. The record says {from} {material.unit}{material.onHandEstimated ? ", which is an estimate" : ""}.</p>
      {material.onHandEstimated ? <p className="muted">Saving a count confirms the quantity and takes the Estimate mark off.</p> : null}
      <Field label="Counted on the shelf"><input type="number" min={0} step={1} value={counted} onChange={(event) => setCounted(event.target.value)} autoFocus /></Field>
      <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} /></Field>
    </SaveDrawer>
  )
}

function EstimateForm({ saved, onClose, material }: PanelProps & { material: StockRow }) {
  // The record as it was when the estimate began. The server refuses if it has moved since.
  const [from] = useState(material.onHand)
  const [qty, setQty] = useState(String(material.onHand))
  const [note, setNote] = useState("")
  return (
    <SaveDrawer title="Estimated quantity" label="Save estimate" path={`/stock/materials/${address(material.id)}/estimate`} body={() => ({ qty: amount(qty), from, note })} saved={saved} onClose={onClose}>
      <p><strong>{material.name}</strong>. The record says {from} {material.unit}.</p>
      <p className="muted">Use this when the exact quantity is not known. The item is marked Estimate until a stock count confirms it.</p>
      <Field label="Estimated quantity"><input type="number" min={0} step={1} value={qty} onChange={(event) => setQty(event.target.value)} autoFocus /></Field>
      <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} /></Field>
    </SaveDrawer>
  )
}

function DamageForm({ saved, onClose, material }: PanelProps & { material: StockRow }) {
  const [qty, setQty] = useState("")
  const [note, setNote] = useState("")
  return (
    <SaveDrawer title="Record damage" label="Save damage" path={`/stock/materials/${address(material.id)}/damage`} body={() => ({ qty: Number(qty), note })} saved={saved} onClose={onClose}>
      <p><strong>{material.name}</strong>. {material.onHand} {material.unit} on hand.</p>
      <Field label="Damaged quantity"><input type="number" min={1} step={1} value={qty} onChange={(event) => setQty(event.target.value)} autoFocus /></Field>
      <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Cracked in firing, print bleed…" /></Field>
    </SaveDrawer>
  )
}

// ---- bills of materials and products ----

type BillPanel = { kind: "bill" | "product"; id: string } | { kind: "new-product" } | null

function Bills({ data, saved }: TabProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const [panel, setPanel] = useState<BillPanel>(null)
  const sees = can(user, "stock.view")
  const edits = can(user, "stock.edit")
  const manages = can(user, "settings.manage")
  const prices = can(user, "prices.view")
  const cost = can(user, "cost.view")
  const target = panel && panel.kind !== "new-product" ? data.products.find((row) => row.id === panel.id) : undefined
  const close = () => setPanel(null)
  const props = { data, saved, onClose: close }

  return (
    <>
      {sees ? (
        <section className="stack">
          <h2>What one unit takes</h2>
          <p className="sub">Opening an order holds these materials. A change applies to new orders, and to open orders holding nothing for the product.</p>
          {!data.products.length ? <Nothing>Add a product below first.</Nothing> : (
            <Table heads={["Product", "Materials for one unit", edits && ""]}>
              {data.products.map((product) => (
                <tr key={product.id}>
                  <td><strong>{product.name}</strong></td>
                  <td>
                    {product.materials.length
                      ? <ul className="mini-lines">{product.materials.map((row) => <li key={row.stockId}>{row.qty} {row.unit} {row.material}</li>)}</ul>
                      : <span className="muted">Nothing. Orders for it reserve no material.</span>}
                  </td>
                  {edits ? <td><button type="button" className="btn small" aria-label={`Edit materials for ${product.name}`} onClick={() => setPanel({ kind: "bill", id: product.id })}>Edit materials</button></td> : null}
                </tr>
              ))}
            </Table>
          )}
        </section>
      ) : null}

      <section className="stack">
        <h2>Products</h2>
        {manages
          ? <div><button type="button" className="btn primary" onClick={() => setPanel({ kind: "new-product" })}>Add product</button></div>
          : <p className="muted">Only someone who manages company settings can change products.</p>}
        {!data.products.length ? <Nothing>No products yet.</Nothing> : (
          <Table heads={["Product", "Category", "Technique", "Usual quantity", prices && "Order price", cost && "Cost", manages && ""]}>
            {data.products.map((product) => (
              <tr key={product.id}>
                <td><strong>{product.name}</strong></td>
                <td>{product.category}</td>
                <td>{product.technique}</td>
                <td>{product.qty}</td>
                {prices ? <td>{product.unitPrice === undefined ? "—" : cash(product.unitPrice)}</td> : null}
                {cost ? <td>{product.unitCost === undefined ? "—" : cash(product.unitCost)}</td> : null}
                {manages ? <td><button type="button" className="btn small" aria-label={`Edit ${product.name}`} onClick={() => setPanel({ kind: "product", id: product.id })}>Edit</button></td> : null}
              </tr>
            ))}
          </Table>
        )}
      </section>

      {panel?.kind === "new-product" ? <ProductForm {...props} /> : null}
      {target && panel?.kind === "product" ? <ProductForm {...props} product={target} /> : null}
      {target && panel?.kind === "bill" ? <BillForm {...props} product={target} /> : null}
    </>
  )
}

function ProductForm({ saved, onClose, product }: PanelProps & { product?: ProductView }) {
  const { user, company } = useUser()
  const [name, setName] = useState(product?.name ?? "")
  const [category, setCategory] = useState(product?.category ?? "")
  const [technique, setTechnique] = useState(product?.technique ?? "")
  const [qty, setQty] = useState(String(product?.qty ?? 1))
  const [price, setPrice] = useState(String(product?.unitPrice ?? ""))
  const [cost, setCost] = useState(String(product?.unitCost ?? ""))
  return (
    <SaveDrawer
      title={product ? "Edit product" : "Add product"}
      label={product ? "Save product" : "Add product"}
      method={product ? "PATCH" : "POST"}
      path={product ? `/stock/products/${address(product.id)}` : "/stock/products"}
      body={() => ({
        name, category, technique, qty: Number(qty),
        unitPrice: can(user, "prices.view") ? amount(price) : undefined,
        unitCost: can(user, "cost.view") ? amount(cost) : undefined,
      })}
      saved={saved}
      onClose={onClose}
    >
      <Field label="Name"><input value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <div className="fields two">
        <Field label="Category"><input value={category} onChange={(event) => setCategory(event.target.value)} /></Field>
        <Field label="Technique"><input value={technique} onChange={(event) => setTechnique(event.target.value)} /></Field>
      </div>
      <Field label="Usual quantity on a new order line"><input type="number" min={1} step={1} value={qty} onChange={(event) => setQty(event.target.value)} /></Field>
      <div className="fields two">
        {can(user, "prices.view") ? <Field label={`Order price (${company.currency})`}><input type="number" min={0} step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} /></Field> : null}
        {can(user, "cost.view") ? <Field label={`Unit cost (${company.currency})`}><input type="number" min={0} step="0.01" value={cost} onChange={(event) => setCost(event.target.value)} /></Field> : null}
      </div>
      {product ? <p className="muted">Orders already opened keep the name and prices they were opened with.</p> : null}
    </SaveDrawer>
  )
}

/** A row being typed. key keeps each row's boxes apart while rows come and go. */
type Typed = { key: number; stockId: string; qty: string }

function BillForm({ data, saved, onClose, product }: PanelProps & { product: ProductView }) {
  const materials = data.materials ?? []
  const start = (rows: Material[]) => rows.map((row, key) => ({ key, stockId: row.stockId, qty: String(row.qty) }))
  const [rows, setRows] = useState<Typed[]>(() => start(product.materials))
  const change = (key: number, next: Partial<Typed>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...next } : row)))
  const unused = materials.find((item) => !rows.some((row) => row.stockId === item.id))
  return (
    <SaveDrawer
      title={`Materials for ${product.name}`}
      label="Save materials"
      method="PUT"
      path={`/stock/products/${address(product.id)}/materials`}
      body={() => ({ materials: rows.map((row) => ({ stockId: row.stockId, qty: Number(row.qty) })) })}
      saved={saved}
      onClose={onClose}
    >
      <p className="muted">How much one unit takes, in whole numbers.</p>
      {rows.map((row) => (
        <div key={row.key} className="fields three">
          <Field label="Material">
            <select value={row.stockId} onChange={(event) => change(row.key, { stockId: event.target.value })}>
              {materials.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}
            </select>
          </Field>
          <Field label="Quantity"><input type="number" min={1} step={1} value={row.qty} onChange={(event) => change(row.key, { qty: event.target.value })} /></Field>
          <button type="button" className="btn small danger" onClick={() => setRows((current) => current.filter((entry) => entry.key !== row.key))}>Remove</button>
        </div>
      ))}
      {!rows.length ? <p className="empty">This product takes no material.</p> : null}
      {unused ? (
        <div><button type="button" className="btn small" onClick={() => setRows((current) => [...current, { key: Math.max(-1, ...current.map((row) => row.key)) + 1, stockId: unused.id, qty: "1" }])}>Add a material</button></div>
      ) : !materials.length ? <p className="muted">Add materials on the Materials tab first.</p> : null}
    </SaveDrawer>
  )
}

// ---- purchases ----

const PURCHASE: Record<PurchaseStatus, { label: string; tone: string }> = {
  sent: { label: "Sent", tone: "warn" },
  partly_received: { label: "Partly received", tone: "info" },
  received: { label: "Received", tone: "good" },
  cancelled: { label: "Cancelled", tone: "neutral" },
}

type PurchasePanel = { kind: "new" } | { kind: "receive" | "cancel"; id: string } | null

const waiting = (purchase: PurchaseView) => purchase.status === "sent" || purchase.status === "partly_received"

function Purchases({ data, saved }: TabProps) {
  const { user } = useUser()
  const { cash } = useCompany()
  const [panel, setPanel] = useState<PurchasePanel>(null)
  const manages = can(user, "purchases.manage")
  const raises = manages && can(user, "cost.view")
  const purchases = data.purchases ?? []
  const target = panel && panel.kind !== "new" ? purchases.find((row) => row.id === panel.id) : undefined
  const close = () => setPanel(null)
  const props = { data, saved, onClose: close }
  const ready = Boolean(data.suppliers?.length && data.materials?.length)

  return (
    <section className="stack">
      {raises && ready ? <div><button type="button" className="btn primary" onClick={() => setPanel({ kind: "new" })}>New purchase</button></div> : null}
      {raises && !ready ? <p className="muted">Add a supplier and a material before raising a purchase.</p> : null}
      {!purchases.length ? <Nothing>No purchases yet.</Nothing> : null}
      {purchases.map((purchase) => (
        <article key={purchase.id} className="card stack">
          <div className="card-head">
            <h2>{purchase.id} · {purchase.supplier}</h2>
            <Pill tone={PURCHASE[purchase.status].tone}>{PURCHASE[purchase.status].label}</Pill>
          </div>
          <p className="muted">Sent {formatDate(purchase.createdAt)} · expected {formatDate(purchase.expectedOn)}{purchase.total === undefined ? "" : ` · ${cash(purchase.total)}`}</p>
          <ul className="mini-lines">
            {purchase.lines.map((line) => (
              <li key={line.id}>
                {line.qty} {line.unit} {line.material}{line.unitCost === undefined ? "" : ` at ${cash(line.unitCost)}`} · received {line.received} of {line.qty}
              </li>
            ))}
          </ul>
          {purchase.note ? <p>{purchase.note}</p> : null}
          {manages && waiting(purchase) ? (
            <div className="row-actions">
              <button type="button" className="btn primary small" aria-label={`Receive goods on ${purchase.id}`} onClick={() => setPanel({ kind: "receive", id: purchase.id })}>Receive goods</button>
              <button type="button" className="btn small danger" aria-label={`Cancel ${purchase.id}`} onClick={() => setPanel({ kind: "cancel", id: purchase.id })}>Cancel purchase</button>
            </div>
          ) : null}
        </article>
      ))}
      {panel?.kind === "new" ? <PurchaseForm {...props} /> : null}
      {target && panel?.kind === "receive" ? <ReceiveForm {...props} purchase={target} /> : null}
      {target && panel?.kind === "cancel" ? (
        <SaveDrawer title="Cancel purchase" label={`Cancel ${target.id}`} path={`/stock/purchases/${address(target.id)}/cancel`} body={() => ({})} saved={saved} onClose={close}>
          <p className="check">Nothing more will be expected on {target.id}. What has already arrived stays in stock, with its expense.</p>
        </SaveDrawer>
      ) : null}
    </section>
  )
}

function ReceiveForm({ saved, onClose, purchase }: PanelProps & { purchase: PurchaseView }) {
  // What was outstanding when the form opened. The server refuses if more has arrived since.
  const [lines] = useState(() => purchase.lines.filter((line) => line.received < line.qty))
  const [arrived, setArrived] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((line) => [line.id, String(line.qty - line.received)])))
  return (
    <SaveDrawer
      title={`Receive on ${purchase.id}`}
      label="Add to stock"
      path={`/stock/purchases/${address(purchase.id)}/receive`}
      // A line left empty or at zero has not arrived.
      body={() => ({ lines: lines.filter((line) => Number(arrived[line.id]) !== 0).map((line) => ({ lineId: line.id, qty: Number(arrived[line.id]), from: line.received })) })}
      saved={saved}
      onClose={onClose}
    >
      <p className="muted">Enter what has arrived. Leave a line at zero if none of it has.</p>
      {lines.map((line) => (
        <Field key={line.id} label={`${line.material} · ${line.qty - line.received} ${line.unit} still to come`}>
          <input type="number" min={0} max={line.qty - line.received} step={1} value={arrived[line.id]} onChange={(event) => setArrived((current) => ({ ...current, [line.id]: event.target.value }))} />
        </Field>
      ))}
    </SaveDrawer>
  )
}

/** A purchase. Raised from a request, it starts with that request's material, quantity and date, and answers the request too. */
function PurchaseForm({ data, saved, onClose, request }: PanelProps & { request?: MaterialRequest }) {
  const { company, cash } = useCompany()
  const materials = data.materials ?? []
  const asked = request ? materials.find((item) => item.id === request.stockId) : undefined
  const usual = data.suppliers?.find((row) => row.id === asked?.supplierId)
  const [supplierId, setSupplierId] = useState(usual?.id ?? data.suppliers?.[0]?.id ?? "")
  const [expectedOn, setExpectedOn] = useState(request?.neededBy ?? "")
  const [note, setNote] = useState(request ? `For ${request.id}` : "")
  const blank = (key: number) => ({ key, stockId: materials[0]?.id ?? "", qty: "", unitCost: String(materials[0]?.purchasePrice ?? "") })
  const [lines, setLines] = useState(() => (request && asked ? [{ key: 0, stockId: asked.id, qty: String(request.qty), unitCost: String(asked.purchasePrice ?? "") }] : [blank(0)]))
  const change = (key: number, next: Partial<ReturnType<typeof blank>>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...next } : line)))
  const total = lines.reduce((sum, line) => sum + Number(line.qty) * Math.round(Number(line.unitCost) * 100), 0) / 100
  return (
    <SaveDrawer
      title={request ? `Purchase for ${request.id}` : "New purchase"}
      label="Send purchase"
      path={request ? `/material-requests/${address(request.id)}/order` : "/stock/purchases"}
      body={() => ({ supplierId, expectedOn, note, lines: lines.map((line) => ({ stockId: line.stockId, qty: Number(line.qty), unitCost: amount(line.unitCost) })) })}
      saved={saved}
      onClose={onClose}
    >
      <Field label="Supplier">
        <select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
          {data.suppliers?.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </Field>
      {lines.map((line) => (
        <fieldset key={line.key} className="permissions">
          <legend>Line</legend>
          <Field label="Material">
            <select
              value={line.stockId}
              onChange={(event) => change(line.key, { stockId: event.target.value, unitCost: String(materials.find((item) => item.id === event.target.value)?.purchasePrice ?? "") })}
            >
              {materials.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}
            </select>
          </Field>
          <div className="fields two">
            <Field label="Quantity"><input type="number" min={1} step={1} value={line.qty} onChange={(event) => change(line.key, { qty: event.target.value })} /></Field>
            <Field label={`Unit cost (${company.currency})`}><input type="number" min={0} step="0.01" value={line.unitCost} onChange={(event) => change(line.key, { unitCost: event.target.value })} /></Field>
          </div>
          {lines.length > 1 ? <div><button type="button" className="btn small danger" onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}>Remove line</button></div> : null}
        </fieldset>
      ))}
      <div><button type="button" className="btn small" onClick={() => setLines((current) => [...current, blank(Math.max(...current.map((line) => line.key)) + 1)])}>Add a line</button></div>
      <Field label="Expected"><input type="date" value={expectedOn} onChange={(event) => setExpectedOn(event.target.value)} /></Field>
      <Field label="Note"><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <p>Order value: <strong>{cash(total)}</strong></p>
    </SaveDrawer>
  )
}

// ---- requests ----

const ASKED: Record<MaterialRequest["status"], { label: string; tone: string }> = {
  requested: { label: "Waiting for the store", tone: "warn" },
  ordered: { label: "Ordered", tone: "info" },
  received: { label: "Received", tone: "good" },
  declined: { label: "Declined", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "neutral" },
}

/** How many requests the store has still to answer, beside the tab's name. */
function Waiting() {
  const { data } = useResource<MaterialRequestsView>("/material-requests")
  return data?.waiting ? <> <Pill tone="warn">{data.waiting}</Pill></> : null
}

type RequestPanel = { kind: "order" | "decline"; id: string } | null

function Requests({ data, saved }: TabProps) {
  const { user } = useUser()
  const { data: asks, loadError, reload } = useResource<MaterialRequestsView>("/material-requests")
  const [panel, setPanel] = useState<RequestPanel>(null)
  const raises = can(user, "cost.view")
  const target = panel ? asks?.requests.find((row) => row.id === panel.id) : undefined
  const close = () => setPanel(null)
  if (!asks) return <PagePending error={loadError} retry={reload} />
  return (
    <section className="stack">
      {loadError ? <p className="banner" role="alert">{loadError} Showing the last saved list.</p> : null}
      {!asks.requests.length ? <Nothing>Nobody has asked the store for a material yet.</Nothing> : null}
      {asks.requests.map((request) => (
        <article key={request.id} className="card stack">
          <div className="card-head">
            <h2>{request.id} · {request.material}</h2>
            <Pill tone={ASKED[request.status].tone}>{ASKED[request.status].label}</Pill>
          </div>
          <p><strong>{request.qty} {request.unit}</strong>{request.neededBy ? `, needed by ${formatDate(request.neededBy)}` : ""}</p>
          <p className="muted">Asked by {request.requestedBy} on {formatDate(request.requestedAt.slice(0, 10))}{request.purchaseId ? ` · purchase ${request.purchaseId}` : ""}</p>
          {request.note ? <p>{request.note}</p> : null}
          {request.status === "declined" ? <p className="muted">Declined by {request.decidedBy}: {request.declineReason}</p> : null}
          {request.status === "requested" ? (
            <div className="row-actions">
              {raises ? <button type="button" className="btn primary small" aria-label={`Raise a purchase for ${request.id}`} onClick={() => setPanel({ kind: "order", id: request.id })}>Raise purchase</button> : null}
              <button type="button" className="btn small danger" aria-label={`Decline ${request.id}`} onClick={() => setPanel({ kind: "decline", id: request.id })}>Decline</button>
            </div>
          ) : null}
        </article>
      ))}
      {target && panel?.kind === "order" ? <PurchaseForm data={data} request={target} saved={(next) => { saved(next); void reload() }} onClose={close} /> : null}
      {target && panel?.kind === "decline" ? <DeclineForm request={target} saved={() => void reload()} onClose={close} /> : null}
    </section>
  )
}

function DeclineForm({ request, saved, onClose }: { request: MaterialRequest; saved: (next: MaterialRequestsView) => void; onClose: () => void }) {
  const [reason, setReason] = useState("")
  return (
    <SaveDrawer<MaterialRequestsView> title={`Decline ${request.id}`} label="Decline request" path={`/material-requests/${address(request.id)}/decline`} body={() => ({ reason })} saved={saved} onClose={onClose}>
      <p>{request.requestedBy} asked for {request.qty} {request.unit} of <strong>{request.material}</strong>.</p>
      <Field label="Why is it declined?"><textarea rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} autoFocus /></Field>
    </SaveDrawer>
  )
}

// ---- suppliers ----

function Suppliers({ data, saved }: TabProps) {
  const { user } = useUser()
  const [panel, setPanel] = useState<{ id: string } | null>(null)
  const manages = can(user, "purchases.manage")
  const suppliers = data.suppliers ?? []
  const target = suppliers.find((row) => row.id === panel?.id)
  return (
    <section className="stack">
      {manages ? <div><button type="button" className="btn primary" onClick={() => setPanel({ id: "" })}>Add supplier</button></div> : null}
      {!suppliers.length ? <Nothing>No suppliers yet.</Nothing> : (
        <Table heads={["Supplier", "Contact", "Phone", "Email", "Supplies", manages && ""]}>
          {suppliers.map((row) => (
            <tr key={row.id}>
              <td><strong>{row.name}</strong></td>
              <td>{row.contact || "—"}</td>
              <td>{row.phone || "—"}</td>
              <td>{row.email || "—"}</td>
              <td>{row.category || "—"}</td>
              {manages ? <td><button type="button" className="btn small" aria-label={`Edit ${row.name}`} onClick={() => setPanel({ id: row.id })}>Edit</button></td> : null}
            </tr>
          ))}
        </Table>
      )}
      {panel ? <SupplierForm saved={saved} onClose={() => setPanel(null)} supplier={target} /> : null}
    </section>
  )
}

function SupplierForm({ saved, onClose, supplier }: { saved: TabProps["saved"]; onClose: () => void; supplier?: Supplier }) {
  const [form, setForm] = useState({ name: supplier?.name ?? "", contact: supplier?.contact ?? "", phone: supplier?.phone ?? "", email: supplier?.email ?? "", category: supplier?.category ?? "" })
  const labels = { name: "Name", contact: "Contact person", phone: "Phone", email: "Email", category: "Supplies" } as const
  return (
    <SaveDrawer
      title={supplier ? "Edit supplier" : "Add supplier"}
      label={supplier ? "Save supplier" : "Add supplier"}
      method={supplier ? "PATCH" : "POST"}
      path={supplier ? `/stock/suppliers/${address(supplier.id)}` : "/stock/suppliers"}
      body={() => form}
      saved={saved}
      onClose={onClose}
    >
      {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
        <Field key={key} label={labels[key]}><input value={form[key]} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} /></Field>
      ))}
    </SaveDrawer>
  )
}
