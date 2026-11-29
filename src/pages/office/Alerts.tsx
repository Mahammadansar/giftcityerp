import { Link } from "react-router-dom"
import { notices } from "../../domain.ts"
import { useBooks } from "../../store.tsx"
import { Pill } from "../../components/ui.tsx"

export function Alerts() {
  const { db } = useBooks()
  const rows = notices(db)
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Alerts</h1>
          <p className="sub">Late jobs, artwork still with the customer, and materials under the reorder line. These refresh from the books. They are not a separate inbox.</p>
        </div>
      </header>
      <div className="stack">
        {rows.map((row) => (
          <Link key={row.id} className="card" to={row.href}>
            <Pill tone={row.tone}>{row.tone === "bad" ? "Act" : "Watch"}</Pill>
            <h2 style={{ marginTop: 8 }}>{row.title}</h2>
            <p className="muted">{row.detail}</p>
          </Link>
        ))}
        {!rows.length ? <p className="empty">Nothing needs attention.</p> : null}
      </div>
    </div>
  )
}
