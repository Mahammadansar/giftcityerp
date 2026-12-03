// Roles, users, and the log of changes to both.
import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { formatWhen } from "../../domain.ts"
import { can, type PermissionKey, type Scope } from "../../shared/permissions.ts"
import type { AccessRoles, AccessUsers, AuditEntry, ManagedUser, PermissionRow } from "../../shared/api.ts"
import { useUser } from "../../store.tsx"
import { useResource, useSave } from "../../useResource.ts"
import { Chip, Drawer, Field, PagePending, Pill } from "../../components/ui.tsx"

const TABS = [
  { id: "roles", label: "Roles", allowed: ["roles.manage"] },
  { id: "users", label: "Users", allowed: ["users.manage"] },
  { id: "activity", label: "Activity", allowed: ["users.manage", "roles.manage"] },
] as const

export function Access() {
  const { user } = useUser()
  const [params, setParams] = useSearchParams()
  const tabs = TABS.filter((tab) => tab.allowed.some((key) => can(user, key)))
  const current = tabs.find((tab) => tab.id === params.get("tab")) ?? tabs[0]
  // The route guard only lets someone in who has at least one tab.
  if (!current) return null

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Access</h1>
          <p className="sub">Who can sign in, and what each role may do.</p>
        </div>
      </header>
      <div className="chips" role="group" aria-label="Section">
        {tabs.map((tab) => <Chip key={tab.id} on={tab.id === current.id} onClick={() => setParams({ tab: tab.id }, { replace: true })}>{tab.label}</Chip>)}
      </div>
      {current.id === "roles" ? <Roles /> : current.id === "users" ? <Users /> : <Activity />}
    </div>
  )
}

// ---- roles ----

function Roles() {
  const { data, loadError, reload } = useResource<AccessRoles>("/access/roles")
  const [picked, setPicked] = useState("")
  const [adding, setAdding] = useState(false)
  if (!data) return <PagePending error={loadError} retry={reload} />
  const role = data.roles.find((entry) => entry.id === picked) ?? data.roles[0]

  return (
    <section className="stack">
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Role">
          {data.roles.map((entry) => <Chip key={entry.id} on={entry.id === role?.id} onClick={() => setPicked(entry.id)}>{entry.name}</Chip>)}
        </div>
        <div><button type="button" className="btn" onClick={() => setAdding(true)}>New role</button></div>
      </div>
      {/* A new key per role, so one role's unsaved ticks never carry to another. */}
      {role ? <RoleForm key={role.id} role={role} permissions={data.permissions} onSaved={reload} /> : null}
      {adding ? <NewRole onClose={() => setAdding(false)} onSaved={async (id) => { await reload(); setPicked(id) }} /> : null}
    </section>
  )
}

function RoleForm({ role, permissions, onSaved }: { role: AccessRoles["roles"][number]; permissions: PermissionRow[]; onSaved: () => Promise<void> }) {
  const { busy, error, save } = useSave()
  // Only what has been changed here. Everything else follows the saved role.
  const [name, setName] = useState<string | null>(null)
  const [edits, setEdits] = useState<Partial<Record<PermissionKey, Scope | false>>>({})
  const [saved, setSaved] = useState(false)
  const rows = permissions.filter((row) => (role.kind === "customer" ? row.customer : !row.customerOnly))
  const groups = [...new Set(rows.map((row) => row.group))]
  const value = (key: PermissionKey) => edits[key] ?? role.grants[key] ?? false
  const dirty = (name !== null && name !== role.name) || Object.entries(edits).some(([key, choice]) => choice !== (role.grants[key as PermissionKey] ?? false))

  function choose(key: PermissionKey, choice: Scope | false) {
    setSaved(false)
    setEdits((current) => ({ ...current, [key]: choice }))
  }

  return (
    <form
      className="card stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save("PATCH", `/access/roles/${encodeURIComponent(role.id)}`, { name: name ?? undefined, permissions: edits }).then(async (result) => {
          if (!result) return
          await onSaved()
          setEdits({})
          setName(null)
          setSaved(true)
        })
      }}
    >
      <Field label="Role name"><input value={name ?? role.name} maxLength={60} onChange={(event) => { setSaved(false); setName(event.target.value) }} /></Field>
      {role.kind === "customer" ? <p className="muted">A customer role only ever reaches the customer’s own company.</p> : null}
      {groups.map((group) => (
        <fieldset key={group} className="permissions">
          <legend>{group}</legend>
          {rows.filter((row) => row.group === group).map((row) =>
            row.own && role.kind === "staff" ? (
              <label key={row.key} className="permission">
                <span>{row.label}</span>
                <select value={value(row.key) || "off"} onChange={(event) => choose(row.key, event.target.value === "off" ? false : (event.target.value as Scope))}>
                  <option value="off">Off</option>
                  <option value="own">Own records only</option>
                  <option value="all">All records</option>
                </select>
              </label>
            ) : (
              <label key={row.key} className="permission">
                <span>{row.label}</span>
                <input type="checkbox" checked={Boolean(value(row.key))} onChange={(event) => choose(row.key, event.target.checked ? (row.customer ?? "all") : false)} />
              </label>
            ),
          )}
        </fieldset>
      ))}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {saved ? <p className="check" role="status">Saved. People with this role see the change when their screen reloads.</p> : null}
      <div className="row-actions">
        <button type="submit" className="btn primary" disabled={busy || !dirty}>{busy ? "Saving…" : "Save role"}</button>
        <button type="button" className="btn" disabled={busy || !dirty} onClick={() => { setEdits({}); setName(null) }}>Undo changes</button>
      </div>
    </form>
  )
}

function NewRole({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const { busy, error, save } = useSave()
  const [name, setName] = useState("")
  const [kind, setKind] = useState("staff")
  return (
    <Drawer title="New role" onClose={onClose}>
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault()
          void save<AccessRoles>("POST", "/access/roles", { name, kind }).then(async (result) => {
            if (!result) return
            await onSaved(result.roles.find((role) => role.name === name.trim())?.id ?? "")
            onClose()
          })
        }}
      >
        <Field label="Role name"><input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="For">
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="staff">Staff</option>
            <option value="customer">Customers</option>
          </select>
        </Field>
        <p className="muted">A new role starts with nothing ticked.</p>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy || !name.trim()}>Add role</button>
      </form>
    </Drawer>
  )
}

// ---- users ----

type Panel = { kind: "add" } | { kind: "edit" | "password" | "status"; id: string } | null

function Users() {
  const { data, loadError, reload } = useResource<AccessUsers>("/access/users")
  const [panel, setPanel] = useState<Panel>(null)
  const [done, setDone] = useState("")
  if (!data) return <PagePending error={loadError} retry={reload} />
  const target = panel && panel.kind !== "add" ? data.users.find((user) => user.id === panel.id) : undefined
  const close = () => setPanel(null)
  const finished = (message: string) => {
    setDone(message)
    close()
    void reload()
  }

  return (
    <section className="stack">
      <div><button type="button" className="btn primary" onClick={() => setPanel({ kind: "add" })}>Add user</button></div>
      {done ? <p className="check" role="status">{done}</p> : null}
      {!data.users.length ? <div className="card state"><strong>No users yet.</strong></div> : null}
      <div className="table-wrap card">
        <table className="table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {data.users.map((user) => (
              <tr key={user.id}>
                <td><strong>{user.name}</strong><div className="muted">{user.title}</div></td>
                <td>{user.email}</td>
                <td>{user.roleName}</td>
                <td><Pill tone={user.active ? "good" : "bad"}>{user.active ? "Active" : "Disabled"}</Pill></td>
                <td>
                  {user.manageable ? (
                    <div className="row-actions">
                      <button type="button" className="btn small" onClick={() => setPanel({ kind: "edit", id: user.id })}>Edit</button>
                      <button type="button" className="btn small" onClick={() => setPanel({ kind: "password", id: user.id })}>Reset password</button>
                      {user.canDisable ? <button type="button" className="btn small danger" onClick={() => setPanel({ kind: "status", id: user.id })}>Disable</button> : null}
                      {!user.active ? <button type="button" className="btn small" onClick={() => setPanel({ kind: "status", id: user.id })}>Enable</button> : null}
                    </div>
                  ) : <span className="muted">Has more access than you</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {panel?.kind === "add" ? <AddUser data={data} onClose={close} onDone={finished} /> : null}
      {target && panel?.kind === "edit" ? <EditUser data={data} user={target} onClose={close} onDone={finished} /> : null}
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
            {data.roles.filter((entry) => entry.assignable).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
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

function EditUser({ data, user, onClose, onDone }: PanelProps & { data: AccessUsers; user: ManagedUser }) {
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
    <Drawer title="Edit user" onClose={onClose}>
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
            <Field label="WhatsApp number, with country code"><input type="tel" value={phone} placeholder="+974 5551 2345" autoComplete="off" onChange={(event) => { setPhone(event.target.value); setAgreed(false) }} /></Field>
            <label className="permission">
              <span>Employee has agreed to receive WhatsApp messages</span>
              <input type="checkbox" checked={agreed} disabled={!phone.trim()} onChange={(event) => setAgreed(event.target.checked)} />
            </label>
            {user.whatsappConsent && agreed && !numberChanged ? <p className="muted">Recorded by {user.whatsappConsent.by} on {formatWhen(user.whatsappConsent.at)}.</p> : null}
            {user.whatsappConsent && numberChanged ? <p className="muted">A new number needs the agreement ticked again.</p> : null}
          </fieldset>
        ) : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>Save user</button>
      </form>
    </Drawer>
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

// ---- activity ----

function Activity() {
  const { data, loadError, reload } = useResource<{ entries: AuditEntry[] }>("/access/activity")
  if (!data) return <PagePending error={loadError} retry={reload} />
  if (!data.entries.length) return <div className="card state"><strong>No changes to users or roles yet.</strong></div>
  return (
    <div className="table-wrap card">
      <table className="table">
        <thead><tr><th>When</th><th>Who</th><th>Change</th><th>On</th><th>Old value</th><th>New value</th></tr></thead>
        <tbody>
          {data.entries.map((entry) => (
            <tr key={entry.id}>
              <td>{formatWhen(entry.at)}</td>
              <td>{entry.actor}</td>
              <td>{entry.action}</td>
              <td>{entry.target}</td>
              <td>{entry.oldValue || "—"}</td>
              <td>{entry.newValue || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
