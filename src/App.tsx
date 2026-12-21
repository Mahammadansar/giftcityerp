import { Navigate, Route, Routes } from "react-router-dom"
import { useBranding } from "./branding.ts"
import { Shell } from "./components/Shell.tsx"
import { canOpen, landingFor } from "./shared/navigation.ts"
import { Login } from "./pages/Login.tsx"
import { NoAccess } from "./pages/NoAccess.tsx"
import { Dashboard } from "./pages/Dashboard.tsx"
import { Profile } from "./pages/Profile.tsx"
import { CheckIn } from "./pages/attendance/CheckIn.tsx"
import { Attendance } from "./pages/office/Attendance.tsx"
import { Access } from "./pages/office/Access.tsx"
import { CustomerPage, Customers } from "./pages/office/Customers.tsx"
import { QuotationPage, Quotations } from "./pages/office/Quotations.tsx"
import { OrderDetail } from "./pages/office/OrderDetail.tsx"
import { Orders } from "./pages/office/Orders.tsx"
import { Payments } from "./pages/office/Payments.tsx"
import { Stock } from "./pages/office/Stock.tsx"
import { PortalOrder } from "./pages/portal/Order.tsx"
import { Deliveries } from "./pages/production/Deliveries.tsx"
import { RequiredMaterials } from "./pages/production/RequiredMaterials.tsx"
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
      <Route path="/login" element={user ? <Navigate to={landingFor(user)} replace /> : <Login />} />
      {/* Outside the shell: a phone page with no office menu. Signing in here stays here. */}
      <Route path="/attendance" element={user ? <CheckIn /> : <Login attendance />} />
      {/* The shell checks the permission for every page inside it. */}
      <Route element={user ? <Shell /> : <Navigate to="/login" replace />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/office" element={<Navigate to="/office/orders" replace />} />
        <Route path="/office/orders" element={<Orders base="/office" />} />
        <Route path="/office/orders/:id" element={<OrderDetail />} />
        <Route path="/office/customers" element={<Customers />} />
        <Route path="/office/customers/:id" element={<CustomerPage />} />
        <Route path="/office/quotations" element={<Quotations />} />
        <Route path="/office/quotations/:id" element={<QuotationPage />} />
        <Route path="/office/payments" element={<Payments />} />
        <Route path="/office/stock" element={<Stock />} />
        <Route path="/office/access" element={<Access />} />
        <Route path="/office/attendance" element={<Attendance />} />
        <Route path="/production" element={<ProductionIndex />} />
        <Route path="/production/orders" element={<Orders base="/production" />} />
        <Route path="/production/orders/:id" element={<WorkOrder />} />
        <Route path="/production/materials" element={<RequiredMaterials />} />
        <Route path="/production/deliveries" element={<Deliveries />} />
        <Route path="/portal" element={<Orders base="/portal" />} />
        <Route path="/portal/orders/:id" element={<PortalOrder />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/no-access" element={<NoAccess />} />
      </Route>
      <Route path="*" element={<Navigate to={user ? landingFor(user) : "/login"} replace />} />
    </Routes>
  )
}

function ProductionIndex() {
  const { user } = useDesk()
  return <Navigate to={user && canOpen(user, "/production/orders") ? "/production/orders" : "/production/deliveries"} replace />
}
