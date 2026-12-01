import express, { type ErrorRequestHandler } from "express"
import { canManage, canOpenPayments } from "../src/shared/permissions.ts"
import { authRoutes, currentData, requireAuth, requireRole } from "./auth.ts"
import { restoreSample } from "./data/samples.ts"
import { orderRoutes } from "./orders.ts"
import { paymentRoutes } from "./payments.ts"
import { settingsRoutes } from "./settings.ts"
import { Problem } from "./validate.ts"

export const app = express()
app.disable("x-powered-by")
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store")
  next()
})

// Login is the one open route. logout and me carry their own requireAuth.
app.use("/api/auth", express.json({ limit: "10kb" }), authRoutes)

// Everything below needs a session. New routes belong after this line, with a requireRole where roles differ.
app.use("/api", requireAuth)

app.use("/api/orders", orderRoutes)
app.use("/api/settings", requireRole(canManage, "Only the owner or admin can manage company settings."), settingsRoutes)
// A read-only overview. Payments are recorded and voided under their order.
app.use("/api/payments", requireRole(canOpenPayments, "Your role cannot open the payments page."), paymentRoutes)

// Restores the signed-in user's company, and only if it is a sample company.
app.post("/api/db/reset", requireRole(canManage, "Only the owner or admin can restore the sample data."), async (_req, res) => {
  if (!(await restoreSample(currentData(res).tenantId))) {
    res.status(403).json({ error: "Only a sample company can be restored." })
    return
  }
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
