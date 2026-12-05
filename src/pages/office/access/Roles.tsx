// Roles: what each role may do. The role being edited is kept in the address as ?role=.
import { useEffect, useRef, useState } from "react"
import { useBlocker, useSearchParams } from "react-router-dom"
import type { PermissionKey, Scope } from "../../../shared/permissions.ts"
import type { AccessRoles, PermissionRow } from "../../../shared/api.ts"
import { useResource, useSave } from "../../../useResource.ts"
import { Drawer, Field, PagePending, Pill } from "../../../components/ui.tsx"

type Role = AccessRoles["roles"][number]

/** The permissions a role of this kind can hold. */
const rowsFor = (role: Pick<Role, "kind">, permissions: PermissionRow[]) => permissions.filter((row) => (role.kind === "customer" ? row.customer : !row.customerOnly))
const countOn = (rows: PermissionRow[], value: (key: PermissionKey) => Scope | false) => rows.filter((row) => value(row.key)).length

export function Roles() {
  const { data, loadError, reload } = useResource<AccessRoles>("/access/roles")
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  if (!data) return <PagePending error={loadError} retry={reload} />
  const role = data.roles.find((entry) => entry.id === params.get("role")) ?? data.roles[0]
  const pick = (id: string) => {
    const next = new URLSearchParams(params)
    next.set("role", id)
    setParams(next, { replace: true })
  }
  const summary = (entry: Role) => {
    const rows = rowsFor(entry, data.permissions)
    return `${countOn(rows, (key) => entry.grants[key] ?? false)} of ${rows.length} on`
  }

  return (
    <section className="roles-layout">
      <nav className="role-list card" aria-label="Roles">
        <ul>
          {data.roles.map((entry) => (
            <li key={entry.id}>
              <button type="button" className={entry.id === role?.id ? "on" : ""} aria-current={entry.id === role?.id ? "true" : undefined} onClick={() => pick(entry.id)}>
                <strong>{entry.name}</strong>
                <span className="muted">{summary(entry)}</span>
                {entry.kind === "customer" ? <Pill tone="info">Customer</Pill> : <Pill tone="neutral">Staff</Pill>}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn" onClick={() => setAdding(true)}>New role</button>
      </nav>
      <div className="role-pick">
        <Field label="Role">
          <select value={role?.id ?? ""} onChange={(event) => pick(event.target.value)}>
            {data.roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.kind === "customer" ? "customer" : "staff"}, {summary(entry)})</option>)}
          </select>
        </Field>
        <button type="button" className="btn" onClick={() => setAdding(true)}>New role</button>
      </div>
      {/* A new key per role, so one role's unsaved ticks never carry to another. */}
      {role ? <RoleForm key={role.id} role={role} permissions={data.permissions} onSaved={reload} /> : <div className="card state"><strong>No roles yet.</strong></div>}
      {adding ? <NewRole onClose={() => setAdding(false)} onSaved={async (id) => { await reload(); pick(id) }} /> : null}
    </section>
  )
}

function RoleForm({ role, permissions, onSaved }: { role: Role; permissions: PermissionRow[]; onSaved: () => Promise<void> }) {
  const { busy, error, save } = useSave()
  // Only what has been changed here. Everything else follows the saved role.
  const [name, setName] = useState<string | null>(null)
  const [edits, setEdits] = useState<Partial<Record<PermissionKey, Scope | false>>>({})
  const [saved, setSaved] = useState(false)
  const [find, setFind] = useState("")
  const [onlyOn, setOnlyOn] = useState(false)
  const [open, setOpen] = useState<string[]>([])
  const rows = rowsFor(role, permissions)
  const value = (key: PermissionKey) => edits[key] ?? role.grants[key] ?? false
  const dirty = (name !== null && name !== role.name) || Object.entries(edits).some(([key, choice]) => choice !== (role.grants[key as PermissionKey] ?? false))
  const query = find.trim().toLowerCase()
  const narrowing = Boolean(query) || onlyOn
  const shown = rows.filter((row) => (!query || row.label.toLowerCase().includes(query) || row.group.toLowerCase().includes(query)) && (!onlyOn || value(row.key)))
  const groups = [...new Set(rows.map((row) => row.group))]

  function choose(key: PermissionKey, choice: Scope | false) {
    setSaved(false)
    setEdits((current) => ({ ...current, [key]: choice }))
  }
  // Anything that leaves this role with unsaved changes asks first: picking another role, another tab or
  // section, another page, or the browser's back button. Reloading or closing the tab is not caught.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search))
  const blocked = blocker.state === "blocked"
  const keep = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (blocked) keep.current?.focus()
  }, [blocked])
  const toggle = (group: string) => setOpen((current) => (current.includes(group) ? current.filter((entry) => entry !== group) : [...current, group]))

  return (
    <form
      className="card stack role-form"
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
      <div className="filters">
        <input type="search" className="search" placeholder="Find a permission" aria-label="Find a permission" value={find} onChange={(event) => setFind(event.target.value)} />
        <label className="inline-check"><input type="checkbox" checked={onlyOn} onChange={(event) => setOnlyOn(event.target.checked)} /> Show only what’s on</label>
        <span className="muted">{countOn(rows, value)} of {rows.length} on</span>
      </div>
      {narrowing && !shown.length ? (
        <p className="muted">{onlyOn && !query ? "Nothing is on for this role yet." : "No permission matches."}</p>
      ) : null}
      {groups.map((group) => {
        const inGroup = rows.filter((row) => row.group === group)
        const visible = shown.filter((row) => row.group === group)
        if (narrowing && !visible.length) return null
        const expanded = narrowing || open.includes(group)
        const id = `group-${group.replace(/\W+/g, "-").toLowerCase()}`
        return (
          <fieldset key={group} className="permissions">
            <legend>
              <button type="button" className="group-toggle" aria-expanded={expanded} aria-controls={id} disabled={narrowing} onClick={() => toggle(group)}>
                <span aria-hidden="true">{expanded ? "▾" : "▸"}</span> {group}
                <span className="muted"> · {countOn(inGroup, value)} of {inGroup.length} on</span>
              </button>
            </legend>
            {expanded ? (
              <div id={id} className="permission-rows">
                {visible.map((row) =>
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
              </div>
            ) : null}
          </fieldset>
        )
      })}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {saved ? <p className="check" role="status">Saved. People with this role see the change when their screen reloads.</p> : null}
      {blocked ? (
        <div className="save-bar warn" role="alertdialog" aria-label="Discard changes?">
          <strong>Discard changes to {role.name}?</strong>
          <span className="muted">They have not been saved.</span>
          <div className="row-actions">
            <button type="button" className="btn danger" onClick={() => blocker.proceed?.()}>Discard changes</button>
            <button ref={keep} type="button" className="btn primary" onClick={() => blocker.reset?.()}>Keep editing</button>
          </div>
        </div>
      ) : (
        <div className={dirty ? "save-bar" : "row-actions"} role={dirty ? "region" : undefined} aria-label={dirty ? "Unsaved changes" : undefined}>
          {dirty ? <strong>Unsaved changes</strong> : null}
          <div className="row-actions">
            <button type="submit" className="btn primary" disabled={busy || !dirty}>{busy ? "Saving…" : "Save role"}</button>
            <button type="button" className="btn" disabled={busy || !dirty} onClick={() => { setEdits({}); setName(null) }}>Undo changes</button>
          </div>
        </div>
      )}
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

