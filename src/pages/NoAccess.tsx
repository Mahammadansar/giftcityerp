import { Navigate } from "react-router-dom"
import { homeFor } from "../shared/permissions.ts"
import { useDesk } from "../store.tsx"

/** For a role that has not been given any screen yet. */
export function NoAccess() {
  const { user, logout } = useDesk()
  if (!user) return null
  if (homeFor(user) !== "/no-access") return <Navigate to={homeFor(user)} replace />
  return (
    <div className="page">
      <div className="card state">
        <strong>Your role has no screens yet.</strong>
        <p>Ask the person who manages roles to give “{user.roleName}” access.</p>
        <button type="button" className="btn primary" onClick={() => void logout()}>Sign out</button>
      </div>
    </div>
  )
}
