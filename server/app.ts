import express, { type ErrorRequestHandler } from "express"
import { accessRoutes } from "./access.ts"
import { attendanceRoutes } from "./attendance.ts"
import { checkInRoutes } from "./check-in.ts"
import { customerRoutes } from "./customers.ts"
import { quotationRoutes } from "./quotations.ts"
import { authRoutes, currentData, currentUser, requireAuth, requirePermission } from "./auth.ts"
import { sampleAttendance } from "./data/attendance.ts"
import { record } from "./data/audit.ts"
import { restoreSample } from "./data/samples.ts"
import { orderRoutes } from "./orders.ts"
import { paymentRoutes } from "./payments.ts"
import { platformRoutes } from "./platform.ts"
import { profileRoutes } from "./profile.ts"
import { settingsRoutes } from "./settings.ts"
import { dashboardRoutes } from "./dashboard-routes.ts"
import { materialRequestRoutes } from "./material-requests.ts"
import { requiredMaterialRoutes } from "./required-materials.ts"
import { stockRoutes } from "./stock.ts"
import { Problem } from "./validate.ts"

export const app = express()
app.disable("x-powered-by")
// A host such as Render ends HTTPS at one proxy in front. This gives the real caller and whether it used HTTPS.
app.set("trust proxy", 1)
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store")
  next()
})

// Login is the one open route. logout and me carry their own requireAuth.
app.use("/api/auth", express.json({ limit: "10kb" }), authRoutes)

// Platform administrators have their own accounts and sessions.
app.use("/api/platform", platformRoutes, (_req, res) => {
  res.status(404).json({ error: "No such route." })
})

// The attendance app has its own sign-in and session. The office's cookie opens nothing here, nor the reverse.
app.use("/api/check-in", checkInRoutes, (_req, res) => {
  res.status(404).json({ error: "No such route." })
})

// Everything below needs a company session. New routes belong after this line, with a requirePermission where roles differ.
app.use("/api", requireAuth)

// Open to everyone signed in, and only ever about the person the session belongs to.
app.use("/api/profile", profileRoutes)
// Open to everyone signed in. The route sends each person only what their permissions allow.
app.use("/api/orders", orderRoutes)
app.use("/api/settings", requirePermission("settings.manage", "Only the owner or admin can manage company settings."), settingsRoutes)
app.use("/api/access", accessRoutes)
// Each customer route asks for its own permission.
app.use("/api/customers", customerRoutes)
// Opening needs quotations.view and prices.view; each change asks for its own permission.
app.use("/api/quotations", quotationRoutes)
// Each stock route asks for its own permission.
app.use("/api/stock", stockRoutes)
app.use("/api/dashboard", dashboardRoutes)
app.use("/api/required-materials", requiredMaterialRoutes)
// The office screen. Staff only, and each route asks for its own permission.
app.use("/api/attendance", attendanceRoutes)
app.use("/api/material-requests", materialRequestRoutes)
// A read-only overview. Payments are recorded and voided under their order.
app.use("/api/payments", requirePermission("payments.view", "Your role cannot open the payments page."), paymentRoutes)

// Restores the signed-in user's company, and only if it is a sample company.
app.post("/api/db/reset", requirePermission("system.reset", "Only the owner or admin can restore the sample data."), async (_req, res) => {
  const data = currentData(res)
  if (!(await restoreSample(data.tenantId))) {
    res.status(403).json({ error: "Only a sample company can be restored." })
    return
  }
  // A demo must still check people in afterwards: a restore takes the time zone and the open phone setups with it.
  if (process.env.DEMO_MODE === "1") await sampleAttendance(data)
  // The log outlives a restore, and says that roles and users went back to the start.
  await record(data, currentUser(res), { action: "Restored sample data", target: "Users, roles, permissions, and records" })
  res.json({ ok: true })
})

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "No such route." })
})

const onError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }
  if (error instanceof Problem) {
    res.status(error.status).json({ error: error.message })
    return
  }
  const status = Number((error as { status?: number }).status) || 500
  if (status >= 500) console.error(error)
  const message = status === 413 ? "That upload is too large." : status >= 500 ? "The server could not do that. Try again." : "That request could not be read. Check that it is valid JSON."
  res.status(status).json({ error: message })
}
app.use(onError)
