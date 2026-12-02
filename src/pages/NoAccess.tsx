import { Link } from "react-router-dom"
import { landingFor } from "../shared/navigation.ts"
import { useUser } from "../store.tsx"

/** For a page the person may not open, or a role that has not been given anything yet. */
export function NoAccess() {
  const { user, logout } = useUser()
  const landing = landingFor(user)
  const empty = landing === "/no-access"
  return (
    <div className="page">
      <div className="card state" role="alert">
        <strong>{empty ? "Your role has no screens yet." : "You do not have access to that page."}</strong>
        <p>Ask the person who manages roles if “{user.roleName}” should have it.</p>
        {empty
          ? <button type="button" className="btn primary" onClick={() => void logout()}>Sign out</button>
          : <Link className="btn primary" to={landing}>Go to your first page</Link>}
      </div>
    </div>
  )
}
