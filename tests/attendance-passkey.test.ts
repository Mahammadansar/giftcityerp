import { afterEach, describe, expect, it, vi } from "vitest"
import { at, check, fresh, INSIDE, openApp, person, thumb, userId } from "./attendance-kit.ts"
import { authenticator } from "./authenticator.ts"
import { signInAs, sql } from "./server.ts"

afterEach(() => vi.useRealTimers())

const records = () => sql.prepare("SELECT * FROM attendance_records").all()

describe("setting up a phone", () => {
  it("needs an administrator to open it, and is used once", async () => {
    const admin = await fresh()
    const ravi = await openApp(await signInAs("production_staff"))
    await ravi.post("/api/check-in/phone/options").expect(403)

    await admin.post(`/api/attendance/people/${await userId(ravi)}/allow-phone`).expect(200)
    const phone = authenticator()
    const { body } = await ravi.post("/api/check-in/phone/options").expect(200)
    expect(body.authenticatorSelection).toMatchObject({ authenticatorAttachment: "platform", userVerification: "required" })
    const done = await ravi.post("/api/check-in/phone").send({ response: phone.register(body.challenge) }).expect(201)
    expect(done.body.phone).toBe("registered")
    await ravi.post("/api/check-in/phone/options").expect(409)
  })

  it("closes after a day", async () => {
    const admin = await fresh()
    const ravi = await openApp(await signInAs("production_staff"))
    await admin.post(`/api/attendance/people/${await userId(ravi)}/allow-phone`).expect(200)
    at("2026-12-22T08:00")
    await ravi.post("/api/check-in/phone/options").expect(403)
  })

  it("refuses an answer with no fingerprint or PIN, or from another site", async () => {
    const admin = await fresh()
    const ravi = await openApp(await signInAs("production_staff"))
    await admin.post(`/api/attendance/people/${await userId(ravi)}/allow-phone`).expect(200)
    for (const lie of [{ verified: false }, { origin: "https://evil.example" }, { rpId: "evil.example" }]) {
      const { body } = await ravi.post("/api/check-in/phone/options").expect(200)
      await ravi.post("/api/check-in/phone").send({ response: authenticator().register(body.challenge, lie) }).expect(401)
    }
    expect(sql.prepare("SELECT * FROM passkeys").all()).toEqual([])
  })

  it("can be reset for a lost phone, and the old phone then stops working", async () => {
    const admin = await fresh()
    const ravi = await person(admin, "production_staff")
    await admin.post(`/api/attendance/people/${ravi.id}/reset-phone`).expect(200)
    await ravi.agent.post("/api/check-in/check/options").send({ action: "in" }).expect(409)

    const next = authenticator()
    const { body } = await ravi.agent.post("/api/check-in/phone/options").expect(200)
    await ravi.agent.post("/api/check-in/phone").send({ response: next.register(body.challenge) }).expect(201)
    const stale = await thumb(ravi, "in")
    await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: stale }).expect(401)
    expect((await check({ agent: ravi.agent, phone: next }, "in")).status).toBe(200)
  })
})

describe("the thumb check", () => {
  it("accepts each answer once", async () => {
    const admin = await fresh()
    const ravi = await person(admin, "production_staff")
    const response = await thumb(ravi, "in")
    await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response }).expect(200)
    await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response }).expect(409)
    // An old answer against a new challenge.
    await ravi.agent.post("/api/check-in/check/options").send({ action: "in" }).expect(200)
    await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response }).expect(401)
  })

  it("lasts two minutes, and belongs to one action and one session", async () => {
    const admin = await fresh()
    const ravi = await person(admin, "production_staff")
    const late = await thumb(ravi, "in")
    at("2026-12-21T07:58")
    await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: late }).expect(409)

    await ravi.agent.post("/api/check-in/check/verify").send({ action: "out", response: await thumb(ravi, "in") }).expect(409)

    const other = await openApp(await signInAs("production_staff"))
    await other.post("/api/check-in/check/verify").send({ action: "in", response: await thumb(ravi, "in") }).expect(409)

    const { body } = await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: await thumb(ravi, "in") }).expect(200)
    await other.post("/api/check-in/check").send({ ticket: body.ticket, ...INSIDE }).expect(409)
    expect(records()).toEqual([])
  })

  it("gives a ticket that is spent once", async () => {
    const admin = await fresh()
    const ravi = await person(admin, "production_staff")
    const { body } = await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: await thumb(ravi, "in") }).expect(200)
    await ravi.agent.post("/api/check-in/check").send({ ticket: body.ticket, ...INSIDE }).expect(200)
    await ravi.agent.post("/api/check-in/check").send({ ticket: body.ticket, ...INSIDE }).expect(409)
    await ravi.agent.post("/api/check-in/check").send({ ticket: "made-up", ...INSIDE }).expect(409)
    expect(records()).toHaveLength(1)
  })

  it("refuses another phone, no verification, or another site, and logs the try", async () => {
    const admin = await fresh()
    const ravi = await person(admin, "production_staff")
    const aisha = await person(admin, "designer")
    for (const lie of [{ verified: false }, { origin: "https://evil.example" }]) {
      await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: await thumb(ravi, "in", lie) }).expect(401)
    }
    await ravi.agent.post("/api/check-in/check/verify").send({ action: "in", response: await thumb({ agent: ravi.agent, phone: aisha.phone }, "in") }).expect(401)
    const { body } = await admin.get("/api/attendance/refused").expect(200)
    expect(body.tries.map((entry: { reason: string }) => entry.reason)).toEqual(Array(3).fill("Passkey check did not pass"))
    expect(records()).toEqual([])
  })

  it("is limited to ten tries in ten minutes", async () => {
    const admin = await fresh()
    const ravi = await person(admin, "production_staff")
    // Setting up the phone was the first try.
    for (let i = 0; i < 9; i++) await ravi.agent.post("/api/check-in/check/options").send({ action: "in" }).expect(200)
    await ravi.agent.post("/api/check-in/check/options").send({ action: "in" }).expect(429)
    at("2026-12-21T08:06")
    await ravi.agent.post("/api/check-in/check/options").send({ action: "in" }).expect(200)
  })
})
