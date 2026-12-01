import { Navigate, Route, Routes } from "react-router-dom"
import { useBranding } from "./branding.ts"
import { Shell } from "./components/Shell.tsx"
import { can, homeFor } from "./shared/permissions.ts"
import { Login } from "./pages/Login.tsx"
import { NoAccess } from "./pages/NoAccess.tsx"
import { Access } from "./pages/office/Access.tsx"
import { OrderDetail } from "./pages/office/OrderDetail.tsx"
import { Orders } from "./pages/office/Orders.tsx"
import { Payments } from "./pages/office/Payments.tsx"
import { PortalOrder } from "./pages/portal/Order.tsx"
import { Deliveries } from "./pages/production/Deliveries.tsx"
import { WorkOrder } from "./pages/production/WorkOrder.tsx"
import { useDesk } from "./store.tsx"

export default function App() {
  const { ready, user, company } = useDesk()
  useBranding(company)
  if (!ready) {
    return (
      <div className="load-screen">
        <strong>Order Desk</strong>
        <p>Opening the books…</p>
      </div>
    )
  }
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={homeFor(user)} replace /> : <Login />} />
      <Route path="/office" element={user ? <Shell portal="office" /> : <Navigate to="/login" replace />}>
        <Route index element={<Navigate to="orders" replace />} />
        <Route path="orders" element={<Orders base="/office" />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="payments" element={<Payments />} />
        <Route path="access" element={<Access />} />
      </Route>
      <Route path="/production" element={user ? <Shell portal="production" /> : <Navigate to="/login" replace />}>
        <Route index element={<ProductionHome />} />
        <Route path="orders" element={<Orders base="/production" />} />
        <Route path="orders/:id" element={<WorkOrder />} />
        <Route path="deliveries" element={<Deliveries />} />
      </Route>
      <Route path="/portal" element={user ? <Shell portal="customer" /> : <Navigate to="/login" replace />}>
        <Route index element={<Orders base="/portal" />} />
        <Route path="orders/:id" element={<PortalOrder />} />
      </Route>
      <Route path="/no-access" element={user ? <NoAccess /> : <Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to={user ? homeFor(user) : "/login"} replace />} />
    </Routes>
  )
}

function ProductionHome() {
  const { user } = useDesk()
  return <Navigate to={user && !can(user, "production.orders") ? "/production/deliveries" : "/production/orders"} replace />
}
