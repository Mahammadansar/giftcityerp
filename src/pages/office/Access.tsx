// Roles, users, and the log of changes to both.
import { useSearchParams } from "react-router-dom"
import { accessSections, accessView } from "../../shared/navigation.ts"
import { useUser } from "../../store.tsx"
import { Chip } from "../../components/ui.tsx"
import { Activity } from "./access/Activity.tsx"
import { Roles } from "./access/Roles.tsx"
import { Users } from "./access/Users.tsx"
import { WhatsApp, WhatsAppLabel } from "./access/WhatsApp.tsx"

const LABELS = { roles: "Roles", users: "Users", activity: "Activity", whatsapp: "WhatsApp" }

export function Access() {
  const { user } = useUser()
  const [params, setParams] = useSearchParams()
  const views = accessSections(user).flatMap((section) => section.views)
  const current = accessView(user, params.get("tab"))
  // The route guard only lets someone in who has at least one view.
  if (!current) return null

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Access</h1>
          <p className="sub">Who can sign in, what each role may do, and who hears about each stage on WhatsApp.</p>
        </div>
      </header>
      <div className="chips" role="group" aria-label="Section">
        {views.map((view) => <Chip key={view} on={view === current} onClick={() => setParams({ tab: view }, { replace: true })}>{view === "whatsapp" ? <WhatsAppLabel /> : LABELS[view]}</Chip>)}
      </div>
      {current === "roles" ? <Roles /> : current === "users" ? <Users /> : current === "whatsapp" ? <WhatsApp /> : <Activity />}
    </div>
  )
}
