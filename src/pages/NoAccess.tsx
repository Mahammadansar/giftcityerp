import { Link } from "react-router-dom"
import { homeFor, homeKind } from "../shared/navigation.ts"
import { useUser } from "../store.tsx"

/** For a page the person may not open, or a role that has not been given anything yet. */
export function NoAccess() {
  const { user, logout } = useUser()
  const home = homeKind(user)
  return (
    <div className="page">
      <div className="card state" role="alert">
        <strong>{home ? "You do not have access to that page." : "Your role has no screens yet."}</strong>
        <p>Ask the person who manages roles if “{user.roleName}” should have it.</p>
        {home
          ? <Link className="btn primary" to={homeFor(user)}>Go to your home page</Link>
          : <button type="button" className="btn primary" onClick={() => void logout()}>Sign out</button>}
      </div>
    </div>
  )
}
