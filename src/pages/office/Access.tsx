// The Access page: People (users and roles), the activity log, and WhatsApp. Each part shows only for the
// permissions the server checks behind it; see accessSections.
import { useSearchParams } from "react-router-dom"
import { accessSections, accessView, type AccessView } from "../../shared/navigation.ts"
import { useUser } from "../../store.tsx"
import { Chip } from "../../components/ui.tsx"
import { Activity } from "./access/Activity.tsx"
import { Roles } from "./access/Roles.tsx"
import { Users } from "./access/Users.tsx"
import { WhatsApp, WhatsAppLabel } from "./access/WhatsApp.tsx"

const VIEW_LABELS: Record<AccessView, string> = { users: "Users", roles: "Roles", activity: "Activity log", whatsapp: "WhatsApp" }

/** One line on what this person can do here, naming only what they may open. */
function subtitle(views: AccessView[]) {
  if (views.length === 1 && views[0] === "whatsapp") return "Link the company's WhatsApp number and choose who hears about each stage."
  const parts = [
    ...(views.includes("users") ? ["who can sign in"] : []),
    ...(views.includes("roles") ? ["what each role may do"] : []),
    ...(views.includes("whatsapp") ? ["who hears about each stage on WhatsApp"] : []),
  ]
  const joined = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "")
  return `${joined[0]!.toUpperCase()}${joined.slice(1)}.${views.includes("activity") ? " The activity log records each change." : ""}`
}

export function Access() {
  const { user } = useUser()
  const [params, setParams] = useSearchParams()
  const sections = accessSections(user)
  const view = accessView(user, params.get("tab"))
  // The route guard only lets someone in who has at least one view.
  if (!view) return null
  const section = sections.find((entry) => entry.views.includes(view))!
  const open = (next: AccessView) => setParams({ tab: next }, { replace: true })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Access</h1>
          <p className="sub">{subtitle(sections.flatMap((entry) => entry.views))}</p>
        </div>
      </header>
      {sections.length > 1 ? (
        <div className="chips" role="group" aria-label="Section">
          {sections.map((entry) => (
            <Chip key={entry.id} on={entry.id === section.id} onClick={() => open(entry.views[0]!)}>
              {entry.id === "whatsapp" ? <WhatsAppLabel /> : entry.label}
            </Chip>
          ))}
        </div>
      ) : null}
      {section.views.length > 1 ? (
        <div className="chips sub-tabs" role="group" aria-label={section.label}>
          {section.views.map((entry) => <Chip key={entry} on={entry === view} onClick={() => open(entry)}>{VIEW_LABELS[entry]}</Chip>)}
        </div>
      ) : null}
      {view === "roles" ? <Roles /> : view === "users" ? <Users /> : view === "whatsapp" ? <WhatsApp /> : <Activity />}
    </div>
  )
}
