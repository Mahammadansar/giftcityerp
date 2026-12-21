// Shared setup for the attendance tests: an office in Gift City, and staff with a phone each.
import { expect, vi } from "vitest"
import { loadSettings, saveSettings } from "../server/data/settings.ts"
import { tenantData } from "../server/data/tenant.ts"
import { resetLimits } from "../server/rate-limit.ts"
import type { Role } from "../src/types.ts"
import { authenticator, type Lie } from "./authenticator.ts"
import { seed, signInAs, sql } from "./server.ts"

export const OFFICE = { latitude: 25.2854, longitude: 51.531 }
/** About 1.1 km north of the office. */
export const AWAY = { latitude: 25.2954, longitude: 51.531 }
export const INSIDE = { ...OFFICE, accuracy: 20 }

type Agent = Awaited<ReturnType<typeof signInAs>>

/** Sets the server's clock. Qatar is three hours ahead of UTC. 2026-12-21 is a Monday. */
export const at = (local: string) => vi.setSystemTime(new Date(`${local}:00+03:00`))

export async function fresh(now = "2026-12-21T07:55") {
  vi.useFakeTimers({ toFake: ["Date"] })
  at(now)
  resetLimits()
  await seed()
  // A restore keeps a company's offices and rules, so each test clears them.
  sql.exec("DELETE FROM attendance_offices; DELETE FROM attendance_rules")
  const data = tenantData("giftcity")
  await saveSettings(data, { ...(await loadSettings(data)), timezone: "Asia/Qatar" })
  const admin = await signInAs("admin")
  await admin.post("/api/attendance/offices").send({ name: "Office", ...OFFICE, radiusM: 150 }).expect(201)
  return admin
}

export const userId = async (agent: Agent) => (await agent.get("/api/auth/me").expect(200)).body.user.id as string

/** Signs this same browser in to the attendance app too, which keeps its own session. */
export async function openApp(agent: Agent) {
  const { email } = (await agent.get("/api/auth/me").expect(200)).body.user as { email: string }
  await agent.post("/api/check-in/login").send({ email, password: "giftcity" }).expect(200)
  return agent
}

export async function person(admin: Agent, role: Role) {
  const agent = await openApp(await signInAs(role))
  const id = await userId(agent)
  await admin.post(`/api/attendance/people/${id}/allow-phone`).expect(200)
  const phone = authenticator()
  const { body } = await agent.post("/api/check-in/phone/options").expect(200)
  await agent.post("/api/check-in/phone").send({ response: phone.register(body.challenge) }).expect(201)
  return { agent, id, phone }
}

export async function thumb(who: { agent: Agent; phone: ReturnType<typeof authenticator> }, action: "in" | "out", lie: Lie = {}) {
  const { body } = await who.agent.post("/api/check-in/check/options").send({ action }).expect(200)
  return who.phone.answer(body.challenge, lie)
}

/** The thumb check, then "Yes" with a location. Resolves to the server's answer to "Yes". */
export async function check(who: Parameters<typeof thumb>[0], action: "in" | "out", reading: object = INSIDE) {
  const verified = await who.agent.post("/api/check-in/check/verify").send({ action, response: await thumb(who, action) })
  expect(verified.status).toBe(200)
  return who.agent.post("/api/check-in/check").send({ ticket: verified.body.ticket, ...reading })
}
