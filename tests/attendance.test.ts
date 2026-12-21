import { afterEach, describe, expect, it, vi } from "vitest"
import request from "supertest"
import { restoreSample } from "../server/data/samples.ts"
import { DEMO_PASSWORD, PEARL_USERS } from "../src/data/demo.ts"
import { landingFor } from "../src/shared/navigation.ts"
import { templateGrants } from "../src/shared/permissions.ts"
import { at, AWAY, check, fresh, INSIDE, OFFICE, openApp, person, thumb } from "./attendance-kit.ts"
import { accountFor, app, signIn, signInAs, sql } from "./server.ts"

afterEach(() => vi.useRealTimers())

const records = () => sql.prepare("SELECT * FROM attendance_records ORDER BY in_at").all() as Record<string, unknown>[]
type Row = { userId: string; name: string; status: string; lateMinutes: number; minutes: number; sessions: { id: string; in: string; out: string; history: string[] }[] }
type Agent = Awaited<ReturnType<typeof signInAs>>

const dayRow = async (agent: Agent, id: string, date = "") => ((await agent.get(`/api/attendance/day?date=${date}`).expect(200)).body.rows as Row[]).find((row) => row.userId === id)!
const reasons = async (agent: Agent) => ((await agent.get("/api/attendance/refused").expect(200)).body.tries as { reason: string }[]).map((entry) => entry.reason)

async function ready(now?: string) {
  const admin = await fresh(now)
  return { admin, ravi: await person(admin, "production_staff") }
}

describe("where the person is", () => {
  it("saves a check in inside the office, on the server's clock", async () => {
    const { admin, ravi } = await ready()
    const res = await check(ravi, "in", { latitude: OFFICE.latitude + 0.0005, longitude: OFFICE.longitude, accuracy: 30 })
    expect(res.status).toBe(200)
    expect(res.body.message).toBe("Checked in at 07:55, Office.")
    expect(records()).toEqual([expect.objectContaining({ date: "2026-12-21", in_at: "2026-12-21T04:55:00.000Z", in_office: "Office", in_distance_m: 56, in_accuracy_m: 30 })])
    expect(await dayRow(admin, ravi.id)).toMatchObject({ status: "in", lateMinutes: 0 })
  })

  it("saves nothing outside, and keeps the failed try for an administrator", async () => {
    const { admin, ravi } = await ready()
    const res = await check(ravi, "in", { ...AWAY, accuracy: 20 })
    expect(res.status).toBe(422)
    expect(res.body.error).toBe("You are outside the office area: about 1112 m from Office. Nothing was saved.")
    expect(records()).toEqual([])
    expect(await reasons(admin)).toEqual(["Outside the office (nearest: Office)"])
  })

  it("takes the nearest of several offices", async () => {
    const { admin, ravi } = await ready()
    await admin.post("/api/attendance/offices").send({ name: "Factory", ...AWAY, radiusM: 200 }).expect(201)
    const res = await check(ravi, "in", { ...AWAY, accuracy: 20 })
    expect(res.body.message).toContain("Factory")
  })

  it("refuses a weak reading, and takes one at the limit", async () => {
    const { admin, ravi } = await ready()
    const weak = await check(ravi, "in", { ...OFFICE, accuracy: 101 })
    expect(weak.status).toBe(422)
    expect(weak.body.error).toContain("signal is weak")
    expect(records()).toEqual([])
    expect(await reasons(admin)).toEqual(["Weak location signal"])
    expect((await check(ravi, "in", { ...OFFICE, accuracy: 100 })).status).toBe(200)
  })

  it("logs a blocked location", async () => {
    const { admin, ravi } = await ready()
    const { body } = await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: await thumb(ravi, "in") }).expect(200)
    await ravi.agent.post("/api/check-in/check/no-location").send({ ticket: body.ticket, reason: "blocked" }).expect(200)
    expect(await reasons(admin)).toEqual(["Location blocked"])
    expect(records()).toEqual([])
  })

  it("takes no time or distance from the browser, and no impossible reading", async () => {
    const { ravi } = await ready()
    for (const extra of [{ at: "2026-01-01T00:00:00Z" }, { distance: 0 }, { latitude: 95 }, { accuracy: "good" }, { accuracy: -1 }]) {
      expect((await check(ravi, "in", { ...INSIDE, ...extra })).status).toBe(400)
    }
    expect(records()).toEqual([])
  })
})

describe("in and out", () => {
  it("allows one open check in, and a check out only after it", async () => {
    const { admin, ravi } = await ready()
    expect((await check(ravi, "out")).body.error).toBe("You have not checked in, so you cannot check out.")
    expect((await check(ravi, "in")).status).toBe(200)
    expect((await check(ravi, "in")).body.error).toBe("You are already checked in. Check out first.")
    at("2026-12-21T12:00")
    expect((await check(ravi, "out")).status).toBe(200)
    at("2026-12-21T13:00")
    expect((await check(ravi, "in")).status).toBe(200)
    at("2026-12-21T17:00")
    expect((await check(ravi, "out")).status).toBe(200)
    expect((await check(ravi, "out")).status).toBe(409)
    expect(await dayRow(admin, ravi.id)).toMatchObject({ status: "done", minutes: 245 + 240, lateMinutes: 0 })
  })

  it("lets the database refuse a second open check in", async () => {
    const { ravi } = await ready()
    await check(ravi, "in")
    expect(() => sql.prepare("INSERT INTO attendance_records (tenant_id,id,user_id,date,in_at,start_time,grace_minutes) VALUES ('giftcity','x',?, '2026-12-21','2026-12-21T05:00:00Z','08:00',10)").run(ravi.id)).toThrow(/UNIQUE/)
  })

  it.each([
    ["2026-12-21T08:10", 0],
    ["2026-12-21T08:11", 11],
    // A Friday, the day off.
    ["2026-12-25T11:00", 0],
  ])("marks %s late by %i minutes", async (now, late) => {
    const { admin, ravi } = await ready(now)
    await check(ravi, "in")
    expect(await dayRow(admin, ravi.id)).toMatchObject({ lateMinutes: late })
  })

  it("keeps the start time used, so a new rule does not rewrite the past", async () => {
    const { admin, ravi } = await ready("2026-12-21T08:30")
    await check(ravi, "in")
    await admin.patch("/api/attendance/settings").send({ startTime: "09:00" }).expect(200)
    expect(await dayRow(admin, ravi.id)).toMatchObject({ lateMinutes: 30 })
  })

  it("checks out a night shift the next morning, on the day it began", async () => {
    const { admin, ravi } = await ready("2026-12-21T22:00")
    await check(ravi, "in")
    at("2026-12-22T06:00")
    expect((await check(ravi, "out")).status).toBe(200)
    expect(await dayRow(admin, ravi.id, "2026-12-21")).toMatchObject({ status: "done", minutes: 480 })
  })

  it("shows a forgotten check out as missed, and still allows the next check in", async () => {
    const { admin, ravi } = await ready()
    await check(ravi, "in")
    at("2026-12-22T07:55")
    expect((await check(ravi, "out")).body.error).toContain("too long ago")
    expect((await check(ravi, "in")).status).toBe(200)
    expect(await dayRow(admin, ravi.id, "2026-12-21")).toMatchObject({ status: "missed", minutes: 0 })
  })

  it("marks absence only on working days since the phone was set up", async () => {
    const { admin, ravi } = await ready()
    expect((await dayRow(admin, ravi.id)).status).toBe("waiting")
    at("2026-12-28T09:00")
    // The session is a week old, so the administrator signs in again.
    const later = await signInAs("admin")
    const status = async (date: string) => (await dayRow(later, ravi.id, date)).status
    expect(await status("2026-12-22")).toBe("absent")
    expect(await status("2026-12-25")).toBe("off")
    expect(await status("2026-12-20")).toBe("none")
    await later.patch("/api/attendance/settings").send({ weeklyOff: [2], holidays: [{ date: "2026-12-23", name: "Holiday" }] }).expect(200)
    expect(await status("2026-12-22")).toBe("off")
    expect(await dayRow(later, ravi.id, "2026-12-23")).toMatchObject({ status: "off", holiday: "Holiday" })
    expect(await status("2026-12-25")).toBe("absent")
    await later.patch(`/api/attendance/people/${ravi.id}`).send({ tracked: false }).expect(200)
    expect(await status("2026-12-25")).toBe("none")

    const month = (await later.get(`/api/attendance/month?month=2026-12&user=${ravi.id}`).expect(200)).body
    expect(month.rows).toHaveLength(28)
  })
})

describe("corrections", () => {
  const change = { in: "08:00", out: "17:00", reason: "Phone battery was flat" }

  it("need a reason, keep the history, and are written to the activity log", async () => {
    const { admin, ravi } = await ready("2026-12-21T09:00")
    await check(ravi, "in")
    at("2026-12-21T18:00")
    const id = records()[0]!.id as string
    await admin.patch(`/api/attendance/records/${id}`).send({ ...change, reason: " " }).expect(400)
    await admin.patch(`/api/attendance/records/${id}`).send(change).expect(200)
    const row = await dayRow(admin, ravi.id)
    expect(row).toMatchObject({ status: "done", minutes: 540, lateMinutes: 0 })
    expect(row.sessions[0]!.history).toEqual(["2026-12-21 Yousef Al-Emadi: 09:00 to no check out changed to 08:00 to 17:00. Phone battery was flat"])
    const log = (await admin.get("/api/access/activity").expect(200)).body.entries
    expect(log[0]).toMatchObject({ action: "Corrected attendance", oldValue: "09:00 to no check out", newValue: "08:00 to 17:00. Reason: Phone battery was flat" })
  })

  it("take a check out in the same minute as the same day", async () => {
    const { admin, ravi } = await ready()
    await check(ravi, "in")
    await check(ravi, "out")
    const id = records()[0]!.id as string
    await admin.patch(`/api/attendance/records/${id}`).send({ in: "07:55", out: "07:55", reason: "Checked" }).expect(200)
    expect(await dayRow(admin, ravi.id)).toMatchObject({ status: "done", minutes: 0 })
  })

  it("can add a missing day, but not in the future or over another record", async () => {
    const { admin, ravi } = await ready("2026-12-23T12:00")
    const add = (body: object) => admin.post("/api/attendance/records").send({ userId: ravi.id, date: "2026-12-22", ...change, ...body })
    await add({ date: "2026-12-24" }).expect(400)
    await add({ date: "2026-12-23" }).expect(400)
    await add({}).expect(201)
    await add({ in: "16:00", out: "18:00" }).expect(409)
    await add({ in: "22:00", out: "02:00" }).expect(201)
    expect(await dayRow(admin, ravi.id, "2026-12-22")).toMatchObject({ minutes: 540 + 240 })
  })

  it("are never of your own record, or without the permission", async () => {
    const { admin, ravi } = await ready()
    const me = (await admin.get("/api/auth/me")).body.user.id
    await admin.post("/api/attendance/records").send({ userId: me, date: "2026-12-20", ...change }).expect(403)
    await check(ravi, "in")
    await ravi.agent.patch(`/api/attendance/records/${records()[0]!.id}`).send(change).expect(403)
    await ravi.agent.post("/api/attendance/records").send({ userId: ravi.id, date: "2026-12-20", ...change }).expect(403)
  })
})

describe("who sees what", () => {
  it("shows an employee only their own record", async () => {
    const { admin, ravi } = await ready()
    const aisha = await person(admin, "designer")
    await check(ravi, "in")
    for (const path of ["day", "month", "refused", "people", "settings", "export.xlsx"]) await aisha.agent.get(`/api/attendance/${path}`).expect(403)
    const me = (await aisha.agent.get(`/api/check-in/me?user=${ravi.id}`).expect(200)).body
    expect(me.days.every((day: Row) => day.userId === aisha.id && !day.sessions.length)).toBe(true)
  })

  it("keeps an own-scope viewer to their own rows", async () => {
    const { admin, ravi } = await ready()
    await check(ravi, "in")
    await admin.patch("/api/access/roles/designer").send({ permissions: { "attendance.view": "own" } }).expect(200)
    const aisha = await signInAs("designer")
    const mine = (await aisha.get("/api/auth/me")).body.user.id
    expect((await aisha.get("/api/attendance/day").expect(200)).body.rows.map((row: Row) => row.userId)).toEqual([mine])
    await aisha.get(`/api/attendance/month?user=${ravi.id}`).expect(404)
    expect((await aisha.get("/api/attendance/month").expect(200)).body.people).toHaveLength(1)
  })

  it("never shows or changes another company's attendance", async () => {
    const { ravi } = await ready()
    await check(ravi, "in")
    await restoreSample("pearl")
    sql.prepare("UPDATE tenant_settings SET data = json_set(data, '$.timezone', 'Asia/Qatar') WHERE tenant_id = 'pearl'").run()
    const dana = await signIn(PEARL_USERS.find((user) => user.role === "ceo")!.email)
    const day = (await dana.get("/api/attendance/day").expect(200)).body
    expect(day.rows.some((row: Row) => row.userId === ravi.id || row.sessions.length)).toBe(false)
    expect((await dana.get("/api/attendance/settings").expect(200)).body.offices).toEqual([])
    await dana.get(`/api/attendance/month?user=${ravi.id}`).expect(404)
    await dana.patch(`/api/attendance/records/${records()[0]!.id}`).send({ in: "01:00", out: "02:00", reason: "x" }).expect(404)
    await dana.post(`/api/attendance/people/${ravi.id}/reset-phone`).expect(404)
    await dana.patch(`/api/attendance/people/${ravi.id}`).send({ tracked: false }).expect(404)
    const office = sql.prepare("SELECT id FROM attendance_offices WHERE tenant_id = 'giftcity'").get() as { id: string }
    await dana.delete(`/api/attendance/offices/${office.id}`).expect(404)
    expect(sql.prepare("SELECT * FROM passkeys").all()).toHaveLength(1)
  })

  it("refuses customers, whatever is stored for their role", async () => {
    await ready()
    sql.prepare("INSERT INTO role_permissions (tenant_id, role_id, permission, scope) VALUES ('giftcity','customer','attendance.mark','all'), ('giftcity','customer','attendance.view','all')").run()
    const faisal = await signInAs("customer")
    await faisal.get("/api/attendance/day").expect(403)
    const res = await faisal.post("/api/check-in/login").send({ email: accountFor("customer").email, password: DEMO_PASSWORD }).expect(401)
    expect(res.body.error).toContain("not allowed to check in")
    await faisal.post("/api/check-in/check/options").send({ action: "in" }).expect(401)
  })

  it("needs a secure address away from this machine", async () => {
    const { ravi } = await ready()
    const away = "203.0.113.5"
    await ravi.agent.get("/api/check-in/me").set("X-Forwarded-For", away).expect(403)
    // Asking for localhost does not make a caller from elsewhere local.
    await ravi.agent.get("/api/check-in/me").set("X-Forwarded-For", away).set("X-Forwarded-Host", "localhost").expect(403)
    const account = { email: accountFor("production_staff").email, password: DEMO_PASSWORD }
    await request(app).post("/api/check-in/login").set("X-Forwarded-For", away).send(account).expect(403)
    const login = await request(app).post("/api/check-in/login").send(account)
    await request(app).get("/api/check-in/me").set("X-Forwarded-For", away).set("X-Forwarded-Proto", "https").set("Cookie", login.headers["set-cookie"]!).expect(200)
  })

  it("gives the office app no page for a role that can only check in", () => {
    expect(landingFor({ kind: "staff", role: "role-x", grants: { "attendance.mark": "all" } })).toBe("/no-access")
    expect(landingFor({ kind: "staff", role: "production_staff", grants: templateGrants("production_staff") })).toBe("/production/orders")
  })
})

describe("the attendance app's own sign-in", () => {
  it("opens nothing in the office, and the office's sign-in opens nothing in it", async () => {
    await ready()
    const office = await signInAs("production_staff")
    await office.get("/api/check-in/me").expect(401)

    const account = { email: accountFor("production_staff").email, password: DEMO_PASSWORD }
    const app_ = request.agent(app)
    const login = await app_.post("/api/check-in/login").send(account).expect(200)
    const cookie = String(login.headers["set-cookie"])
    expect(cookie).toContain("gc_attendance=")
    expect(cookie).toContain("Path=/api/check-in")
    await app_.get("/api/check-in/me").expect(200)
    await app_.get("/api/auth/me").expect(401)
    // Not even under the office cookie's name.
    const token = /gc_attendance=([^;]+)/.exec(cookie)![1]
    await request(app).get("/api/auth/me").set("Cookie", `gc_session=${token}`).expect(401)
  })

  it("signs out of one without signing out of the other", async () => {
    await ready()
    const both = await openApp(await signInAs("production_staff"))
    await both.post("/api/check-in/logout").expect(200)
    await both.get("/api/check-in/me").expect(401)
    await both.get("/api/auth/me").expect(200)
    await openApp(both)
    await both.post("/api/auth/logout").expect(200)
    await both.get("/api/auth/me").expect(401)
    await both.get("/api/check-in/me").expect(200)
  })

  it("shows the person, their company, and nothing about anyone else", async () => {
    const { ravi } = await ready()
    const { body } = await ravi.agent.get("/api/check-in/me").expect(200)
    expect(body).toMatchObject({ userId: ravi.id, company: "Gift City", phone: "registered" })
    expect(JSON.stringify(body).length).toBeLessThan(5000)
  })
})

describe("settings and export", () => {
  it("are checked before they are saved", async () => {
    const { admin, ravi } = await ready()
    const bad = [{ startTime: "25:00" }, { graceMinutes: -1 }, { weeklyOff: [7] }, { holidays: [{ date: "2026-02-30", name: "x" }] }, { maxAccuracyM: 0 }, { timezone: "Mars/Base" }]
    for (const body of bad) await admin.patch("/api/attendance/settings").send(body).expect(400)
    await admin.post("/api/attendance/offices").send({ name: "Big", ...OFFICE, radiusM: 100000 }).expect(400)
    await ravi.agent.patch("/api/attendance/settings").send({ startTime: "09:00" }).expect(403)
    expect((await admin.get("/api/attendance/settings").expect(200)).body.rules).toMatchObject({ startTime: "08:00", weeklyOff: [5] })
  })

  it("refuses to check anyone in until the time zone is set", async () => {
    const { ravi } = await ready()
    sql.prepare("UPDATE tenant_settings SET data = json_set(data, '$.timezone', '') WHERE tenant_id = 'giftcity'").run()
    const res = await ravi.agent.post("/api/check-in/check/options").send({ action: "in" }).expect(409)
    expect(res.body.error).toContain("time zone")
  })

  it("exports what the screen shows, and logs it", async () => {
    const { admin, ravi } = await ready()
    await check(ravi, "in")
    const res = await admin.get("/api/attendance/export.xlsx?status=in").expect(200)
    expect(res.headers["content-disposition"]).toContain("attendance-2026-12-21.xlsx")
    await admin.get(`/api/attendance/export.xlsx?month=2026-12&user=${ravi.id}`).expect(200)
    const log = (await admin.get("/api/access/activity").expect(200)).body.entries
    expect(log.filter((entry: { action: string }) => entry.action === "Exported attendance").map((entry: { newValue: string }) => entry.newValue)).toEqual(["21 rows", "1 rows"])
  })
})
