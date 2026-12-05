// The log of changes to users and roles, and of Excel imports and exports.
import { formatWhen } from "../../../domain.ts"
import type { AuditEntry } from "../../../shared/api.ts"
import { useResource } from "../../../useResource.ts"
import { PagePending } from "../../../components/ui.tsx"

export function Activity() {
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

