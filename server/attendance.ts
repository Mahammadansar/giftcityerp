// The office's Attendance screen. Staff only. The attendance app's own routes are in check-in.ts, the rules
// in data/attendance.ts.
import { randomUUID } from "node:crypto"
import express, { Router, type RequestHandler, type Response } from "express"
import type { AttendanceRow, AttendanceRules } from "../src/shared/api.ts"
import { can } from "../src/shared/permissions.ts"
import { currentData, currentUser, requirePermission } from "./auth.ts"
import { record } from "./data/audit.ts"
import {
  addRecord, allowPhone, correctRecord, dayView, loadOffices, loadRules, monthView, peopleView, refusedTries, saveOffice, saveRules, setTracked,
} from "./data/attendance.ts"
import { loadSettings, saveSettings } from "./data/settings.ts"
import { queryValue, sendExport, type Column } from "./excel.ts"
import { readSettings } from "./settings.ts"
import { bool, count, date, fail, object, Problem, required, text } from "./validate.ts"

const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"]

/**
 * Plain HTTP is only for this machine, which browsers also treat as safe. Judged by where the request
 * came from, not by the host name it asks for, which the caller chooses.
 */
export const secureOnly: RequestHandler = (req, res, next) => {
  if (req.secure || LOOPBACK.includes(req.ip ?? "")) return next()
  res.status(403).json({ error: "Attendance works over a secure (https) address only." })
}

export const staffOnly: RequestHandler = (_req, res, next) => {
  if (currentUser(res).kind !== "staff") return void res.status(403).json({ error: "You are not allowed to check in." })
  next()
}

const views = requirePermission("attendance.view", "Your role cannot see attendance.")
const manages = requirePermission("attendance.manage", "Your role cannot change attendance.")
const configures = requirePermission("attendance.settings", "Your role cannot change attendance settings.")
const exporting = requirePermission("attendance.export", "Your role cannot export attendance.")

export const attendanceRoutes = Router()
attendanceRoutes.use(secureOnly, staffOnly, express.json({ limit: "20kb" }))

// ---- the office screen ----

function month(value: string | undefined) {
  if (!value) return ""
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) fail("Month must be written as YYYY-MM.")
  return value
}

const day = (value: string | undefined) => (value ? date(value, "Date") : "")

attendanceRoutes.get("/day", views, async (req, res) => {
  res.json(await dayView(currentData(res), currentUser(res), day(queryValue(req)("date"))))
})

attendanceRoutes.get("/month", views, async (req, res) => {
  const query = queryValue(req)
  res.json(await monthView(currentData(res), currentUser(res), month(query("month")), query("user") ?? ""))
})

const STATUS_WORDS: Record<AttendanceRow["status"], string> = { in: "In", done: "Present", missed: "Missed check out", absent: "Absent", off: "Day off", waiting: "Not in yet", none: "" }

// What the screen shows: one day for everyone (with its filters), or one person's month.
attendanceRoutes.get("/export.xlsx", views, exporting, async (req, res) => {
  const query = queryValue(req)
  const data = currentData(res)
  const user = currentUser(res)
  let rows: AttendanceRow[]
  if (query("month")) rows = (await monthView(data, user, month(query("month")), query("user") ?? "")).rows
  else {
    const q = (query("q") ?? "").trim().toLowerCase()
    const status = query("status") ?? ""
    rows = (await dayView(data, user, day(query("date")))).rows.filter(
      (row) => row.name.toLowerCase().includes(q) && (!status || (status === "late" ? row.lateMinutes > 0 : row.status === status)),
    )
  }
  const each = (pick: (session: AttendanceRow["sessions"][number]) => string) => (row: AttendanceRow) => row.sessions.map(pick).join(", ")
  const columns: Column<AttendanceRow>[] = [
    { header: "Date", kind: "date", value: (row) => row.date },
    { header: "Name", kind: "text", value: (row) => row.name, width: 26 },
    { header: "Status", kind: "text", value: (row) => (row.status === "off" && row.holiday ? row.holiday : STATUS_WORDS[row.status]) },
    { header: "In", kind: "text", value: each((s) => s.in) },
    { header: "Out", kind: "text", value: each((s) => s.out) },
    { header: "Hours", kind: "money", value: (row) => Math.round((row.minutes / 60) * 100) / 100 },
    { header: "Late (minutes)", kind: "number", value: (row) => row.lateMinutes },
    { header: "Office", kind: "text", value: each((s) => s.inOffice), width: 26 },
    { header: "Distance (m)", kind: "text", value: each((s) => String(s.inDistance ?? "")) },
    { header: "Corrected", kind: "text", value: (row) => (row.sessions.some((s) => s.corrected) ? "Yes" : "") },
  ]
  await sendExport(res, "attendance", { name: "Attendance", columns, rows }, (await loadSettings(data)).timezone)
})

attendanceRoutes.get("/refused", views, manages, async (_req, res) => {
  res.json({ tries: await refusedTries(currentData(res), currentUser(res)) })
})

function clockTime(value: unknown, label: string) {
  const time = text(value ?? "", label, 5)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(`${label} must be a time written as HH:MM.`)
  return time
}

const times = (input: Record<string, unknown>) => ({
  in: clockTime(input.in, "Check in"),
  out: input.out ? clockTime(input.out, "Check out") : "",
  reason: required(input.reason, "Reason", 300, "Give a reason for the change."),
})

attendanceRoutes.post("/records", manages, async (req, res) => {
  const input = object(req.body, "The record", ["userId", "date", "in", "out", "reason"])
  await addRecord(currentData(res), currentUser(res), required(input.userId, "Person", 100), date(input.date, "Date"), times(input))
  res.status(201).json({ ok: true })
})

attendanceRoutes.patch("/records/:id", manages, async (req, res) => {
  await correctRecord(currentData(res), currentUser(res), String(req.params.id), times(object(req.body, "The change", ["in", "out", "reason"])))
  res.json({ ok: true })
})

// ---- phones ----

const people = async (res: Response) => ({ people: await peopleView(currentData(res), currentUser(res)) })

attendanceRoutes.get("/people", manages, async (_req, res) => {
  res.json(await people(res))
})

attendanceRoutes.post("/people/:id/allow-phone", manages, async (req, res) => {
  await allowPhone(currentData(res), currentUser(res), String(req.params.id), false)
  res.json(await people(res))
})

attendanceRoutes.post("/people/:id/reset-phone", manages, async (req, res) => {
  await allowPhone(currentData(res), currentUser(res), String(req.params.id), true)
  res.json(await people(res))
})

attendanceRoutes.patch("/people/:id", manages, async (req, res) => {
  const tracked = bool(object(req.body, "The change", ["tracked"]).tracked, "Tracked")
  await setTracked(currentData(res), currentUser(res), String(req.params.id), tracked)
  res.json(await people(res))
})

// ---- settings ----

async function settingsView(res: Response) {
  const data = currentData(res)
  return { rules: await loadRules(data), offices: await loadOffices(data), timezone: (await loadSettings(data)).timezone, canSetTimezone: can(currentUser(res), "settings.manage") }
}

/** A number as a device reports it, such as a latitude. */
export function reading(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail(`${label} is not a usable reading.`)
  return value
}

/** A whole number from 1, for metres. */
function metres(value: unknown, label: string, max: number) {
  return count(value, label, max) || fail(`${label} must be at least 1.`)
}

function readRules(input: Record<string, unknown>, current: AttendanceRules): AttendanceRules {
  const next = { ...current }
  if (input.startTime !== undefined) next.startTime = clockTime(input.startTime, "Start time")
  if (input.graceMinutes !== undefined) next.graceMinutes = count(input.graceMinutes, "Grace minutes", 240)
  if (input.maxAccuracyM !== undefined) next.maxAccuracyM = metres(input.maxAccuracyM, "Weakest accuracy (metres)", 1000)
  if (input.weeklyOff !== undefined) {
    if (!Array.isArray(input.weeklyOff)) fail("Weekly days off must be a list.")
    next.weeklyOff = [...new Set(input.weeklyOff.map((entry) => count(entry, "Day of the week", 6)))].sort()
  }
  if (input.holidays !== undefined) {
    if (!Array.isArray(input.holidays) || input.holidays.length > 200) fail("Holidays must be a list of up to 200 days.")
    next.holidays = input.holidays
      .map((entry) => {
        const holiday = object(entry, "A holiday", ["date", "name"])
        return { date: date(holiday.date, "Holiday date"), name: required(holiday.name, "Holiday name", 60) }
      })
      .sort((a, b) => a.date.localeCompare(b.date))
    if (new Set(next.holidays.map((entry) => entry.date)).size !== next.holidays.length) fail("A date is listed as a holiday twice.")
  }
  return next
}

attendanceRoutes.get("/settings", configures, async (_req, res) => {
  res.json(await settingsView(res))
})

attendanceRoutes.patch("/settings", configures, async (req, res) => {
  const input = object(req.body, "The settings", ["startTime", "graceMinutes", "weeklyOff", "holidays", "maxAccuracyM", "timezone"])
  const data = currentData(res)
  const actor = currentUser(res)
  await data.transaction(async () => {
    const current = await loadRules(data)
    const next = readRules(input, current)
    await saveRules(data, next)
    for (const key of Object.keys(next) as (keyof AttendanceRules)[]) {
      const [old, now] = [JSON.stringify(current[key]), JSON.stringify(next[key])]
      if (old !== now) await record(data, actor, { action: "Changed attendance setting", target: key, old, new: now })
    }
    if (input.timezone === undefined) return
    // The zone belongs to the whole company, so changing it also needs the company settings permission.
    if (!can(actor, "settings.manage")) throw new Problem(403, "Only the owner or admin can change the company's time zone.")
    const settings = await loadSettings(data)
    const changed = readSettings({ timezone: input.timezone }, settings)
    if (changed.timezone === settings.timezone) return
    await saveSettings(data, changed)
    await record(data, actor, { action: "Changed company time zone", target: "Settings", old: settings.timezone, new: changed.timezone })
  })
  res.json(await settingsView(res))
})

function readOffice(body: unknown) {
  const input = object(body, "The office", ["name", "latitude", "longitude", "radiusM"])
  return {
    name: required(input.name, "Office name", 60),
    latitude: reading(input.latitude, "Latitude", -90, 90),
    longitude: reading(input.longitude, "Longitude", -180, 180),
    radiusM: metres(input.radiusM, "Radius (metres)", 5000),
  }
}

const describe = (office: { name: string; latitude: number; longitude: number; radiusM: number }) => `${office.name}: ${office.latitude}, ${office.longitude}, ${office.radiusM} m`

async function writeOffice(res: Response, id: string | null, body: unknown) {
  const office = readOffice(body)
  const data = currentData(res)
  await data.transaction(async () => {
    const before = id ? (await loadOffices(data)).find((entry) => entry.id === id) : undefined
    if (id && !before) throw new Problem(404, "Office not found.")
    await saveOffice(data, { id: id ?? randomUUID(), ...office })
    await record(data, currentUser(res), { action: before ? "Changed office" : "Added office", target: office.name, old: before ? describe(before) : "", new: describe(office) })
  })
}

attendanceRoutes.post("/offices", configures, async (req, res) => {
  await writeOffice(res, null, req.body)
  res.status(201).json(await settingsView(res))
})

attendanceRoutes.patch("/offices/:id", configures, async (req, res) => {
  await writeOffice(res, String(req.params.id), req.body)
  res.json(await settingsView(res))
})

attendanceRoutes.delete("/offices/:id", configures, async (req, res) => {
  const data = currentData(res)
  await data.transaction(async () => {
    const office = (await loadOffices(data)).find((entry) => entry.id === String(req.params.id))
    if (!office) throw new Problem(404, "Office not found.")
    await data.remove("attendance_offices", { id: office.id })
    await record(data, currentUser(res), { action: "Removed office", target: office.name, old: describe(office) })
  })
  res.json(await settingsView(res))
})
