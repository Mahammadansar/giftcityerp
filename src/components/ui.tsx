import { useEffect, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { ITEM_LABEL, itemTone, payLabel, payTone, stageTone } from "../domain.ts"
import { canOpen } from "../shared/navigation.ts"
import { useCompany, useDesk } from "../store.tsx"
import type { OrderDetailView, OrderItemView } from "../shared/api.ts"
import type { Order } from "../types.ts"

/** The company's logo, or the plain mark before sign-in and for a company without one. */
export function Mark() {
  const logo = useDesk().company?.branding.logo
  if (logo) return <img className="mark logo" src={logo} alt="" />
  return (
    <span className="mark" aria-hidden="true">
      <svg viewBox="0 0 32 32">
        <rect width="32" height="32" rx="8" style={{ fill: "var(--forest-deep)" }} />
        <g fill="none" strokeWidth="1.6" style={{ stroke: "var(--gold-bright)" }}>
          <path d="M8 14.5h16v9.5H8z" />
          <path d="M8 14.5 16 9l8 5.5" />
          <path d="M16 9v15" />
        </g>
      </svg>
    </span>
  )
}

/** A customer's name, linking to their page for someone who may open it. */
export function CustomerName({ id, name }: { id: string; name: string }) {
  const user = useDesk().user
  return user && canOpen(user, `/office/customers/${id}`) ? <Link to={`/office/customers/${id}`}>{name}</Link> : <>{name}</>
}

/** A whole section that is still loading, or could not load. */
export function PagePending({ error, retry }: { error: string; retry: () => Promise<void> }) {
  return (
    <div className="card state" role={error ? "alert" : "status"}>
      <strong>{error || "Loading…"}</strong>
      {error ? <button type="button" className="btn primary" onClick={() => void retry()}>Try again</button> : null}
    </div>
  )
}

export function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>
}

/** Where an order stands: its stage, or that it was cancelled. */
export function StagePill({ order }: { order: Pick<Order, "stage" | "cancelledAt"> }) {
  const { company } = useCompany()
  if (order.cancelledAt) return <Pill tone="bad">Cancelled</Pill>
  return <Pill tone={stageTone(order.stage)}>{company.stages[order.stage].label}</Pill>
}

/** A filter button that stays pressed while its filter is on. */
export function Chip({ on, tone, onClick, children }: { on: boolean; tone?: "bad"; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={`chip${on ? " on" : ""}${tone ? ` ${tone}` : ""}`} aria-pressed={on} onClick={onClick}>{children}</button>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  )
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  return (
    <div className="drawer-back" onClick={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="btn ghost small" onClick={onClose}>Close</button>
        </header>
        {children}
      </aside>
    </div>
  )
}

export function MoneyCard({ order }: { order: OrderDetailView }) {
  const { cash } = useCompany()
  const { money, payStatus } = order
  if (!money || !payStatus) return null
  return (
    <section className="money-card">
      <Pill tone={payTone(payStatus)}>{payLabel(payStatus)}</Pill>
      <strong>{cash(money.total)}</strong>
      <span>Total order value · {order.id}</span>
      <dl>
        <div><dt>Collected</dt><dd>{cash(money.paid)}</dd></div>
        <div><dt>Pending payment</dt><dd>{cash(money.pending)}</dd></div>
      </dl>
      <div className="pay-bar" aria-hidden="true"><span style={{ width: `${money.total ? Math.min(100, (money.paid / money.total) * 100) : 0}%` }} /></div>
      <p className="muted">Collected includes advances and later receipts.{money.profit === undefined ? "" : ` Estimated gross profit ${cash(money.profit)}.`}</p>
    </section>
  )
}

/** A price shows only when the server sent one. */
export function ProductTrack({ items }: { items: OrderItemView[] }) {
  const { cash } = useCompany()
  return (
    <ol className="track">
      {items.map((item) => (
        <li key={item.id}>
          <div>
            <strong>{item.qty} × {item.name}</strong>
            <span className="muted">{item.technique}{item.unitPrice === undefined ? "" : ` · ${cash(item.unitPrice)} each`}</span>
            {item.shortage ? <p className="shortage">{item.shortage}</p> : null}
          </div>
          <Pill tone={itemTone(item.stage)}>{ITEM_LABEL[item.stage]}</Pill>
        </li>
      ))}
    </ol>
  )
}
