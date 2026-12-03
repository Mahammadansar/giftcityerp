// The WhatsApp section of Access: the link, the limits, and which stage notifies whom.
import { randomBytes } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { WhatsAppView } from "../src/shared/api.ts"
import { Hub, setWhatsAppHub } from "../server/whatsapp/hub.ts"
import { MockProvider } from "../server/whatsapp/mock.ts"
import { seed, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>
const section = async (agent: Agent) => (await agent.get("/api/access/whatsapp").expect(200)).body as WhatsAppView
const actions = async (agent: Agent) => ((await agent.get("/api/access/activity").expect(200)).body as { entries: { action: string; target: string; oldValue: string; newValue: string }[] }).entries

async function fresh() {
  await seed()
  sql.prepare("DELETE FROM whatsapp_links").run()
  sql.prepare("DELETE FROM whatsapp_auth").run()
}

describe("who may open the WhatsApp section", () => {
  beforeAll(fresh)

  it("needs whatsapp.manage", async () => {
    for (const role of ["sales_manager", "designer", "accountant"] as const) {
      await (await signInAs(role)).get("/api/access/whatsapp").expect(403)
    }
    await section(await signInAs("ceo"))
    await section(await signInAs("admin"))
  })
})

describe("stage rules", () => {
  beforeAll(fresh)

  it("start with the defaults, named by the company's own role names", async () => {
    const view = await section(await signInAs("admin"))
    expect(view.rules.map((rule) => [rule.stage, rule.label, rule.enabled])).toEqual([
      ["design", "Designer", true],
      ["production", "Production Staff", true],
      ["ready", "Delivery Staff", true],
      ["out_for_delivery", "Delivery Staff", true],
      ["delivered", "The order's salesperson", true],
    ])
    expect(view.rules[0]).toMatchObject({ people: 1, reachable: 0 })
  })

  it("count someone as reachable once they have a number and agreed", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: "+97455512345", whatsappConsent: true }).expect(200)
    expect((await section(admin)).rules[0]).toMatchObject({ people: 1, reachable: 1 })
  })

  it("can be turned off, and a person added, and each change is logged", async () => {
    const admin = await signInAs("admin")
    const rules = (await section(admin)).rules.map(({ stage, kind, targetId, enabled }) => ({ stage, kind, targetId, enabled: stage === "design" ? false : enabled }))
    const view = (await admin.put("/api/access/whatsapp/rules").send({ rules: [...rules, { stage: "qc", kind: "user", targetId: "u-pm", enabled: true }] }).expect(200)).body as WhatsAppView
    expect(view.rules.find((rule) => rule.stage === "design")!.enabled).toBe(false)
    expect(view.rules.find((rule) => rule.stage === "qc")).toMatchObject({ kind: "user", targetId: "u-pm", label: "Khalid Al-Mannai", enabled: true })
    const log = await actions(admin)
    expect(log.slice(0, 2).map(({ action, target, oldValue, newValue }) => [action, target, oldValue, newValue]).sort()).toEqual([
      ["Changed WhatsApp rule", "Design: Designer", "On", "Off"],
      ["Changed WhatsApp rule", "Quality check: Khalid Al-Mannai", "No rule", "On"],
    ])
  })

  it("refuse a customer role, a customer login, a repeat, and an empty list", async () => {
    const admin = await signInAs("admin")
    const send = (rules: unknown[]) => admin.put("/api/access/whatsapp/rules").send({ rules }).expect(400)
    await send([{ stage: "design", kind: "role", targetId: "customer", enabled: true }])
    await send([{ stage: "design", kind: "user", targetId: "u-faisal", enabled: true }])
    await send([{ stage: "design", kind: "sales_owner", enabled: true }, { stage: "design", kind: "sales_owner", enabled: false }])
    await send([])
  })
})

describe("sending limits", () => {
  beforeAll(fresh)

  it("start at 30 an hour and 150 a day, and stay within 60 and 300", async () => {
    const admin = await signInAs("admin")
    expect((await section(admin)).limits).toEqual({ hourly: 30, daily: 150, maxHourly: 60, maxDaily: 300 })
    await admin.patch("/api/access/whatsapp/limits").send({ hourly: 61 }).expect(400)
    await admin.patch("/api/access/whatsapp/limits").send({ daily: 301 }).expect(400)
    await admin.patch("/api/access/whatsapp/limits").send({ hourly: 40, daily: 20 }).expect(400)
    const view = (await admin.patch("/api/access/whatsapp/limits").send({ hourly: 20, daily: 100 }).expect(200)).body as WhatsAppView
    expect(view.limits).toMatchObject({ hourly: 20, daily: 100 })
    expect((await actions(admin))[0]).toMatchObject({ action: "Changed WhatsApp limits", oldValue: "30 an hour, 150 a day", newValue: "20 an hour, 100 a day" })
  })
})

describe("linking from Access", () => {
  const provider = new MockProvider({ scanAfterMs: 0 })
  beforeAll(async () => {
    await fresh()
    setWhatsAppHub(new Hub({ provider, secret: randomBytes(32), startGapMs: 0 }))
  })
  afterAll(() => setWhatsAppHub(null))

  it("shows a QR code to scan, and the linked number masked once scanned", async () => {
    const admin = await signInAs("admin")
    const linking = (await admin.post("/api/access/whatsapp/link").expect(200)).body as WhatsAppView
    expect(linking.status).toBe("connecting")
    expect(linking.provider).toBe("mock")
    let view = await section(admin)
    for (let tries = 0; !view.qr && tries < 50; tries += 1) view = await section(admin)
    expect(view.qr).toMatch(/^<svg/)
    await provider.scan()
    for (let tries = 0; view.status !== "connected" && tries < 50; tries += 1) view = await section(admin)
    expect(view).toMatchObject({ status: "connected", numberHint: "•••• 0000", qr: "" })
  })

  it("unlinks", async () => {
    const admin = await signInAs("admin")
    const view = (await admin.post("/api/access/whatsapp/unlink").expect(200)).body as WhatsAppView
    expect(view).toMatchObject({ status: "not_linked", numberHint: "" })
  })

  it("is refused when the server runs no WhatsApp", async () => {
    setWhatsAppHub(null)
    const admin = await signInAs("admin")
    expect((await section(admin)).available).toBe(false)
    expect((await admin.post("/api/access/whatsapp/link").expect(503)).body.error).toBe("WhatsApp is not running on this server.")
  })
})
