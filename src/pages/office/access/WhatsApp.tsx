// WhatsApp stage notices: the company number, who hears about each stage, limits, and recent notices.
import { useEffect, useState } from "react"
import { formatWhen } from "../../../domain.ts"
import type { NotificationRule, RuleTarget, WhatsAppView } from "../../../shared/api.ts"
import { useResource, useSave } from "../../../useResource.ts"
import { Chip, Field, PagePending, Pill } from "../../../components/ui.tsx"

/** The tab's name, with failed notices from the last week counted, so a failure is noticed. */
export function WhatsAppLabel() {
  const { data } = useResource<WhatsAppView>("/access/whatsapp")
  return <>{data?.failed ? `WhatsApp (${data.failed} failed)` : "WhatsApp"}</>
}

const STATUS_TEXT: Record<WhatsAppView["status"], [string, string]> = {
  not_linked: ["Not linked", "neutral"],
  connecting: ["Connecting", "warn"],
  connected: ["Connected", "good"],
  logged_out: ["Logged out", "bad"],
}

export function WhatsApp() {
  const { data, loadError, replace, reload } = useResource<WhatsAppView>("/access/whatsapp")
  // While linking, the QR code changes every 20 seconds or so, and the status changes once it is scanned.
  const waiting = data?.status === "connecting"
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void reload(), 2000)
    return () => clearInterval(timer)
  }, [waiting, reload])
  if (!data) return <PagePending error={loadError} retry={reload} />
  return (
    <section className="stack">
      <Connection view={data} onChange={replace} />
      <Rules view={data} onChange={replace} />
      <Recent view={data} />
      <Limits view={data} onChange={replace} />
    </section>
  )
}

interface SectionProps {
  view: WhatsAppView
  onChange: (view: WhatsAppView) => void
}

function Connection({ view, onChange }: SectionProps) {
  const { busy, error, save } = useSave()
  const [confirming, setConfirming] = useState(false)
  const [label, tone] = STATUS_TEXT[view.status]
  const act = (path: string) => void save<WhatsAppView>("POST", path, {}).then((result) => {
    setConfirming(false)
    if (result) onChange(result)
  })
  return (
    <div className="card stack">
      <div className="card-head">
        <h2>Company number</h2>
        <Pill tone={tone}>{label}</Pill>
      </div>
      {!view.available ? <p className="form-error" role="alert">WhatsApp is not set up on this server. Ask whoever runs it to set WHATSAPP_AUTH_KEY.</p> : null}
      {view.available && view.provider === "mock" ? <p className="check">Test mode: messages are not sent.</p> : null}
      <p className="muted">Use a number kept for these notices only, not a personal or main business number. Notices go only to staff who have agreed, and are never marketing.</p>
      {view.numberHint ? <p>Linked number: <strong>{view.numberHint}</strong>{view.linkedAt ? ` since ${formatWhen(view.linkedAt)}` : ""}</p> : null}
      {view.lastError ? <p className="form-error" role="status">{view.lastError}</p> : null}
      {view.qr ? (
        <div className="stack">
          <p>On the phone with this number, open WhatsApp, then Settings, Linked devices, Link a device, and scan this code.</p>
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(view.qr)}`} alt="QR code to link WhatsApp" width={240} height={240} />
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="row-actions">
        {view.status === "not_linked" || view.status === "logged_out" ? (
          <button type="button" className="btn primary" disabled={busy || !view.available} onClick={() => act("/access/whatsapp/link")}>Link a number</button>
        ) : confirming ? (
          <>
            <button type="button" className="btn danger" disabled={busy} onClick={() => act("/access/whatsapp/unlink")}>Unlink and stop all notices</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>Keep it linked</button>
          </>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(true)}>Unlink</button>
        )}
      </div>
    </div>
  )
}

const plain = (rule: NotificationRule) => ({ stage: rule.stage, kind: rule.kind, targetId: rule.targetId, enabled: rule.enabled })

function Rules({ view, onChange }: SectionProps) {
  const { busy, error, save } = useSave()
  const [stage, setStage] = useState(view.stages[0]?.id ?? "design")
  const [who, setWho] = useState("")
  const stageLabel = (id: string) => view.stages.find((entry) => entry.id === id)?.label ?? id
  const send = (rules: NotificationRule[]) => void save<WhatsAppView>("PUT", "/access/whatsapp/rules", { rules }).then((result) => {
    if (result) onChange(result)
  })
  const current = view.rules.map(plain)
  const [kind, targetId] = who.split(":") as [RuleTarget, string]
  // Shown in stage order; index still points into the saved list.
  const order = (stage: string) => view.stages.findIndex((entry) => entry.id === stage)
  const byStage = view.rules.map((rule, index) => ({ rule, index })).sort((a, b) => order(a.rule.stage) - order(b.rule.stage) || a.index - b.index)
  return (
    <div className="card stack">
      <div className="card-head"><h2>Who hears about each stage</h2></div>
      <p className="muted">A notice goes only to active staff who have a number, have agreed, and may see the order.</p>
      {!view.rules.length ? <p className="card state"><strong>No one hears about any stage yet.</strong> <span className="muted">Add a rule below.</span></p> : (
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Stage</th><th>Who</th><th>Can receive</th><th>On</th><th><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>
            {byStage.map(({ rule, index }, position) => (
              <tr key={`${rule.stage} ${rule.kind} ${rule.targetId}`} className={position && byStage[position - 1]!.rule.stage === rule.stage ? "same-group" : undefined}>
                <td>{position && byStage[position - 1]!.rule.stage === rule.stage ? <span className="sr-only">{stageLabel(rule.stage)}</span> : <strong>{stageLabel(rule.stage)}</strong>}</td>
                <td>{rule.label}</td>
                <td>{rule.kind === "sales_owner" ? "The order's salesperson, if they have agreed" : `${rule.reachable} of ${rule.people}`}</td>
                <td><input type="checkbox" aria-label={`${stageLabel(rule.stage)}: ${rule.label}`} checked={rule.enabled} disabled={busy} onChange={(event) => send(current.map((entry, at) => (at === index ? { ...entry, enabled: event.target.checked } : entry)))} /></td>
                <td>{view.rules.length > 1 ? <button type="button" className="btn small" disabled={busy} onClick={() => send(current.filter((_entry, at) => at !== index))}>Remove</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
      <form
        className="row-actions"
        onSubmit={(event) => {
          event.preventDefault()
          if (!who) return
          send([...current, { stage, kind, targetId: kind === "sales_owner" ? "" : targetId, enabled: true }])
          setWho("")
        }}
      >
        <Field label="Stage">
          <select value={stage} onChange={(event) => setStage(event.target.value as typeof stage)}>
            {view.stages.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </Field>
        <Field label="Who">
          <select value={who} onChange={(event) => setWho(event.target.value)}>
            <option value="">Choose who</option>
            <option value="sales_owner:">The order's salesperson</option>
            <optgroup label="Everyone with the role">{view.targets.roles.map((role) => <option key={role.id} value={`role:${role.id}`}>{role.name}</option>)}</optgroup>
            <optgroup label="One person">{view.targets.users.map((user) => <option key={user.id} value={`user:${user.id}`}>{user.name}</option>)}</optgroup>
          </select>
        </Field>
        <button type="submit" className="btn" disabled={busy || !who}>Add rule</button>
      </form>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  )
}

function Limits({ view, onChange }: SectionProps) {
  const { busy, error, save } = useSave()
  // Rarely changed, so folded away until asked for.
  const [open, setOpen] = useState(false)
  const [hourly, setHourly] = useState(String(view.limits.hourly))
  const [daily, setDaily] = useState(String(view.limits.daily))
  return (
    <form
      className="card stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save<WhatsAppView>("PATCH", "/access/whatsapp/limits", { hourly: Number(hourly), daily: Number(daily) }).then((result) => {
          if (result) onChange(result)
        })
      }}
    >
      <div className="card-head">
        <h2>Sending limits</h2>
        <button type="button" className="btn small" aria-expanded={open} aria-controls="whatsapp-limits" onClick={() => setOpen(!open)}>{open ? "Hide" : "Change"}</button>
      </div>
      {!open ? <p className="muted">At most {view.limits.hourly} messages an hour and {view.limits.daily} a day.</p> : (
      <div id="whatsapp-limits" className="stack">
      <p className="muted">Messages wait in the queue once a limit is reached, and are dropped if not sent within 12 hours. There is a pause of 8 to 15 seconds between messages.</p>
      <div className="fields two">
        <Field label={`Messages an hour (at most ${view.limits.maxHourly})`}><input type="number" min={1} max={view.limits.maxHourly} value={hourly} onChange={(event) => setHourly(event.target.value)} /></Field>
        <Field label={`Messages a day (at most ${view.limits.maxDaily})`}><input type="number" min={1} max={view.limits.maxDaily} value={daily} onChange={(event) => setDaily(event.target.value)} /></Field>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div><button type="submit" className="btn" disabled={busy}>Save limits</button></div>
      </div>
      )}
    </form>
  )
}

const NOTICE_TONE = { queued: "info", sent: "good", failed: "bad" } as const

function Recent({ view }: { view: WhatsAppView }) {
  const [failedOnly, setFailedOnly] = useState(view.failed > 0)
  // The failed count is of stage notices, so the filter shows the same ones. A failed test is under All.
  const rows = view.recent.filter((row) => !failedOnly || (row.status === "failed" && row.kind === "stage"))
  const stageLabel = (id: string) => view.stages.find((entry) => entry.id === id)?.label ?? id
  return (
    <div className="card stack">
      <div className="card-head">
        <h2>Recent notices</h2>
        <div className="chips" role="group" aria-label="Show">
          <Chip on={!failedOnly} onClick={() => setFailedOnly(false)}>All</Chip>
          <Chip on={failedOnly} tone="bad" onClick={() => setFailedOnly(true)}>{`Failed (${view.failed} this week)`}</Chip>
        </div>
      </div>
      {!rows.length ? <p className="muted">{failedOnly ? "No failed notices." : "No notices yet."}</p> : (
        <div className="table-wrap">
          <table className="table stack-on-phone">
            <thead><tr><th>When</th><th>Order</th><th>Stage</th><th>To</th><th>Status</th><th>Why</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td data-label="When">{formatWhen(row.sentAt || row.createdAt)}</td>
                  <td data-label="Order">{row.kind === "test" ? <Pill tone="info">Test message</Pill> : row.orderId}</td>
                  <td data-label="Stage">{row.kind === "test" ? <span className="muted">—</span> : stageLabel(row.stage)}</td>
                  <td data-label="To">{row.recipient}<div className="muted">{row.number}</div></td>
                  <td data-label="Status"><Pill tone={NOTICE_TONE[row.status]}>{row.status === "queued" ? "Queued" : row.status === "sent" ? "Sent" : "Failed"}</Pill></td>
                  <td data-label="Why">{row.error || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
