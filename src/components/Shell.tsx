import { useEffect, useState } from "react"
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom"
import { canBuy, canExpense, canOffice, canProduction, canReport, canStock, COMPANY, homeFor, notices } from "../domain.ts"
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

  if (!desk.user) return null
  const user = desk.user
  if (portal === "office" && !canOffice(user.role)) return <Navigate to={homeFor(user)} replace />
  if (portal === "production" && !canProduction(user.role)) return <Navigate to={homeFor(user)} replace />
  if (portal === "customer" && user.role !== "customer") return <Navigate to={homeFor(user)} replace />

  const alertCount = desk.db ? notices(desk.db).length : 0
  const officeLinks = user.role === "store_manager"
    ? [
        { to: "/office/stock", label: "Stock", end: true, show: true },
        { to: "/office/purchases", label: "Purchases", end: false, show: true },
        { to: "/office/tasks", label: "Tasks", end: false, show: true },
        { to: "/office/alerts", label: `Alerts (${alertCount})`, end: false, show: true },
      ]
    : [
        { to: "/office", label: "Dashboard", end: true, show: true },
        { to: "/office/orders", label: "Orders", end: false, show: true },
        { to: "/office/quotations", label: "Quotations", end: false, show: user.role !== "accountant" },
        { to: "/office/customers", label: "Customers", end: false, show: true },
        { to: "/office/payments", label: "Payments", end: false, show: user.role !== "sales_executive" },
        { to: "/office/stock", label: "Stock", end: false, show: canStock(user.role) },
        { to: "/office/purchases", label: "Purchases", end: false, show: canBuy(user.role) },
        { to: "/office/expenses", label: "Expenses", end: false, show: canExpense(user.role) },
        { to: "/office/tasks", label: "Tasks", end: false, show: true },
        { to: "/office/reports", label: "Reports", end: false, show: canReport(user.role) },
        { to: "/office/alerts", label: `Alerts (${alertCount})`, end: false, show: true },
      ]
  const productionLinks = user.role === "delivery"
    ? [
        { to: "/production/deliveries", label: "Deliveries", end: true, show: true },
        { to: "/production/tasks", label: "Tasks", end: false, show: true },
      ]
    : [
        { to: "/production", label: "Floor", end: true, show: true },
        { to: "/production/board", label: "Workflow", end: false, show: true },
        { to: "/production/tasks", label: "Tasks", end: false, show: true },
        { to: "/production/deliveries", label: "Deliveries", end: false, show: user.role !== "designer" && user.role !== "production_staff" },
      ]
  const customerLinks = [{ to: "/portal", label: "Your orders", end: true, show: true }]
  const links = portal === "office" ? officeLinks : portal === "production" ? productionLinks : customerLinks
  const portalName = portal === "office" ? "Office" : portal === "production" ? "Production" : "Customer"

  return (
    <div className="app-shell">
      <a className="skip" href="#content">Skip to content</a>
      <aside className={open ? "sidebar open" : "sidebar"}>
        <div className="side-brand">
          <Mark />
          <div>
            <strong>{COMPANY.name}</strong>
            <span>{portalName}</span>
          </div>
        </div>
        <nav className="side-nav">
          {links.filter((link) => link.show).map((link) => (
            <NavLink key={link.to} to={link.to} end={link.end} className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}>
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div>{COMPANY.address}</div>
          {(user.role === "ceo" || user.role === "admin") && (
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
          {canOffice(user.role) && canProduction(user.role) ? (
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
            <span className={desk.mode === "shared" ? "live" : "live local"}>{desk.mode === "shared" ? "Live shared books" : "This browser only"}</span>
          </div>
          <button type="button" className="btn small" onClick={desk.logout}>Sign out</button>
        </header>
        {desk.notice ? <div className="page" style={{ paddingBottom: 0 }}><p className="banner">{desk.notice} <button type="button" className="btn small" onClick={desk.dismissNotice}>Dismiss</button></p></div> : null}
        <main id="content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
