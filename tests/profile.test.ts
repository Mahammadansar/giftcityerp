// The signed-in person's own profile: only ever themselves, only name and WhatsApp agreement editable,
// a password change that needs the current one, and an employee's withdrawal that no admin can override.
import { randomBytes } from "node:crypto"
import request from "supertest"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { tenantData } from "../server/data/tenant.ts"
import { loadLink } from "../server/data/whatsapp.ts"
import { Hub, setWhatsAppHub } from "../server/whatsapp/hub.ts"
import { MockProvider } from "../server/whatsapp/mock.ts"
import { Sender, setWhatsAppSender } from "../server/whatsapp/sender.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessUsers, AuditEntry, ProfileView } from "../src/shared/api.ts"
import { canOpen, menuFor, PROFILE } from "../src/shared/navigation.ts"
import type { User } from "../src/types.ts"
import { app, orderId, seed, signIn, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signIn>>
const NUMBER = "+97455512345"
const AISHA = "aisha@giftcity.qa"

const profile = async (agent: Agent) => (await agent.get("/api/profile").expect(200)).body as ProfileView
const me = async (agent: Agent) => (await agent.get("/api/auth/me").expect(200)).body.user as User
const activity = async () => ((await (await signInAs("admin")).get("/api/access/activity").expect(200)).body as { entries: AuditEntry[] }).entries
const managed = async (admin: Agent, id: string) => ((await admin.get("/api/access/users").expect(200)).body as AccessUsers).users.find((user) => user.id === id)!
const row = (id: string) => sql.prepare("SELECT name, phone, role, title, email, active, customer_id, whatsapp_consent_at, whatsapp_consent_by, whatsapp_withdrawn_at FROM users WHERE id = ?").get(id) as Record<string, unknown>

describe("opening the profile", () => {
  beforeAll(seed)

  it("needs a session", async () => {
    await request(app).get("/api/profile").expect(401)
    await request(app).patch("/api/profile").send({ name: "Nobody" }).expect(401)
  })

  it("shows a staff member their role, what it lets them do in plain words, and their stage notices", async () => {
    const view = await profile(await signIn(AISHA))
    expect(view.name).toBe("Aisha Khan")
    expect(view.staff).toMatchObject({ email: AISHA, title: "Designer", roleName: "Designer" })
    expect(view.staff!.permissions.map((entry) => entry.label)).toContain("From “Design”")
    expect(view.staff!.permissions.map((entry) => entry.label)).not.toContain("Manage users")
    expect(view.staff!.whatsapp.stages).toEqual([{ stage: "design", label: "Design" }])
  })

  it("marks a permission limited to the person's own records", async () => {
    const view = await profile(await signInAs("sales_executive"))
    expect(view.staff!.permissions.find((entry) => entry.label === "See orders")).toMatchObject({ own: true })
  })

  it("shows a customer login its name and nothing else", async () => {
    expect(await profile(await signInAs("customer"))).toEqual({ name: expect.any(String), staff: null })
  })

  it("has no route that takes a user id", async () => {
    const admin = await signInAs("admin")
    await admin.get("/api/profile/u-ceo").expect(404)
    await admin.patch("/api/profile/u-ceo").send({ name: "Taken" }).expect(404)
    await admin.post("/api/profile/u-ceo/password").send({ currentPassword: DEMO_PASSWORD, newPassword: "another-pass" }).expect(404)
    expect(row("u-ceo").name).toBe("Layla Al-Thani")
  })

  it("never sends the company's WhatsApp number, only whether it is linked", async () => {
    await tenantData("giftcity").upsert("whatsapp_links", { status: "connected", number_hint: "•••• 4567" }, [])
    for (const agent of [await signIn(AISHA), await signInAs("admin"), await signInAs("customer")]) {
      const body = JSON.stringify(await profile(agent))
      expect(body).not.toContain("4567")
      expect(body).not.toContain("numberHint")
    }
    expect((await profile(await signIn(AISHA))).staff!.whatsapp.companyLinked).toBe(true)
    await seed()
  })
})

describe("reaching the profile page", () => {
  beforeAll(seed)

  it.each(["ceo", "admin", "designer", "delivery", "accountant", "customer"] as const)("%s can open it, and it is not in the side menu", async (role) => {
    const user = await me(await signInAs(role))
    expect(canOpen(user, PROFILE)).toBe(true)
    expect(canOpen(user, `${PROFILE}/`)).toBe(true)
    expect(menuFor(user).map((entry) => entry.path)).not.toContain(PROFILE)
  })

  it("opens for a role that has no screens at all", async () => {
    const owner = await signInAs("ceo")
    const created = await owner.post("/api/access/roles").send({ name: "Empty", permissions: {} }).expect(201)
    const role = created.body.roles.find((entry: { name: string }) => entry.name === "Empty")
    await owner.post("/api/access/users").send({ name: "Empty", email: "empty@giftcity.qa", role: role.id, password: DEMO_PASSWORD }).expect(201)
    const agent = await signIn("empty@giftcity.qa")
    expect(canOpen(await me(agent), PROFILE)).toBe(true)
    expect((await profile(agent)).staff!.permissions).toEqual([])
    await seed()
  })
})

describe("changing your own details", () => {
  beforeAll(seed)

  it("changes the display name, and logs the old and new name", async () => {
    const aisha = await signIn(AISHA)
    expect((await aisha.patch("/api/profile").send({ name: "  Aisha K.  " }).expect(200)).body.name).toBe("Aisha K.")
    expect((await me(aisha)).name).toBe("Aisha K.")
    expect((await activity())[0]).toMatchObject({ actor: "Aisha Khan", action: "Changed user name", oldValue: "Aisha Khan", newValue: "Aisha K." })
    await aisha.patch("/api/profile").send({ name: "Aisha Khan" }).expect(200)
  })

  it.each([
    ["phone", NUMBER],
    ["role", "admin"],
    ["title", "Administrator"],
    ["email", "taken@giftcity.qa"],
    ["active", false],
    ["customerId", "c-abc"],
    ["id", "u-ceo"],
    ["userId", "u-ceo"],
    ["permissions", { "users.manage": "all" }],
  ])("refuses %s like any other unknown key, and changes nothing", async (key, value) => {
    const aisha = await signIn(AISHA)
    const before = row("u-des")
    const { body } = await aisha.patch("/api/profile").send({ [key]: value }).expect(400)
    expect(body.error).toBe(`The change cannot include "${key}". Allowed: name, whatsappConsent.`)
    // Sent together with an allowed key, the whole request is still refused.
    await aisha.patch("/api/profile").send({ name: "Changed", [key]: value }).expect(400)
    expect(row("u-des")).toEqual(before)
    expect(row("u-ceo").name).toBe("Layla Al-Thani")
  })

  it("refuses an empty name and an empty change", async () => {
    const aisha = await signIn(AISHA)
    await aisha.patch("/api/profile").send({ name: "   " }).expect(400)
    await aisha.patch("/api/profile").send({}).expect(400)
  })

  it("changes only the person's own company", async () => {
    await restoreSample("pearl")
    const dana = await signIn("dana@pearlprints.example")
    await dana.patch("/api/profile").send({ name: "Dana P." }).expect(200)
    expect(sql.prepare("SELECT tenant_id FROM users WHERE name = 'Dana P.'").all()).toEqual([{ tenant_id: "pearl" }])
    expect(JSON.stringify(await activity())).not.toContain("Dana P.")
  })
})

describe("changing your own password", () => {
  beforeEach(seed)

  it("needs the current password, and a wrong one keeps the person signed in", async () => {
    const aisha = await signIn(AISHA)
    const { body } = await aisha.post("/api/profile/password").send({ currentPassword: "not-the-password", newPassword: "a-new-password" }).expect(403)
    expect(body.error).toBe("Your current password is not right.")
    await aisha.post("/api/profile/password").send({ newPassword: "a-new-password" }).expect(403)
    await me(aisha)
  })

  it("keeps the app's password rules", async () => {
    const aisha = await signIn(AISHA)
    expect((await aisha.post("/api/profile/password").send({ currentPassword: DEMO_PASSWORD, newPassword: "short" }).expect(400)).body.error).toBe("The password needs at least 8 characters.")
    expect((await aisha.post("/api/profile/password").send({ currentPassword: DEMO_PASSWORD, newPassword: "é".repeat(40) }).expect(400)).body.error).toBe("The password is too long.")
    await aisha.post("/api/profile/password").send({ currentPassword: DEMO_PASSWORD, newPassword: "a-new-password", userId: "u-ceo" }).expect(400)
  })

  it("signs out every other session, keeps this one, and logs it without the password", async () => {
    const aisha = await signIn(AISHA)
    const elsewhere = await signIn(AISHA)
    await aisha.post("/api/profile/password").send({ currentPassword: DEMO_PASSWORD, newPassword: "a-new-password" }).expect(200)
    await me(aisha)
    await elsewhere.get("/api/auth/me").expect(401)
    await request(app).post("/api/auth/login").send({ email: AISHA, password: DEMO_PASSWORD }).expect(401)
    await request(app).post("/api/auth/login").send({ email: AISHA, password: "a-new-password" }).expect(200)
    const entries = await activity()
    expect(entries[0]).toMatchObject({ actor: "Aisha Khan", action: "Changed own password", oldValue: "", newValue: "" })
    expect(JSON.stringify(entries)).not.toContain("a-new-password")
  })
})

describe("the WhatsApp agreement", () => {
  beforeEach(seed)

  it("shows the employee an agreement an admin recorded, with their number read only", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: NUMBER, whatsappConsent: true }).expect(200)
    const { whatsapp } = (await profile(await signIn(AISHA))).staff!
    expect(whatsapp).toMatchObject({ phone: NUMBER, consent: { by: "Yousef Al-Emadi" }, withdrawn: false })
  })

  it("lets the employee turn it off, recording who and when, with the number masked in the log", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: NUMBER, whatsappConsent: true }).expect(200)
    const aisha = await signIn(AISHA)
    const view = (await aisha.patch("/api/profile").send({ whatsappConsent: false }).expect(200)).body as ProfileView
    expect(view.staff!.whatsapp).toMatchObject({ consent: null, withdrawn: true })
    expect(Date.parse(row("u-des").whatsapp_withdrawn_at as string)).not.toBeNaN()
    const entries = await activity()
    expect(entries[0]).toMatchObject({ actor: "Aisha Khan", action: "Removed WhatsApp agreement", oldValue: "Agreed", newValue: "Not agreed" })
    expect(JSON.stringify(entries)).not.toContain("55512345")
  })

  it("can never be turned back on by an admin after the employee withdrew, even with a new number", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: NUMBER, whatsappConsent: true }).expect(200)
    await (await signIn(AISHA)).patch("/api/profile").send({ whatsappConsent: false }).expect(200)
    const refusal = "Aisha Khan turned off WhatsApp messages. Only they can turn them back on, from their profile."
    expect((await admin.patch("/api/access/users/u-des").send({ whatsappConsent: true }).expect(409)).body.error).toBe(refusal)
    expect(await managed(admin, "u-des")).toMatchObject({ whatsappConsent: null, whatsappWithdrawn: true })
    // A new number clears nothing the employee chose, and still cannot carry a new agreement.
    await admin.patch("/api/access/users/u-des").send({ phone: "+97466612345" }).expect(200)
    expect((await admin.patch("/api/access/users/u-des").send({ phone: "+97477712345", whatsappConsent: true }).expect(409)).body.error).toBe(refusal)
    // The CEO, who can do everything else, cannot either.
    await (await signInAs("ceo")).patch("/api/access/users/u-des").send({ whatsappConsent: true }).expect(409)
    expect(row("u-des")).toMatchObject({ phone: "+97466612345", whatsapp_consent_at: "" })
  })

  it("is turned back on only by the employee, which clears the withdrawal", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: NUMBER, whatsappConsent: true }).expect(200)
    const aisha = await signIn(AISHA)
    await aisha.patch("/api/profile").send({ whatsappConsent: false }).expect(200)
    const view = (await aisha.patch("/api/profile").send({ whatsappConsent: true }).expect(200)).body as ProfileView
    expect(view.staff!.whatsapp).toMatchObject({ consent: { by: "Aisha Khan" }, withdrawn: false })
    expect(row("u-des").whatsapp_withdrawn_at).toBeNull()
    expect((await activity())[0]).toMatchObject({ actor: "Aisha Khan", action: "Recorded WhatsApp agreement" })
    // An admin taking it off is not the employee's choice, so the admin can tick it again.
    await admin.patch("/api/access/users/u-des").send({ whatsappConsent: false }).expect(200)
    await admin.patch("/api/access/users/u-des").send({ whatsappConsent: true }).expect(200)
  })

  it("needs a number an admin has set, and is for staff only", async () => {
    expect((await (await signIn(AISHA)).patch("/api/profile").send({ whatsappConsent: true }).expect(400)).body.error).toBe("Enter a WhatsApp number before recording the agreement.")
    expect((await (await signInAs("customer")).patch("/api/profile").send({ whatsappConsent: true }).expect(400)).body.error).toBe("WhatsApp notices are for staff accounts only.")
  })
})

// With the mock provider only: nothing here reaches a real WhatsApp.
describe("turning WhatsApp messages off", () => {
  const data = tenantData("giftcity")
  let provider: MockProvider
  let hub: Hub

  async function until(check: () => Promise<boolean> | boolean, what: string) {
    for (let tries = 0; tries < 400; tries += 1) {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error(`Timed out waiting for ${what}.`)
  }

  beforeEach(async () => {
    await seed()
    sql.prepare("DELETE FROM whatsapp_links").run()
    sql.prepare("DELETE FROM whatsapp_auth").run()
    await (await signInAs("admin")).patch("/api/access/users/u-des").send({ phone: NUMBER, whatsappConsent: true }).expect(200)
    provider = new MockProvider({ scanAfterMs: 0 })
    hub = new Hub({ provider, secret: randomBytes(32), startGapMs: 0, retryMs: 5 })
    await hub.link(data, { id: "u-admin", name: "Yousef Al-Emadi" })
    await until(() => hub.qr("giftcity") !== "", "the QR code")
    await provider.scan()
    await until(async () => (await loadLink(data)).status === "connected", "the link")
    setWhatsAppHub(hub)
  })

  afterEach(async () => {
    setWhatsAppSender(null)
    setWhatsAppHub(null)
    await hub.stopAll()
  })

  it("stops a notice already queued for the employee", async () => {
    await (await signInAs("ceo")).post(`/api/orders/${orderId(125)}/override-stage`).send({ stage: "design" }).expect(200)
    expect(sql.prepare("SELECT status FROM notifications WHERE tenant_id = 'giftcity'").all()).toEqual([{ status: "queued" }])
    await (await signIn(AISHA)).patch("/api/profile").send({ whatsappConsent: false }).expect(200)
    await new Sender(hub, { gapMs: [0, 0] }).sweep("giftcity")
    expect(provider.sent).toEqual([])
    expect(sql.prepare("SELECT status FROM notifications WHERE tenant_id = 'giftcity'").all()).toEqual([{ status: "failed" }])
  })

  it("queues nothing new for the employee", async () => {
    await (await signIn(AISHA)).patch("/api/profile").send({ whatsappConsent: false }).expect(200)
    await (await signInAs("ceo")).post(`/api/orders/${orderId(125)}/override-stage`).send({ stage: "design" }).expect(200)
    expect(sql.prepare("SELECT COUNT(*) AS count FROM notifications WHERE tenant_id = 'giftcity'").get()).toEqual({ count: 0 })
  })
})
