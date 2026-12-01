import { useEffect, useState } from "react"
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom"
import { homeFor } from "../domain.ts"
import { can } from "../shared/permissions.ts"
import { useDesk } from "../store.tsx"
import { Mark } from "./ui.tsx"

export function Shell({ portal }: { portal: "office" | "production" | "customer" }) {
  const desk = useDesk()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")

  useEffect(() => {
    setOpen(false)
    window.scrollTo(0, 0)
  }, [location.pathname])

  if (!desk.user || !desk.company) return null
  const { user, company } = desk
  if (portal === "office" && !can(user, "office.access")) return <Navigate to={homeFor(user)} replace />
  if (portal === "production" && !can(user, "production.access")) return <Navigate to={homeFor(user)} replace />
  if (portal === "customer" && user.kind !== "customer") return <Navigate to={homeFor(user)} replace />

  const links = portal === "office"
    ? [
        { to: "/office/orders", label: "Orders", show: true },
        { to: "/office/payments", label: "Payments", show: can(user, "payments.view") },
        { to: "/office/access", label: "Access", show: can(user, "users.manage") || can(user, "roles.manage") },
      ]
    : portal === "production"
      ? [
          { to: "/production/orders", label: "Orders", show: can(user, "production.orders") },
          { to: "/production/deliveries", label: "Deliveries", show: can(user, "delivery.manage") },
        ]
      : [{ to: "/portal", label: "Your orders", show: true }]
  const portalName = portal === "office" ? "Office" : portal === "production" ? "Production" : "Customer"

  return (
    <div className="app-shell">
      <a className="skip" href="#content">Skip to content</a>
      <aside className={open ? "sidebar open" : "sidebar"}>
        <div className="side-brand">
          <Mark />
          <div>
            <strong>{company.name}</strong>
            <span>{portalName}</span>
          </div>
        </div>
        <nav className="side-nav">
          {links.filter((link) => link.show).map((link) => (
            <NavLink key={link.to} to={link.to} className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}>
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
          <button type="button" className="btn small menu-btn" onClick={() => setOpen((value) => !value)}>Menu</button>
          {can(user, "office.access") && can(user, "production.access") ? (
            <div className="portal-switch">
              <NavLink to="/office" className={portal === "office" ? "on" : ""}>Office</NavLink>
              <NavLink to="/production" className={portal === "production" ? "on" : ""}>Production</NavLink>
            </div>
          ) : <strong>{portalName}</strong>}
          {portal === "office" ? (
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
          <div className="user-chip">
            <strong>{user.name}</strong>
            <span>{user.title}</span>
            <span className="live">Live shared books</span>
          </div>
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
