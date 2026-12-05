// Roles, users, and the log of changes to both.
import { useSearchParams } from "react-router-dom"
import { can } from "../../shared/permissions.ts"
import { useUser } from "../../store.tsx"
import { Chip } from "../../components/ui.tsx"
import { Activity } from "./access/Activity.tsx"
import { Roles } from "./access/Roles.tsx"
import { Users } from "./access/Users.tsx"
import { WhatsApp, WhatsAppLabel } from "./access/WhatsApp.tsx"

const TABS = [
  { id: "roles", label: "Roles", allowed: ["roles.manage"] },
  { id: "users", label: "Users", allowed: ["users.manage"] },
  { id: "activity", label: "Activity", allowed: ["users.manage", "roles.manage"] },
  { id: "whatsapp", label: "WhatsApp", allowed: ["whatsapp.manage"] },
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
          <p className="sub">Who can sign in, what each role may do, and who hears about each stage on WhatsApp.</p>
        </div>
      </header>
      <div className="chips" role="group" aria-label="Section">
        {tabs.map((tab) => <Chip key={tab.id} on={tab.id === current.id} onClick={() => setParams({ tab: tab.id }, { replace: true })}>{tab.id === "whatsapp" ? <WhatsAppLabel /> : tab.label}</Chip>)}
      </div>
      {current.id === "roles" ? <Roles /> : current.id === "users" ? <Users /> : current.id === "whatsapp" ? <WhatsApp /> : <Activity />}
    </div>
  )
}
