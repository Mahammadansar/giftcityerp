// Roles: what each role may do.
import { useState } from "react"
import type { PermissionKey, Scope } from "../../../shared/permissions.ts"
import type { AccessRoles, PermissionRow } from "../../../shared/api.ts"
import { useResource, useSave } from "../../../useResource.ts"
import { Chip, Drawer, Field, PagePending } from "../../../components/ui.tsx"

export function Roles() {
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

