// The activity log: changes to users, roles and permissions, and Excel imports and exports.
import { useState } from "react"
import { formatWhen } from "../../../domain.ts"
import type { AuditEntry } from "../../../shared/api.ts"
import { activityMatches, type ActivityFilters } from "../../../shared/filters.ts"
import { useResource } from "../../../useResource.ts"
import { Field, PagePending } from "../../../components/ui.tsx"

const NONE: ActivityFilters = { q: "", actor: "" }

export function Activity() {
  const { data, loadError, reload } = useResource<{ entries: AuditEntry[] }>("/access/activity")
  const [filters, setFilters] = useState<ActivityFilters>(NONE)
  if (!data) return <PagePending error={loadError} retry={reload} />
  if (!data.entries.length) {
    return (
      <div className="card state">
        <strong>Nothing in the activity log yet.</strong>
        <span className="muted">Changes to users, roles and permissions, and Excel imports and exports, appear here.</span>
      </div>
    )
  }
  const actors = [...new Set(data.entries.map((entry) => entry.actor))].sort((a, b) => a.localeCompare(b))
  const shown = data.entries.filter((entry) => activityMatches(entry, filters))

  return (
    <section className="stack">
      <p className="muted">Changes to users, roles and permissions, and Excel imports and exports. The latest {data.entries.length.toLocaleString("en-US")} entries, newest first.</p>
      <div className="filters">
        <input type="search" className="search" placeholder="Search who, change or what it was on" aria-label="Search the activity log" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} />
        <Field label="Who">
          <select value={filters.actor} onChange={(event) => setFilters({ ...filters, actor: event.target.value })}>
            <option value="">Anyone</option>
            {actors.map((actor) => <option key={actor} value={actor}>{actor}</option>)}
          </select>
        </Field>
      </div>
      {!shown.length ? (
        <div className="card state">
          <strong>No entries match.</strong>
          <button type="button" className="btn" onClick={() => setFilters(NONE)}>Clear filters</button>
        </div>
      ) : (
        <div className="table-wrap card">
          <table className="table stack-on-phone">
            <thead><tr><th>When</th><th>Who</th><th>Change</th><th>On</th><th>Old value</th><th>New value</th></tr></thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.id}>
                  <td data-label="When">{formatWhen(entry.at)}</td>
                  <td data-label="Who">{entry.actor}</td>
                  <td data-label="Change">{entry.action}</td>
                  <td data-label="On">{entry.target}</td>
                  <td data-label="Old value">{entry.oldValue || "—"}</td>
                  <td data-label="New value">{entry.newValue || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
