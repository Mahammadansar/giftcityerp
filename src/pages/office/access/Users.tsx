// Users: who can sign in, with which role.
import { useState } from "react"
import { formatWhen } from "../../../domain.ts"
import type { AccessUsers, ManagedUser, WhatsAppTest } from "../../../shared/api.ts"
import { useResource, useSave } from "../../../useResource.ts"
import { NO_USER_FILTERS, testOutcome, userFiltered, userMatches, whatsappStatus, type UserFilters } from "../../../shared/filters.ts"
import { Drawer, Field, PagePending, Pill } from "../../../components/ui.tsx"

const STATUS_LABELS = { all: "Everyone", active: "Active only", disabled: "Disabled only" }
const KIND_LABELS = { all: "Staff and customers", staff: "Staff only", customer: "Customer logins only" }

type Panel = { kind: "add" } | { kind: "edit" | "password" | "status"; id: string } | null

export function Users() {
  const { data, loadError, reload } = useResource<AccessUsers>("/access/users")
  const [panel, setPanel] = useState<Panel>(null)
  const [done, setDone] = useState("")
  const [filters, setFilters] = useState<UserFilters>(NO_USER_FILTERS)
  if (!data) return <PagePending error={loadError} retry={reload} />
  const kindOf = (role: string) => data.roles.find((entry) => entry.id === role)?.kind ?? "staff"
  const company = (id: string | null | undefined) => data.customers.find((entry) => entry.id === id)?.company ?? ""
  const shown = data.users.filter((user) => userMatches(user, kindOf(user.role), filters))
  const set = <K extends keyof UserFilters>(key: K, value: UserFilters[K]) => setFilters({ ...filters, [key]: value })
  const target = panel && panel.kind !== "add" ? data.users.find((user) => user.id === panel.id) : undefined
  const close = () => setPanel(null)
  const finished = (message: string) => {
    setDone(message)
    close()
    void reload()
  }

  return (
    <section className="stack">
      {done ? <p className="check" role="status">{done}</p> : null}
      <div className="toolbar">
        <div className="filters">
          {data.users.length ? <input type="search" className="search" placeholder="Search name or email" aria-label="Search users" value={filters.q} onChange={(event) => set("q", event.target.value)} /> : null}
          <button type="button" className="btn primary" onClick={() => setPanel({ kind: "add" })}>Add user</button>
        </div>
        {data.users.length ? (
          <div className="filters">
            <Field label="Status">
              <select value={filters.status} onChange={(event) => set("status", event.target.value as UserFilters["status"])}>
                {(["all", "active", "disabled"] as const).map((key) => <option key={key} value={key}>{STATUS_LABELS[key]}</option>)}
              </select>
            </Field>
            <Field label="Type">
              <select value={filters.kind} onChange={(event) => set("kind", event.target.value as UserFilters["kind"])}>
                {(["all", "staff", "customer"] as const).map((key) => <option key={key} value={key}>{KIND_LABELS[key]}</option>)}
              </select>
            </Field>
            <Field label="Role">
              <select value={filters.role} onChange={(event) => set("role", event.target.value)}>
                <option value="">Every role</option>
                {data.roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select>
            </Field>
          </div>
        ) : null}
      </div>
      {!data.users.length ? (
        <div className="card state"><strong>No users yet.</strong><span className="muted">Add the first person who should sign in.</span></div>
      ) : !shown.length ? (
        <div className="card state">
          <strong>No one matches these filters.</strong>
          <button type="button" className="btn" onClick={() => setFilters(NO_USER_FILTERS)}>Clear filters</button>
        </div>
      ) : (
        <div className="table-wrap card">
          <table className="table stack-on-phone">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>WhatsApp</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((user) => (
                <tr key={user.id}>
                  <td data-label="Name"><strong>{user.name}</strong><div className="muted">{user.title}</div></td>
                  <td data-label="Email">{user.email}</td>
                  <td data-label="Role">{user.roleName}{kindOf(user.role) === "customer" ? <div className="muted">{company(user.customerId) || "No company linked"}</div> : null}</td>
                  <td data-label="Status"><Pill tone={user.active ? "good" : "bad"}>{user.active ? "Active" : "Disabled"}</Pill></td>
                  <td data-label="WhatsApp">{whatsappStatus(user, kindOf(user.role)) || <span className="muted">—</span>}</td>
                  <td>
                    {user.manageable ? (
                      <button type="button" className="btn small" aria-label={`Manage ${user.name}`} onClick={() => setPanel({ kind: "edit", id: user.id })}>Manage</button>
                    ) : <span className="muted">Has more access than you</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {userFiltered(filters) && shown.length ? <p className="muted">Showing {shown.length} of {data.users.length} people.</p> : null}
      {panel?.kind === "add" ? <AddUser data={data} onClose={close} onDone={finished} /> : null}
      {target && panel?.kind === "edit" ? (
        <EditUser data={data} user={target} onClose={close} onDone={finished} onChanged={() => void reload()} onPassword={() => setPanel({ kind: "password", id: target.id })} onStatus={() => setPanel({ kind: "status", id: target.id })} />
      ) : null}
      {target && panel?.kind === "password" ? <ResetPassword user={target} onClose={close} onDone={finished} /> : null}
      {target && panel?.kind === "status" ? <ChangeStatus user={target} onClose={close} onDone={finished} /> : null}
    </section>
  )
}

interface PanelProps {
  onClose: () => void
  onDone: (message: string) => void
}

function AddUser({ data, onClose, onDone }: PanelProps & { data: AccessUsers }) {
  const { busy, error, save } = useSave()
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [role, setRole] = useState("")
  const [customerId, setCustomerId] = useState("")
  const [password, setPassword] = useState("")
  const isCustomer = data.roles.find((entry) => entry.id === role)?.kind === "customer"
  return (
    <Drawer title="Add user" onClose={onClose}>
      <form
        className="fields"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save("POST", "/access/users", { name, email, role, password, customerId: isCustomer ? customerId : undefined }).then((result) => {
            if (result) onDone(`Added ${name}. Give them their password directly.`)
          })
        }}
      >
        <Field label="Name"><input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" /></Field>
        <Field label="Email"><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" /></Field>
        <Field label="Role">
          <select value={role} onChange={(event) => setRole(event.target.value)}>
            <option value="">Choose a role</option>
            {(["staff", "customer"] as const).map((group) => {
              const roles = data.roles.filter((entry) => entry.assignable && entry.kind === group)
              return roles.length ? (
                <optgroup key={group} label={group === "staff" ? "Staff roles" : "Customer roles"}>
                  {roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </optgroup>
              ) : null
            })}
          </select>
        </Field>
        {isCustomer ? (
          <Field label="Customer">
            <select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
              <option value="">Choose a customer</option>
              {data.customers.map((entry) => <option key={entry.id} value={entry.id}>{entry.company}</option>)}
            </select>
          </Field>
        ) : null}
        <Field label="First password (at least 8 characters)"><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" /></Field>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>Add user</button>
      </form>
    </Drawer>
  )
}

function EditUser({ data, user, onClose, onDone, onChanged, onPassword, onStatus }: PanelProps & { data: AccessUsers; user: ManagedUser; onChanged: () => void; onPassword: () => void; onStatus: () => void }) {
  const { busy, error, save } = useSave()
  const [name, setName] = useState(user.name)
  const [title, setTitle] = useState(user.title)
  const [role, setRole] = useState(user.role)
  const [phone, setPhone] = useState(user.phone)
  const [agreed, setAgreed] = useState(Boolean(user.whatsappConsent))
  const kind = data.roles.find((entry) => entry.id === user.role)?.kind
  // A new number needs the agreement ticked again.
  const numberChanged = phone.replace(/[\s\-().]/g, "") !== user.phone
  const whatsapp = kind === "staff" ? { phone, whatsappConsent: agreed } : {}
  return (
    <Drawer title={`Manage ${user.name}`} onClose={onClose}>
      <form
        className="fields"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save("PATCH", `/access/users/${encodeURIComponent(user.id)}`, { name, title, role, ...whatsapp }).then((result) => {
            if (result) onDone(`Saved ${name}.`)
          })
        }}
      >
        <p className="muted">{user.email}</p>
        <Field label="Name"><input value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Job title"><input value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field label="Role">
          <select value={role} onChange={(event) => setRole(event.target.value)}>
            {data.roles.filter((entry) => entry.kind === kind && (entry.assignable || entry.id === user.role)).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </Field>
        {kind === "staff" ? (
          <fieldset className="permissions">
            <legend>WhatsApp stage notices</legend>
            <p className="wa-line">
              {user.whatsappNow.canReceive ? <Pill tone="good">Can receive now</Pill> : <Pill tone="bad">Cannot receive now</Pill>}
              {user.whatsappNow.canReceive ? null : <span>{user.whatsappNow.reason}</span>}
            </p>
            <Field label="WhatsApp number, with country code"><input type="tel" value={phone} placeholder="+974 5551 2345" autoComplete="off" onChange={(event) => { setPhone(event.target.value); setAgreed(false) }} /></Field>
            {/* Only the employee can turn messages back on after turning them off. */}
            {user.whatsappWithdrawn ? (
              <p className="permission"><span>Employee turned off WhatsApp messages</span></p>
            ) : (
              <label className="permission">
                <span>Employee has agreed to receive WhatsApp messages</span>
                <input type="checkbox" checked={agreed} disabled={!phone.trim()} onChange={(event) => setAgreed(event.target.checked)} />
              </label>
            )}
            {user.whatsappConsent && agreed && !numberChanged ? <p className="muted">Recorded by {user.whatsappConsent.by} on {formatWhen(user.whatsappConsent.at)}.</p> : null}
            {user.whatsappConsent && numberChanged ? <p className="muted">A new number needs the agreement ticked again.</p> : null}
            {user.whatsappTest ? <TestMessage user={user} test={user.whatsappTest} unsaved={numberChanged || agreed !== Boolean(user.whatsappConsent)} onSent={onChanged} /> : null}
          </fieldset>
        ) : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>Save user</button>
      </form>
      {/* Each opens the same confirmation step as before. */}
      <section className="drawer-actions" aria-label="Sign-in">
        <h3>Sign-in</h3>
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={onPassword}>Reset password</button>
          {user.canDisable ? <button type="button" className="btn danger" disabled={busy} onClick={onStatus}>Disable</button> : null}
          {!user.active ? <button type="button" className="btn" disabled={busy} onClick={onStatus}>Enable</button> : null}
        </div>
        {user.active && !user.canDisable ? <p className="muted">This person is the last one who can manage users or roles, so they cannot be disabled.</p> : null}
      </section>
    </Drawer>
  )
}

/** The test message check. It works on what is saved, so it waits while the form holds changes. */
function TestMessage({ user, test, unsaved, onSent }: { user: ManagedUser; test: WhatsAppTest; unsaved: boolean; onSent: () => void }) {
  const { busy, error, save } = useSave()
  const outcome = testOutcome(test)
  // The person's own problems are already named above. Only the rest, such as the wait between tests, is added here.
  const note = unsaved ? "Save the changes first. The test uses what is saved." : user.whatsappNow.canReceive ? test.reason : ""
  return (
    <div className="wa-test">
      <button type="button" className="btn" disabled={busy || unsaved || !test.allowed} onClick={() => void save("POST", `/access/whatsapp/test/${encodeURIComponent(user.id)}`, {}).then((result) => result && onSent())}>
        Send test message
      </button>
      {test.mock ? <p className="muted">Test mode: no real message is sent.</p> : null}
      {note ? <p className="muted">{note}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <p className={outcome ? `wa-result ${outcome.tone}` : "sr-only"} role="status" aria-live="polite">{outcome ? outcome.text : ""}</p>
    </div>
  )
}

function ResetPassword({ user, onClose, onDone }: PanelProps & { user: ManagedUser }) {
  const { busy, error, save } = useSave()
  const [password, setPassword] = useState("")
  return (
    <Drawer title="Reset password" onClose={onClose}>
      <form
        className="fields"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save("POST", `/access/users/${encodeURIComponent(user.id)}/reset-password`, { password }).then((result) => {
            if (result) onDone(`New password set for ${user.name}. Give it to them directly.`)
          })
        }}
      >
        <p>Set a new password for <strong>{user.name}</strong>. They are signed out on their other devices.</p>
        <Field label="New password (at least 8 characters)"><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" /></Field>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>Set password</button>
      </form>
    </Drawer>
  )
}

function ChangeStatus({ user, onClose, onDone }: PanelProps & { user: ManagedUser }) {
  const { busy, error, save } = useSave()
  const verb = user.active ? "Disable" : "Enable"
  return (
    <Drawer title={`${verb} user`} onClose={onClose}>
      <div className="fields">
        <p className="check">{user.active ? `${user.name} is signed out at once and cannot sign in until enabled again. Their records stay.` : `${user.name} will be able to sign in again.`}</p>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button
          type="button"
          className={user.active ? "btn danger" : "btn primary"}
          disabled={busy}
          onClick={() => void save("PATCH", `/access/users/${encodeURIComponent(user.id)}`, { active: !user.active }).then((result) => {
            if (result) onDone(`${user.name} is now ${user.active ? "disabled" : "enabled"}.`)
          })}
        >
          {verb} {user.name}
        </button>
      </div>
    </Drawer>
  )
}

