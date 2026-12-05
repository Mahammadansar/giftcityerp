import { useEffect, useState } from "react"
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom"
import { canOpen, menuFor, PROFILE } from "../shared/navigation.ts"
import { can } from "../shared/permissions.ts"
import { useDesk } from "../store.tsx"
import { Mark } from "./ui.tsx"

export function Shell() {
  const desk = useDesk()
  const navigate = useNavigate()
  const location = useLocation()
  // The page the menu was opened on, so moving to another page closes it.
  const [openOn, setOpenOn] = useState("")
  const [query, setQuery] = useState("")

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  if (!desk.user || !desk.company) return null
  const { user, company } = desk
  // The one gate for every page: a link to something outside the person's permissions ends here.
  if (!canOpen(user, location.pathname)) return <Navigate to="/no-access" replace />
  const open = openOn === location.pathname

  return (
    <div className="app-shell">
      <a className="skip" href="#content">Skip to content</a>
      <aside className={open ? "sidebar open" : "sidebar"}>
        <div className="side-brand">
          <Mark />
          <div>
            <strong>{company.name}</strong>
            <span>{user.roleName}</span>
          </div>
        </div>
        <nav className="side-nav">
          {menuFor(user).map((link) => (
            <NavLink key={link.path} to={link.path} onClick={() => setOpenOn("")} className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}>
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div>{company.address}</div>
          {company.isSample && can(user, "system.reset") && (
            <button
              type="button"
              className="btn ghost small"
              style={{ marginTop: 12, color: "#f4efe6" }}
              onClick={() => {
                if (window.confirm("Restore the sample company? Orders added on this server will be replaced.")) {
                  void desk.resetDemo()
                }
              }}
            >
              Restore sample books
            </button>
          )}
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <button type="button" className="btn small menu-btn" onClick={() => setOpenOn(open ? "" : location.pathname)}>Menu</button>
          <strong>{company.name}</strong>
          {canOpen(user, "/office/orders") ? (
            <form
              className="top-search"
              onSubmit={(event) => {
                event.preventDefault()
                navigate(`/office/orders?q=${encodeURIComponent(query)}`)
              }}
            >
              <input className="search" placeholder="Search orders or customers" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search orders" />
            </form>
          ) : null}
          <Link className="user-chip" to={PROFILE} title="Your profile">
            <strong>{user.name}</strong>
            <span>{user.title}</span>
            <span className="live">Live shared books</span>
          </Link>
          <Link className="btn small" to={PROFILE}>Profile</Link>
          <button type="button" className="btn small" onClick={() => void desk.logout()}>Sign out</button>
        </header>
        {desk.notice ? <div className="page" style={{ paddingBottom: 0 }}><p className="banner">{desk.notice} <button type="button" className="btn small" onClick={desk.dismissNotice}>Dismiss</button></p></div> : null}
        <main id="content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
