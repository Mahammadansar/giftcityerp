import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Database from "better-sqlite3"
import type { Server } from "node:http"
import request from "supertest"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { backupBeforeAttendance } from "../server/data/attendance-upgrade.ts"
import { addNewPermissions } from "../server/data/roles.ts"
import { tenantData } from "../server/data/tenant.ts"
import { startDemo } from "../server/demo.ts"
import { resetLimits, SIGN_IN } from "../server/rate-limit.ts"
import { DEMO_PASSWORD, DEMO_USERS } from "../src/data/demo.ts"
import { check, openApp } from "./attendance-kit.ts"
import { authenticator } from "./authenticator.ts"
import { app, seed, signInAs, sql } from "./server.ts"

afterEach(() => vi.useRealTimers())

describe("the upgrade", () => {
  it("saves a copy first, only for a database with records and no attendance tables", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "attendance-upgrade-"))
    const database = new Database(path.join(dir, "old.sqlite"))
    const backups = path.join(dir, "backups")
    try {
      expect(backupBeforeAttendance(database, backups)).toBeNull()
      database.exec("CREATE TABLE users (id TEXT); INSERT INTO users VALUES ('a')")
      const copy = new Database(backupBeforeAttendance(database, backups)!.backup, { readonly: true })
      expect(copy.prepare("SELECT id FROM users").all()).toEqual([{ id: "a" }])
      copy.close()
      database.exec("CREATE TABLE attendance_records (id TEXT)")
      expect(backupBeforeAttendance(database, backups)).toBeNull()
    } finally {
      database.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it("gives the new keys once, and checking in also to a company's own staff roles", async () => {
    await seed()
    sql.exec(`INSERT INTO roles (tenant_id, id, name, kind) VALUES ('giftcity','role-hr','HR','staff'), ('giftcity','role-buyer','Buyer','customer');
      DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission LIKE 'attendance.%';
      DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key LIKE 'attendance.%'`)
    const held = (role: string) =>
      (sql.prepare("SELECT permission FROM role_permissions WHERE tenant_id = 'giftcity' AND role_id = ? AND permission LIKE 'attendance.%' ORDER BY permission").all(role) as { permission: string }[]).map((row) => row.permission.slice(11))
    await addNewPermissions(tenantData("giftcity"))
    expect(held("role-hr")).toEqual(["mark"])
    expect(held("role-buyer")).toEqual([])
    expect(held("customer")).toEqual([])
    expect(held("designer")).toEqual(["mark"])
    expect(held("admin")).toEqual(["export", "manage", "mark", "settings", "view"])
    sql.exec("DELETE FROM role_permissions WHERE role_id = 'role-hr'")
    await addNewPermissions(tenantData("giftcity"))
    expect(held("role-hr")).toEqual([])
  })
})

describe("the demo", { timeout: 60_000 }, () => {
  it("lets a sample user set up a phone and check in at once", async () => {
    sql.pragma("foreign_keys = OFF")
    for (const { name } of sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) sql.exec(`DELETE FROM ${name}`)
    sql.pragma("foreign_keys = ON")
    resetLimits()
    expect(await startDemo({ DEMO_MODE: "1" })).toBe(true)
    // The logo goes out with every sign-in. It is not under test, and on some Windows machines
    // an answer that size sometimes never arrives over loopback, which stalls the tests that follow.
    sql.exec("UPDATE tenant_settings SET data = json_set(data, '$.branding.logo', '')")

    const ravi = await openApp(await signInAs("production_staff"))
    expect((await ravi.get("/api/check-in/me").expect(200)).body.phone).toBe("setup")
    const phone = authenticator()
    const { body } = await ravi.post("/api/check-in/phone/options").expect(200)
    await ravi.post("/api/check-in/phone").send({ response: phone.register(body.challenge) }).expect(201)
    expect((await check({ agent: ravi, phone }, "in")).body.message).toContain("Sample office (change me)")
    // Restoring the sample keeps the company's offices, and the demo still checks people in.
    const admin = await signInAs("admin")
    sql.exec("UPDATE attendance_offices SET latitude = 25.3 WHERE tenant_id = 'giftcity'")
    vi.stubEnv("DEMO_MODE", "1")
    await admin.post("/api/db/reset").expect(200)
    vi.unstubAllEnvs()
    sql.exec("UPDATE tenant_settings SET data = json_set(data, '$.branding.logo', '')")
    const again = await openApp(await signInAs("production_staff"))
    expect((await again.get("/api/check-in/me").expect(200)).body.phone).toBe("setup")
    expect(sql.prepare("SELECT latitude FROM attendance_offices WHERE tenant_id = 'giftcity'").all()).toEqual([{ latitude: 25.3 }])
    expect(sql.prepare("SELECT * FROM attendance_offices WHERE tenant_id = 'giftcity'").all()).toHaveLength(1)
    expect(sql.prepare("SELECT * FROM attendance_records WHERE tenant_id = 'giftcity'").all()).toEqual([])
  })
})

// Each sign-in hashes a password, so a row of them takes a while.
describe("the sign-in limit", { timeout: 60_000 }, () => {
  const [first, second] = DEMO_USERS
  // One listening server for the whole row of tries.
  let server: Server
  beforeAll(() => void (server = app.listen(0)))
  afterAll(() => void server.close())
  const login = (email: string, password = DEMO_PASSWORD, ip = "10.0.0.1") => request(server).post("/api/auth/login").set("X-Forwarded-For", ip).send({ email, password })

  it("pauses one account on one device briefly, and nothing else", async () => {
    await seed()
    resetLimits()
    vi.useFakeTimers({ toFake: ["Date"] })
    for (let i = 0; i < SIGN_IN.free; i++) await login(first!.email, "wrong").expect(401)
    const paused = await login(first!.email).expect(429)
    expect(paused.body.error).toBe("Too many tries. Wait 30 seconds and try again.")
    await login(first!.email, DEMO_PASSWORD, "10.0.0.2").expect(200)
    await login(second!.email).expect(200)
    // Pressing again during the pause does not lengthen it.
    vi.advanceTimersByTime(SIGN_IN.pauseMs - 1000)
    await login(first!.email).expect(429)
    vi.advanceTimersByTime(1000)
    await login(first!.email).expect(200)
    await login(first!.email, "wrong").expect(401)
  })

  it("never counts a sign-in that works, so the sample cards keep working", async () => {
    resetLimits()
    for (let i = 0; i < 12; i++) await login(first!.email).expect(200)
  })
})
