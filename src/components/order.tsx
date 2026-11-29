// The pieces of one order, shared by the office, the production floor, and the customer portal.
import { useState } from "react"
import { Link } from "react-router-dom"
import { ARTWORK_LABEL, formatDate, formatWhen, nextActionLabel, qar, STAGE_LABEL, STAGES } from "../domain.ts"
import { canAdvance, canDeliver, canManage, canProduction, canRecordPayment } from "../shared/permissions.ts"
import { PAY_METHODS, type OrderDetailView } from "../shared/api.ts"
import { useUser } from "../store.tsx"
import type { useOrder } from "../useResource.ts"
import { Field, Pill, ProductTrack } from "./ui.tsx"
import type { OrderStage, PayMethod, Role } from "../types.ts"

type Actions = Pick<ReturnType<typeof useOrder>, "busy" | "error" | "failed" | "send">

/** An error belongs next to the control that caused it. */
function ActionError({ actions, from }: { actions: Actions; from: Actions["failed"] }) {
  return actions.error && actions.failed === from ? <p className="form-error" role="alert">{actions.error}</p> : null
}

export function StageTimeline({ stage }: { stage: OrderStage }) {
  const current = STAGES.indexOf(stage)
  return (
    <ol className="steps" aria-label="Order progress">
      {STAGES.map((step, index) => {
        // Delivered is the end of the line, so it reads as done rather than in progress.
        const done = index < current || stage === "delivered"
        return (
          <li key={step} className={done ? "done" : index === current ? "on" : ""} aria-current={index === current ? "step" : undefined}>
            <i aria-hidden="true">{done ? "✓" : index + 1}</i>
            <span>{STAGE_LABEL[step]}</span>
          </li>
        )
      })}
    </ol>
  )
}

const WAITING_ON: Record<OrderStage, string> = {
  confirmed: "sales",
  design: "the design studio",
  artwork_approved: "the design studio",
  materials: "the workshop floor",
  production: "the workshop floor",
  qc: "the production supervisor",
  packing: "the workshop floor",
  ready: "delivery",
  out_for_delivery: "delivery",
  delivered: "",
}

/** Where a blocker gets cleared, when this person can go there. */
function fixLink(stage: OrderStage, role: Role, id: string, onFloor: boolean) {
  if ((stage === "ready" || stage === "out_for_delivery") && canDeliver(role)) return { to: "/production/deliveries", label: "Open deliveries" }
  const onWorkOrder = stage === "design" || stage === "artwork_approved" || stage === "qc" || stage === "packing"
  if (onWorkOrder && !onFloor && canProduction(role)) return { to: `/production/orders/${id}`, label: "Open the work order" }
  return null
}

/** One next action. A blocker takes the button's place. */
export function NextStep({ order, actions, onFloor = false }: { order: OrderDetailView; actions: Actions; onFloor?: boolean }) {
  const { user } = useUser()
  const { stage, blocker } = order
  if (stage === "delivered") {
    return (
      <div className="next-step">
        <p><Pill tone="good">Delivered</Pill> {order.deliveredOn ? `on ${formatDate(order.deliveredOn)}` : null}</p>
      </div>
    )
  }
  const allowed = canAdvance(user.role, stage)
  const link = blocker ? fixLink(stage, user.role, order.id, onFloor) : null
  return (
    // On a phone the stylesheet lifts this above the tall timeline.
    <div className="next-step">
      {!allowed ? <p className="muted">Waiting on {WAITING_ON[stage]}.</p> : null}
      {blocker ? (
        <div className="blocker" role="status">
          <span>{blocker}</span>
          {link ? <Link className="btn small" to={link.to}>{link.label}</Link> : null}
        </div>
      ) : allowed ? (
        <button type="button" className="btn primary large" disabled={actions.busy} onClick={() => void actions.send("advance", { from: stage })}>{nextActionLabel(stage)}</button>
      ) : null}
      <ActionError actions={actions} from="advance" />
    </div>
  )
}

export function StageOverride({ order, actions }: { order: OrderDetailView; actions: Actions }) {
  const { user } = useUser()
  const [picked, setPicked] = useState<OrderStage | "">("")
  if (!canManage(user.role)) return null
  const stage = picked || order.stage
  return (
    <div className="override">
      <Field label="Owner override">
        <select value={stage} onChange={(event) => setPicked(event.target.value as OrderStage)}>
          {STAGES.map((key) => <option key={key} value={key}>{STAGE_LABEL[key]}</option>)}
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

/** approve is passed only to someone who may record the customer's approval. */
export function ItemsCard({ order, actions, approve }: { order: OrderDetailView; actions?: Actions; approve?: string }) {
  const waiting = order.artworkStatus !== "approved" && order.artworkStatus !== "locked" && order.stage !== "delivered"
  return (
    <article className="card stack">
      <h2>Items</h2>
      <ProductTrack items={order.items} />
      {order.instructions ? <p className="note">{order.instructions}</p> : null}
      <div className="card-head">
        <h3>Artwork</h3>
        <Pill tone={waiting ? "info" : "good"}>{ARTWORK_LABEL[order.artworkStatus]}</Pill>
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
  const [method, setMethod] = useState<PayMethod>("Bank transfer")
  const [note, setNote] = useState("")
  const canPay = actions && canRecordPayment(user.role) && order.payStatus !== "paid" && (order.money?.pending ?? 0) > 0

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
            <div className="split"><strong className="amount">{qar(payment.amount)}</strong><span className="muted">{formatDate(payment.date)}</span></div>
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
            <Field label="Amount (QAR)"><input type="number" min={0} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
            <Field label="Method">
              <select value={method} onChange={(event) => setMethod(event.target.value as PayMethod)}>
                {PAY_METHODS.map((item) => <option key={item}>{item}</option>)}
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
  const open = order.stage === "ready" || order.stage === "out_for_delivery"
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
      {open && canDeliver(user.role) ? <Link className="btn" to="/production/deliveries">Manage delivery</Link> : null}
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
