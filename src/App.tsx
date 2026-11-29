import { Navigate, Route, Routes } from "react-router-dom"
import { Shell } from "./components/Shell.tsx"
import { homeFor } from "./domain.ts"
import { Login } from "./pages/Login.tsx"
import { Customers } from "./pages/office/Customers.tsx"
import { OfficeDashboard } from "./pages/office/Dashboard.tsx"
import { OrderDetail } from "./pages/office/OrderDetail.tsx"
import { Orders } from "./pages/office/Orders.tsx"
import { Payments } from "./pages/office/Payments.tsx"
import { Quotations } from "./pages/office/Quotations.tsx"
import { Alerts } from "./pages/office/Alerts.tsx"
import { Expenses } from "./pages/office/Expenses.tsx"
import { Purchases } from "./pages/office/Purchases.tsx"
import { Reports } from "./pages/office/Reports.tsx"
import { Stock } from "./pages/office/Stock.tsx"
import { Tasks } from "./pages/office/Tasks.tsx"
import { PortalHome } from "./pages/portal/Home.tsx"
import { PortalOrder } from "./pages/portal/Order.tsx"
import { Board } from "./pages/production/Board.tsx"
import { ProductionDashboard } from "./pages/production/Dashboard.tsx"
import { Deliveries } from "./pages/production/Deliveries.tsx"
import { WorkOrder } from "./pages/production/WorkOrder.tsx"
import { useDesk } from "./store.tsx"

export default function App() {
  const { ready, user } = useDesk()
  if (!ready) {
    return (
      <div className="load-screen">
        <strong>Gift City</strong>
        <p>Opening the books…</p>
      </div>
    )
  }
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={homeFor(user)} replace /> : <Login />} />
      <Route path="/office" element={user ? <Shell portal="office" /> : <Navigate to="/login" replace />}>
        <Route index element={<OfficeHome />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="quotations" element={<Quotations />} />
        <Route path="customers" element={<Customers />} />
        <Route path="payments" element={<Payments />} />
        <Route path="stock" element={<Stock />} />
        <Route path="purchases" element={<Purchases />} />
        <Route path="expenses" element={<Expenses />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="reports" element={<Reports />} />
        <Route path="alerts" element={<Alerts />} />
      </Route>
      <Route path="/portal" element={user ? <Shell portal="customer" /> : <Navigate to="/login" replace />}>
        <Route index element={<PortalHome />} />
        <Route path="orders/:id" element={<PortalOrder />} />
      </Route>
      <Route path="/production" element={user ? <Shell portal="production" /> : <Navigate to="/login" replace />}>
        <Route index element={<ProductionHome />} />
        <Route path="board" element={<Board />} />
        <Route path="orders/:id" element={<WorkOrder />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="deliveries" element={<Deliveries />} />
      </Route>
      <Route path="*" element={<Navigate to={user ? homeFor(user) : "/login"} replace />} />
    </Routes>
  )
}

function OfficeHome() {
  const { user } = useDesk()
  if (user?.role === "store_manager") return <Navigate to="/office/stock" replace />
  return <OfficeDashboard />
}

function ProductionHome() {
  const { user } = useDesk()
  if (user?.role === "delivery") return <Navigate to="/production/deliveries" replace />
  return <ProductionDashboard />
}
