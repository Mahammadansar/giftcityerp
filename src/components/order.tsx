// The pieces of one order, shared by the office, the production floor, and the customer portal.
import { useState } from "react"
import { Link } from "react-router-dom"
import { ARTWORK_LABEL, formatDate, formatWhen, isOpen, STAGES } from "../domain.ts"
import { can, canAdvance, covers, type PermissionKey } from "../shared/permissions.ts"
import { canOpen } from "../shared/navigation.ts"
import type { ChargeView, OrderDetailView } from "../shared/api.ts"
import { useCompany, useUser } from "../store.tsx"
import type { useOrder } from "../useResource.ts"
import { Field, Pill, ProductTrack } from "./ui.tsx"
import type { OrderStage, PayMethod, User } from "../types.ts"

type Actions = Pick<ReturnType<typeof useOrder>, "busy" | "error" | "failed" | "send">

/** An error belongs next to the control that caused it. */
function ActionError({ actions, from }: { actions: Actions; from: Actions["failed"] }) {
  return actions.error && actions.failed === from ? <p className="form-error" role="alert">{actions.error}</p> : null
}

export function StageTimeline({ stage }: { stage: OrderStage }) {
  const { company } = useCompany()
  const current = STAGES.indexOf(stage)
  return (
    <ol className="steps" aria-label="Order progress">
      {STAGES.map((step, index) => {
        // Delivered is the end of the line, so it reads as done rather than in progress.
        const done = index < current || stage === "delivered"
        return (
          <li key={step} className={done ? "done" : index === current ? "on" : ""} aria-current={index === current ? "step" : undefined}>
            <i aria-hidden="true">{done ? "✓" : index + 1}</i>
            <span>{company.stages[step].label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Where a blocker gets cleared, when this person can go there. */
function fixLink(stage: OrderStage, user: User, id: string, onFloor: boolean) {
  if ((stage === "ready" || stage === "out_for_delivery") && canOpen(user, "/production/deliveries")) return { to: "/production/deliveries", label: "Open deliveries" }
  const onWorkOrder = stage === "design" || stage === "artwork_approved" || stage === "qc" || stage === "packing"
  if (onWorkOrder && !onFloor && canOpen(user, `/production/orders/${id}`)) return { to: `/production/orders/${id}`, label: "Open the work order" }
  return null
}

/** One next action. A blocker takes the button's place. */
export function NextStep({ order, actions, onFloor = false }: { order: OrderDetailView; actions: Actions; onFloor?: boolean }) {
  const { user, company } = useUser()
  const { stage, blocker } = order
  if (order.cancelledAt) {
    return (
      <div className="next-step">
        <p><Pill tone="bad">Cancelled</Pill> on {formatWhen(order.cancelledAt)}</p>
        {order.cancelReason ? <p className="muted">{order.cancelledBy}: {order.cancelReason}</p> : null}
      </div>
    )
  }
  if (stage === "delivered") {
    return (
      <div className="next-step">
        <p><Pill tone="good">Delivered</Pill> {order.deliveredOn ? `on ${formatDate(order.deliveredOn)}` : null}</p>
      </div>
    )
  }
  const allowed = canAdvance(user, stage) && covers(user, `orders.advance.${stage}` as PermissionKey, order.salesperson?.id ?? "")
  const link = blocker ? fixLink(stage, user, order.id, onFloor) : null
  return (
    // On a phone the stylesheet lifts this above the tall timeline.
    <div className="next-step">
      {!allowed ? <p className="muted">Waiting on {company.stages[stage].waitingOn}.</p> : null}
      {blocker ? (
        <div className="blocker" role="status">
          <span>{blocker}</span>
          {link ? <Link className="btn small" to={link.to}>{link.label}</Link> : null}
        </div>
      ) : allowed ? (
        <button type="button" className="btn primary large" disabled={actions.busy} onClick={() => void actions.send("advance", { from: stage })}>{company.stages[stage].action}</button>
      ) : null}
      <ActionError actions={actions} from="advance" />
    </div>
  )
}

export function StageOverride({ order, actions }: { order: OrderDetailView; actions: Actions }) {
  const { user, company } = useUser()
  const [picked, setPicked] = useState<OrderStage | "">("")
  if (!can(user, "orders.override") || order.cancelledAt) return null
  const stage = picked || order.stage
  return (
    <div className="override">
      <Field label="Owner override">
        <select value={stage} onChange={(event) => setPicked(event.target.value as OrderStage)}>
          {STAGES.map((key) => <option key={key} value={key}>{company.stages[key].label}</option>)}
        </select>
      </Field>
      <button
        type="button"
        className="btn"
        disabled={actions.busy || stage === order.stage}
        onClick={() => void actions.send("override-stage", { stage }).then((saved) => saved && setPicked(""))}
      >
        Set stage
      </button>
      <ActionError actions={actions} from="override-stage" />
    </div>
  )
}

/** Shown to someone who may cancel, while the order can still be cancelled. */
export function CancelOrder({ order, actions }: { order: OrderDetailView; actions: Actions }) {
  const { user } = useUser()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState("")
  if (!can(user, "orders.cancel") || !isOpen(order)) return null
  if (order.payments.some((payment) => !payment.voidedAt)) return <p className="muted">This order has payments, so it cannot be cancelled.</p>
  if (!asking) return <div><button type="button" className="btn small danger" onClick={() => setAsking(true)}>Cancel order</button></div>
  return (
    <form
      className="fields"
      onSubmit={(event) => {
        event.preventDefault()
        void actions.send("cancel", { reason })
      }}
    >
      <Field label="Why is this order being cancelled?"><input value={reason} onChange={(event) => setReason(event.target.value)} autoFocus /></Field>
      <p className="muted">A cancelled order cannot be reopened. Its materials are released.</p>
      <div className="row-actions">
        <button type="submit" className="btn danger" disabled={actions.busy}>Confirm cancellation</button>
        <button type="button" className="btn" onClick={() => setAsking(false)}>Keep the order</button>
      </div>
      <ActionError actions={actions} from="cancel" />
    </form>
  )
}

/** Charges such as printing. They are only a price, so they are listed apart from the products and have no progress. */
function ChargeList({ charges }: { charges: ChargeView[] }) {
  const { cash } = useCompany()
  if (!charges.length) return null
  return (
    <div>
      <h3>Charges</h3>
      <ul className="mini-lines">
        {charges.map((charge, index) => (
          <li key={index}><strong>{charge.description}</strong> · {charge.qty} × {cash(charge.rate)} = {cash(charge.amount)}</li>
        ))}
      </ul>
    </div>
  )
}

/** approve is passed only to someone who may record the customer's approval. */
export function ItemsCard({ order, actions, approve }: { order: OrderDetailView; actions?: Actions; approve?: string }) {
  const waiting = order.artworkStatus !== "approved" && order.artworkStatus !== "locked" && isOpen(order)
  return (
    <article className="card stack">
      <h2>Items</h2>
      <ProductTrack items={order.items} />
      <ChargeList charges={order.charges} />
      {order.instructions ? <p className="note">{order.instructions}</p> : null}
      <div className="card-head">
        <h3>Artwork</h3>
        <Pill tone={order.cancelledAt ? "neutral" : waiting ? "info" : "good"}>{ARTWORK_LABEL[order.artworkStatus]}</Pill>
      </div>
      {order.artworkNote ? <p className="muted">{order.artworkNote}</p> : null}
      {actions && approve && waiting ? (
        <button type="button" className="btn" disabled={actions.busy} onClick={() => void actions.send("", { artworkStatus: "approved" })}>{approve}</button>
      ) : null}
      {actions ? <ActionError actions={actions} from="" /> : null}
    </article>
  )
}

/** Receipts, plus the form for someone allowed to record money. */
export function PaymentsCard({ order, actions }: { order: OrderDetailView; actions?: Actions }) {
  const { user } = useUser()
  const [amount, setAmount] = useState("")
  const { company, cash } = useCompany()
  const [method, setMethod] = useState<PayMethod>(company.paymentMethods[0] ?? "")
  const [note, setNote] = useState("")
  const canPay = actions && covers(user, "payments.record", order.salesperson?.id ?? "") && order.payStatus !== "paid" && (order.money?.pending ?? 0) > 0

  async function save() {
    if (await actions?.send("payments", { amount: Number(amount), method, note })) {
      setAmount("")
      setNote("")
    }
  }

  return (
    <article className="card stack">
      <h2>Payments</h2>
      <ul className="timeline">
        {order.payments.map((payment) => (
          <li key={payment.id} className={payment.voidedAt ? "voided" : ""}>
            <div className="split"><strong className="amount">{cash(payment.amount)}</strong><span className="muted">{formatDate(payment.date)}</span></div>
            <div className="muted">{[payment.method, payment.note || "Receipt", payment.recordedBy].filter(Boolean).join(" · ")}</div>
            {/* Customers get no reason or staff name, so only the badge shows for them. */}
            {payment.voidedAt ? (
              <div className="void-note">
                <Pill tone="bad">Void</Pill>
                <span className="muted">{payment.voidReason ? `${payment.voidedBy}: ${payment.voidReason}` : "Not counted."}</span>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {!order.payments.length ? <p className="empty">No payment recorded yet.</p> : null}
      {canPay ? (
        <form
          className="fields"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="fields two">
            <Field label={`Amount (${company.currency})`}><input type="number" min={0} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
            <Field label="Method">
              <select value={method} onChange={(event) => setMethod(event.target.value as PayMethod)}>
                {company.paymentMethods.map((item) => <option key={item}>{item}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Note"><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Advance, balance, receipt no." /></Field>
          <button type="submit" className="btn" disabled={actions.busy}>Record payment</button>
          <ActionError actions={actions} from="payments" />
        </form>
      ) : null}
    </article>
  )
}

const DELIVERY_STATUS = { scheduled: "Scheduled", out: "Out for delivery", delivered: "Delivered" } as const

export function DeliveryCard({ order }: { order: OrderDetailView }) {
  const { user } = useUser()
  const { delivery } = order
  const open = (order.stage === "ready" || order.stage === "out_for_delivery") && !order.cancelledAt
  const facts: [string, string][] = delivery
    ? [
        ["Driver", delivery.driver || "Not assigned"],
        ["Receiver", [delivery.contact, delivery.phone].filter(Boolean).join(" · ")],
        ["Packages", `${delivery.packages}${delivery.area ? ` · ${delivery.area}` : ""}`],
        ["Scheduled", formatDate(delivery.scheduledDate)],
        ["Delivered", delivery.deliveredAt ? formatWhen(delivery.deliveredAt) : ""],
        ["Proof", [delivery.proofNote, delivery.signature && `Signed: ${delivery.signature}`].filter(Boolean).join(" · ")],
      ]
    : []
  return (
    <article className="card stack">
      <div className="card-head">
        <h2>Delivery</h2>
        {delivery ? <Pill tone={delivery.status === "delivered" ? "good" : "info"}>{DELIVERY_STATUS[delivery.status]}</Pill> : null}
      </div>
      <p>{order.address}</p>
      {delivery ? (
        <dl className="facts">
          {facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      ) : <p className="empty">No delivery arranged yet.</p>}
      {delivery?.proofPhoto ? <img className="photo-proof" src={delivery.proofPhoto} alt="Proof of delivery" /> : null}
      {open && canOpen(user, "/production/deliveries") ? <Link className="btn" to="/production/deliveries">Manage delivery</Link> : null}
    </article>
  )
}

export function ActivityCard({ order }: { order: OrderDetailView }) {
  return (
    <article className="card stack">
      <h2>Activity</h2>
      <ul className="timeline">
        {order.activity.map((entry) => (
          <li key={entry.id}><strong>{entry.message}</strong><span className="muted">{entry.actor} · {formatWhen(entry.at)}</span></li>
        ))}
      </ul>
      {!order.activity.length ? <p className="empty">No activity on this order yet.</p> : null}
    </article>
  )
}

/** Loading and failure for a page that shows one order. */
export function OrderPending({ error, back, retry }: { error: string; back: string; retry: () => void }) {
  return (
    <div className="page">
      <div className="card state" role={error ? "alert" : "status"}>
        <strong>{error || "Loading the order…"}</strong>
        {error ? (
          <div className="row-actions">
            <button type="button" className="btn primary" onClick={retry}>Try again</button>
            <Link className="btn" to={back}>Back to orders</Link>
          </div>
        ) : null}
      </div>
    </div>
  )
}
