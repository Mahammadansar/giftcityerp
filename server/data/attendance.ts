// Attendance records and their rules. The routes read the request and answer; what may be saved is decided here.
// Every time comes from this server's clock, and every read goes through the company's handle.
import { randomUUID } from "node:crypto"
import type { AttendanceDay, AttendanceMe, AttendanceMonth, AttendanceOffice, AttendancePerson, AttendanceRow, AttendanceRules, AttendanceSession, AttendanceTry } from "../../src/shared/api.ts"
import { can, covers } from "../../src/shared/permissions.ts"
import type { User } from "../../src/types.ts"
import { distanceMetres, instantAt, lateMinutes, localTime, nextDate, weekday, type Point } from "../attendance-rules.ts"
import type { Action, StoredPasskey } from "../passkeys.ts"
import { Problem } from "../validate.ts"
import { record } from "./audit.ts"
import type { Row } from "./driver.ts"
import { loadUsers } from "./roles.ts"
import { loadSettings, saveSettings } from "./settings.ts"
import { nextSeq, type TenantData } from "./tenant.ts"

/** How long after checking in a person may still check out. Long enough for a night shift. */
export const OPEN_MS = 16 * 60 * 60_000
export const SETUP_MS = 24 * 60 * 60_000

export const DEFAULT_RULES: AttendanceRules = { startTime: "08:00", graceMinutes: 10, weeklyOff: [5], holidays: [], maxAccuracyM: 100 }

export async function loadRules(data: TenantData): Promise<AttendanceRules> {
  const row = await data.one("attendance_rules")
  return { ...DEFAULT_RULES, ...(row ? (JSON.parse(row.data) as Partial<AttendanceRules>) : {}) }
}

export const saveRules = (data: TenantData, rules: AttendanceRules) => data.upsert("attendance_rules", { data: JSON.stringify(rules) }, [])

export async function loadOffices(data: TenantData): Promise<AttendanceOffice[]> {
  return (await data.find("attendance_offices", {}, ["name"])).map((row) => ({ id: row.id, name: row.name, latitude: row.latitude, longitude: row.longitude, radiusM: row.radius_m }))
}

export const saveOffice = (data: TenantData, office: AttendanceOffice) =>
  data.upsert("attendance_offices", { id: office.id, name: office.name, latitude: office.latitude, longitude: office.longitude, radius_m: office.radiusM })

/** Attendance needs the company's zone. Without it the date and late marking would follow the server's clock. */
export async function companyZone(data: TenantData) {
  const { timezone } = await loadSettings(data)
  if (!timezone) throw new Problem(409, "Attendance is not set up: the company's time zone is missing. Ask your administrator.")
  return timezone
}

const holidayOn = (rules: AttendanceRules, date: string) => rules.holidays.find((day) => day.date === date)
const dayOff = (rules: AttendanceRules, date: string) => rules.weeklyOff.includes(weekday(date)) || Boolean(holidayOn(rules, date))
const stillOpen = (row: Row, now: number) => !row.out_at && !row.missed && now - Date.parse(row.in_at) <= OPEN_MS

/** Only the first check in of a day can be late. */
async function settleDay(data: TenantData, userId: string, date: string, rules: AttendanceRules, zone: string) {
  const rows = await data.find("attendance_records", { user_id: userId, date }, ["in_at"])
  for (const [index, row] of rows.entries()) {
    const late = index === 0 && !dayOff(rules, date) ? lateMinutes(localTime(new Date(row.in_at), zone).time, row.start_time, row.grace_minutes) : 0
    if (late !== row.late_minutes) await data.update("attendance_records", { id: row.id }, { late_minutes: late })
  }
}

// ---- refused tries ----

export function refused(data: TenantData, user: { id: string; name: string }, action: string, reason: string, reading?: { distance?: number; accuracy?: number }) {
  return data.insert("attendance_events", {
    id: randomUUID(), seq: nextSeq(), at: new Date().toISOString(), user_id: user.id, actor: user.name, kind: "refused", action, reason,
    distance_m: reading?.distance ?? null, accuracy_m: reading?.accuracy ?? null,
  })
}

export async function refusedTries(data: TenantData, viewer: User, limit = 200): Promise<AttendanceTry[]> {
  const zone = await companyZone(data)
  const names = new Map((await data.find("users")).map((row) => [row.id as string, row.name as string]))
  const rows = await data.find("attendance_events", { kind: "refused" }, ["seq desc"])
  return rows.filter((row) => covers(viewer, "attendance.view", row.user_id)).slice(0, limit).map((row) => {
    const at = localTime(new Date(row.at), zone)
    return { id: row.id, at: `${at.date} ${at.time}`, name: names.get(row.user_id) ?? "", action: row.action, reason: row.reason, distance: row.distance_m, accuracy: row.accuracy_m }
  })
}

// ---- checking in and out ----

export interface Reading extends Point {
  accuracy: number
}

/** Saves the check in or out if the reading is inside an office. A refusal is logged and saves nothing else. */
export async function mark(data: TenantData, user: User, action: Action, reading: Reading) {
  const zone = await companyZone(data)
  const rules = await loadRules(data)
  const accuracy = Math.round(reading.accuracy)
  const offices = (await loadOffices(data)).map((office) => ({ ...office, distance: distanceMetres(reading, office) })).sort((a, b) => a.distance - b.distance)
  if (!offices.length) throw new Problem(409, "Attendance is not set up: no office has been added. Ask your administrator.")
  if (reading.accuracy > rules.maxAccuracyM) {
    await refused(data, user, action, "Weak location signal", { accuracy })
    throw new Problem(422, `Your location signal is weak (accurate to about ${accuracy} m). Move near a window or outside, then try again.`)
  }
  const office = offices.find((entry) => entry.distance <= entry.radiusM)
  if (!office) {
    const nearest = offices[0]!
    await refused(data, user, action, `Outside the office (nearest: ${nearest.name})`, { distance: nearest.distance, accuracy })
    throw new Problem(422, `You are outside the office area: about ${nearest.distance} m from ${nearest.name}. Nothing was saved.`)
  }

  return data.transaction(async () => {
    const now = new Date()
    const rows = await data.find("attendance_records", { user_id: user.id }, ["in_at desc"])
    const open = rows.find((row) => !row.out_at && !row.missed)
    const current = open && stillOpen(open, now.getTime()) ? open : undefined
    if (action === "out") {
      if (!current) throw new Problem(409, open ? "Your last check in was too long ago to check out. Ask your administrator to correct it." : "You have not checked in, so you cannot check out.")
      await data.update("attendance_records", { id: current.id }, { out_at: now.toISOString(), out_office: office.name, out_distance_m: office.distance, out_accuracy_m: accuracy })
      return { time: localTime(now, zone).time, office: office.name }
    }
    if (current) throw new Problem(409, "You are already checked in. Check out first.")
    // A check in left open too long stays without a check out, for an administrator to correct.
    if (open) await data.update("attendance_records", { id: open.id }, { missed: 1 })
    const { date, time } = localTime(now, zone)
    await data.insert("attendance_records", {
      id: randomUUID(), user_id: user.id, date, in_at: now.toISOString(), in_office: office.name, in_distance_m: office.distance, in_accuracy_m: accuracy,
      start_time: rules.startTime, grace_minutes: rules.graceMinutes,
    })
    await settleDay(data, user.id, date, rules, zone)
    return { time, office: office.name }
  })
}

// ---- reading ----

interface Context {
  zone: string
  rules: AttendanceRules
  today: string
  now: number
  people: Map<string, Row>
  history: Map<string, string[]>
}

async function context(data: TenantData): Promise<Context> {
  const zone = await companyZone(data)
  const now = new Date()
  const history = new Map<string, string[]>()
  for (const event of await data.find("attendance_events", { kind: "correction" }, ["seq"])) {
    history.set(event.record_id, [...(history.get(event.record_id) ?? []), `${localTime(new Date(event.at), zone).date} ${event.actor}: ${event.reason}`])
  }
  return {
    zone, rules: await loadRules(data), today: localTime(now, zone).date, now: now.getTime(),
    people: new Map((await data.find("attendance_people")).map((row) => [row.user_id as string, row])), history,
  }
}

const clock = (at: string, zone: string) => (at ? localTime(new Date(at), zone).time : "")

/** One person on one date. records are that day's, earliest first. */
function dayRow(ctx: Context, userId: string, name: string, date: string, records: Row[]): AttendanceRow {
  const person = ctx.people.get(userId)
  const sessions: AttendanceSession[] = records.map((row) => ({
    id: row.id, in: clock(row.in_at, ctx.zone), out: clock(row.out_at, ctx.zone), inOffice: row.in_office, outOffice: row.out_office,
    inDistance: row.in_distance_m, outDistance: row.out_distance_m, corrected: !!row.corrected, history: ctx.history.get(row.id) ?? [],
  }))
  let status: AttendanceRow["status"]
  if (records.some((row) => stillOpen(row, ctx.now))) status = "in"
  else if (records.length) status = records.some((row) => !row.out_at) ? "missed" : "done"
  else if (dayOff(ctx.rules, date)) status = "off"
  else if (!person || !person.tracked || !person.tracked_from || date < person.tracked_from || date > ctx.today) status = "none"
  else status = date < ctx.today ? "absent" : "waiting"
  return {
    userId, name, date, status, sessions,
    lateMinutes: records[0]?.late_minutes ?? 0,
    minutes: records.reduce((sum, row) => sum + (row.out_at ? Math.round((Date.parse(row.out_at) - Date.parse(row.in_at)) / 60_000) : 0), 0),
    holiday: holidayOn(ctx.rules, date)?.name ?? "",
  }
}

/** The people this viewer sees: those who check in, and anyone with a record in what is shown. */
async function visibleStaff(data: TenantData, viewer: User, records: Row[]) {
  const recorded = new Set(records.map((row) => row.user_id as string))
  return (await loadUsers(data)).filter(
    (user) => user.kind === "staff" && covers(viewer, "attendance.view", user.id) && ((user.active && can(user, "attendance.mark")) || recorded.has(user.id)),
  )
}

export async function dayView(data: TenantData, viewer: User, asked: string): Promise<AttendanceDay> {
  const ctx = await context(data)
  const date = asked || ctx.today
  const records = await data.find("attendance_records", { date }, ["in_at"])
  const rows = (await visibleStaff(data, viewer, records)).map((user) => dayRow(ctx, user.id, user.name, date, records.filter((row) => row.user_id === user.id)))
  return { date, today: ctx.today, rows }
}

export async function monthView(data: TenantData, viewer: User, askedMonth: string, askedUser: string): Promise<AttendanceMonth> {
  const ctx = await context(data)
  const month = askedMonth || ctx.today.slice(0, 7)
  const all = (await data.find("attendance_records", {}, ["in_at"])).filter((row) => row.date.startsWith(month))
  const staff = await visibleStaff(data, viewer, all)
  const person = askedUser ? staff.find((user) => user.id === askedUser) : (staff.find((user) => user.id === viewer.id) ?? staff[0])
  // Another company's person, or one outside this viewer's reach, looks like a missing one.
  if (askedUser && !person) throw new Problem(404, "Person not found.")
  const rows: AttendanceRow[] = []
  if (person) {
    for (let date = `${month}-01`; date.startsWith(month) && date <= ctx.today; date = nextDate(date)) {
      rows.push(dayRow(ctx, person.id, person.name, date, all.filter((row) => row.user_id === person.id && row.date === date)))
    }
  }
  return {
    month, userId: person?.id ?? "", people: staff.map((user) => ({ id: user.id, name: user.name })), rows,
    totals: {
      present: rows.filter((row) => row.sessions.length).length,
      absent: rows.filter((row) => row.status === "absent").length,
      late: rows.filter((row) => row.lateMinutes).length,
      minutes: rows.reduce((sum, row) => sum + row.minutes, 0),
    },
  }
}

export async function meView(data: TenantData, user: User): Promise<Omit<AttendanceMe, "userId" | "company">> {
  const ctx = await context(data)
  const records = await data.find("attendance_records", { user_id: user.id }, ["in_at"])
  const current = records.find((row) => stillOpen(row, ctx.now))
  const dates = [...new Set([ctx.today, ...records.map((row) => row.date as string)])].sort().reverse().slice(0, 7)
  const registered = await data.one("passkeys", { user_id: user.id })
  return {
    name: user.name,
    today: ctx.today,
    phone: registered ? "registered" : Number(ctx.people.get(user.id)?.setup_until ?? 0) > ctx.now ? "setup" : "none",
    next: current ? "out" : "in",
    since: current ? clock(current.in_at, ctx.zone) : "",
    days: dates.map((date) => dayRow(ctx, user.id, user.name, date, records.filter((row) => row.date === date))),
  }
}

// ---- corrections ----

export interface Times {
  in: string
  /** "" leaves the check out empty. A time earlier than the check in is the next day. */
  out: string
  reason: string
}

/** Staff whose records this person may change: in their view, and never themselves. */
async function correctable(data: TenantData, actor: User, userId: string) {
  const user = (await loadUsers(data)).find((entry) => entry.id === userId)
  if (!user || user.kind !== "staff" || !covers(actor, "attendance.view", userId)) throw new Problem(404, "Person not found.")
  if (userId === actor.id) throw new Problem(403, "You cannot correct your own attendance. Ask another administrator.")
  return user
}

/** Checks the new times and writes them with the reason. existing is undefined for a record added by hand. */
async function writeTimes(data: TenantData, actor: User, userId: string, date: string, times: Times, existing?: Row) {
  const person = await correctable(data, actor, userId)
  const zone = await companyZone(data)
  const rules = await loadRules(data)
  const now = Date.now()
  const inAt = instantAt(date, times.in, zone)
  const outAt = times.out ? instantAt(times.out >= times.in ? date : nextDate(date), times.out, zone) : null
  if (inAt.getTime() > now || (outAt && outAt.getTime() > now)) throw new Problem(400, "Attendance cannot be in the future.")

  const open = !outAt && now - inAt.getTime() <= OPEN_MS
  const others = (await data.find("attendance_records", { user_id: userId })).filter((row) => row.id !== existing?.id)
  const end = outAt?.getTime() ?? inAt.getTime() + 1
  if (others.some((row) => inAt.getTime() < (row.out_at ? Date.parse(row.out_at) : Date.parse(row.in_at) + 1) && end > Date.parse(row.in_at))) {
    throw new Problem(409, "Those times overlap another record of this person.")
  }
  if (open && others.some((row) => !row.out_at && !row.missed)) throw new Problem(409, "This person already has a check in that is still open.")

  const id = existing?.id ?? randomUUID()
  const changed = { in_at: inAt.toISOString(), out_at: outAt?.toISOString() ?? "", missed: outAt || open ? 0 : 1, corrected: 1 }
  if (existing) await data.update("attendance_records", { id }, changed)
  else await data.insert("attendance_records", { id, user_id: userId, date, ...changed, start_time: rules.startTime, grace_minutes: rules.graceMinutes })
  await settleDay(data, userId, date, rules, zone)

  const shown = (start: string, finish: string) => `${clock(start, zone)} to ${clock(finish, zone) || "no check out"}`
  const was = existing ? shown(existing.in_at, existing.out_at) : "no record"
  const is = shown(changed.in_at, changed.out_at)
  await data.insert("attendance_events", {
    id: randomUUID(), seq: nextSeq(), at: new Date(now).toISOString(), user_id: userId, actor: actor.name, kind: "correction",
    action: existing ? "Corrected" : "Added", reason: `${was} changed to ${is}. ${times.reason}`, record_id: id,
  })
  await record(data, actor, { action: existing ? "Corrected attendance" : "Added attendance", target: `${person.name} (${person.email}), ${date}`, old: was, new: `${is}. Reason: ${times.reason}` })
}

export function correctRecord(data: TenantData, actor: User, id: string, times: Times) {
  return data.transaction(async () => {
    const existing = await data.one("attendance_records", { id })
    if (!existing) throw new Problem(404, "Record not found.")
    await writeTimes(data, actor, existing.user_id, existing.date, times, existing)
  })
}

export function addRecord(data: TenantData, actor: User, userId: string, date: string, times: Times) {
  return data.transaction(() => writeTimes(data, actor, userId, date, times))
}

// ---- phones ----

export async function passkeyOf(data: TenantData, userId: string): Promise<StoredPasskey | undefined> {
  const row = await data.one("passkeys", { user_id: userId })
  return row && { id: row.credential_id, publicKey: row.public_key, counter: row.counter, transports: JSON.parse(row.transports) as string[] }
}

export const saveCounter = (data: TenantData, userId: string, counter: number) => data.update("passkeys", { user_id: userId }, { counter })

/** Throws unless this person may register a phone now. */
export async function checkMaySetUp(data: TenantData, userId: string) {
  if (await data.one("passkeys", { user_id: userId })) throw new Problem(409, "A phone is already set up for you. Ask your administrator to reset it.")
  if (Number((await data.one("attendance_people", { user_id: userId }))?.setup_until ?? 0) <= Date.now()) {
    throw new Problem(403, "Phone setup is not open for you. Ask your administrator to allow it.")
  }
}

/** Stores the phone and closes the setup window, so it is used once. */
export function registerPhone(data: TenantData, user: User, passkey: StoredPasskey) {
  return data.transaction(async () => {
    await checkMaySetUp(data, user.id)
    const person = await data.one("attendance_people", { user_id: user.id })
    await data.insert("passkeys", {
      user_id: user.id, credential_id: passkey.id, public_key: passkey.publicKey, counter: passkey.counter,
      transports: JSON.stringify(passkey.transports), registered_at: new Date().toISOString(),
    })
    const { timezone } = await loadSettings(data)
    await data.update("attendance_people", { user_id: user.id }, { setup_until: 0, tracked_from: person?.tracked_from || localTime(new Date(), timezone || "UTC").date })
    await record(data, user, { action: "Set up phone for attendance", target: `${user.name} (${user.email})` })
  })
}

export async function peopleView(data: TenantData, viewer: User): Promise<AttendancePerson[]> {
  const people = new Map((await data.find("attendance_people")).map((row) => [row.user_id as string, row]))
  const phones = new Map((await data.find("passkeys")).map((row) => [row.user_id as string, row.registered_at as string]))
  return (await loadUsers(data))
    .filter((user) => user.kind === "staff" && user.active && can(user, "attendance.mark") && covers(viewer, "attendance.view", user.id))
    .map((user) => {
      const person = people.get(user.id)
      const until = Number(person?.setup_until ?? 0)
      return {
        id: user.id, name: user.name, roleName: user.roleName, tracked: person ? !!person.tracked : true,
        registeredAt: phones.get(user.id) ?? "", setupUntil: until > Date.now() ? new Date(until).toISOString() : "",
      }
    })
}

async function managedStaff(data: TenantData, actor: User, userId: string) {
  const user = (await loadUsers(data)).find((entry) => entry.id === userId)
  if (!user || user.kind !== "staff" || !covers(actor, "attendance.view", userId)) throw new Problem(404, "Person not found.")
  return user
}

const openWindow = (data: TenantData, userId: string) => data.upsert("attendance_people", { user_id: userId, setup_until: Date.now() + SETUP_MS }, ["user_id"])

/** Lets a person register a phone for a day. reset also removes the phone they have. */
export function allowPhone(data: TenantData, actor: User, userId: string, reset: boolean) {
  return data.transaction(async () => {
    const user = await managedStaff(data, actor, userId)
    if (reset) await data.remove("passkeys", { user_id: userId })
    else if (await data.one("passkeys", { user_id: userId })) throw new Problem(409, "A phone is already set up. Use Reset phone.")
    await openWindow(data, userId)
    await record(data, actor, { action: reset ? "Reset attendance phone" : "Allowed phone setup", target: `${user.name} (${user.email})` })
  })
}

export function setTracked(data: TenantData, actor: User, userId: string, tracked: boolean) {
  return data.transaction(async () => {
    const user = await managedStaff(data, actor, userId)
    await data.upsert("attendance_people", { user_id: userId, tracked: Number(tracked) }, ["user_id"])
    await record(data, actor, { action: tracked ? "Counted in absences" : "Left out of absences", target: `${user.name} (${user.email})` })
  })
}

// ---- the demo ----

/** What a demo company needs for the check in page to work at once. The coordinates are only a sample. */
export async function sampleAttendance(data: TenantData) {
  const settings = await loadSettings(data)
  if (!settings.timezone) await saveSettings(data, { ...settings, timezone: "Asia/Qatar" })
  await saveRules(data, await loadRules(data))
  // Only for a company with no office, so coordinates an administrator corrected are never put back.
  if (!(await loadOffices(data)).length) await saveOffice(data, { id: "sample-office", name: "Sample office (change me)", latitude: 25.2854, longitude: 51.531, radiusM: 150 })
  for (const user of await loadUsers(data)) if (user.kind === "staff" && can(user, "attendance.mark")) await openWindow(data, user.id)
}
