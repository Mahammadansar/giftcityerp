// "Can receive now": one server decision, with the reason in plain words, shown for each person.
import { randomBytes } from "node:crypto"
import { afterEach, describe, expect, it } from "vitest"
import type { AccessUsers } from "../src/shared/api.ts"
import type { User } from "../src/types.ts"
import { tenantData } from "../server/data/tenant.ts"
import { loadLink, type Contact } from "../server/data/whatsapp.ts"
import { Hub, setWhatsAppHub } from "../server/whatsapp/hub.ts"
import { MockProvider } from "../server/whatsapp/mock.ts"
import type { LinkStatus } from "../server/whatsapp/provider.ts"
import { canReceive, readiness } from "../server/whatsapp/rules.ts"
import { seed, signInAs, sql } from "./server.ts"

const staff = { id: "u", name: "Aisha", kind: "staff", active: true } as User
const contact: Contact = { phone: "+97455500001", consentAt: "2026-12-01", consentBy: "Admin", withdrawnAt: "" }
const connected = { running: true, status: "connected" as LinkStatus }

describe("the reasons", () => {
  it.each([
    ["a customer login", { ...staff, kind: "customer" }, contact, connected, "This is a customer login. Customers do not get WhatsApp messages."],
    ["a disabled account", { ...staff, active: false }, contact, connected, "The account is disabled."],
    ["no number", staff, { ...contact, phone: "" }, connected, "There is no WhatsApp number."],
    ["no record at all", staff, undefined, connected, "There is no WhatsApp number."],
    ["messages turned off", staff, { ...contact, consentAt: "", withdrawnAt: "2026-12-02" }, connected, "The person turned WhatsApp messages off."],
    ["no agreement", staff, { ...contact, consentAt: "" }, connected, "The person has not agreed to receive WhatsApp messages."],
    ["WhatsApp not running", staff, contact, { running: false, status: "connected" as LinkStatus }, "WhatsApp is not running on this server."],
    ["the company number reconnecting", staff, contact, { running: true, status: "connecting" as LinkStatus }, "The company's WhatsApp number is reconnecting. Try again in a minute."],
    ["the company number not linked", staff, contact, { running: true, status: "not_linked" as LinkStatus }, "The company's WhatsApp number is not linked yet."],
    ["the company number logged out", staff, contact, { running: true, status: "logged_out" as LinkStatus }, "The company's WhatsApp number is not linked yet."],
  ])("says why for %s", (_name, user, details, line, reason) => {
    expect(readiness(user as User, details, line)).toEqual({ canReceive: false, reason })
  })

  it("says yes, with no reason, when everything is in place", () => {
    expect(readiness(staff, contact, connected)).toEqual({ canReceive: true, reason: "" })
  })

  it("never says yes where the sender would refuse, over every combination", () => {
    for (const kind of ["staff", "customer"] as const) for (const active of [true, false]) for (const phone of ["", "+97455500001"]) for (const consentAt of ["", "2026-12-01"]) for (const withdrawnAt of ["", "2026-12-02"]) for (const running of [true, false]) for (const status of ["not_linked", "connecting", "connected", "logged_out"] as const) {
      const user = { ...staff, kind, active } as User
      const details: Contact = { phone, consentAt, consentBy: "Admin", withdrawnAt }
      const answer = readiness(user, details, { running, status })
      expect(answer.canReceive).toBe(canReceive(user, details) && !withdrawnAt && running && status === "connected")
      expect(Boolean(answer.reason)).toBe(!answer.canReceive)
    }
  })
})

describe("in the users list", () => {
  let hub: Hub | undefined
  afterEach(async () => {
    setWhatsAppHub(null)
    await hub?.stopAll()
    hub = undefined
  })

  const users = async () => ((await (await signInAs("admin")).get("/api/access/users").expect(200)).body as AccessUsers).users
  const now = async (id: string) => (await users()).find((user) => user.id === id)!.whatsappNow

  it("follows each person's setup and the company's link, and never carries a number", async () => {
    await seed()
    sql.prepare("DELETE FROM whatsapp_links").run()
    const admin = await signInAs("admin")
    expect(await now("u-des")).toEqual({ canReceive: false, reason: "There is no WhatsApp number." })
    await admin.patch("/api/access/users/u-des").send({ phone: "+97455500001", whatsappConsent: false }).expect(200)
    expect(await now("u-des")).toEqual({ canReceive: false, reason: "The person has not agreed to receive WhatsApp messages." })
    await admin.patch("/api/access/users/u-des").send({ phone: "+97455500001", whatsappConsent: true }).expect(200)
    // Not running on this server at all.
    expect((await now("u-des")).reason).toBe("WhatsApp is not running on this server.")

    const provider = new MockProvider({ scanAfterMs: 0 })
    hub = new Hub({ provider, secret: randomBytes(32), startGapMs: 0, retryMs: 5 })
    setWhatsAppHub(hub)
    expect((await now("u-des")).reason).toBe("The company's WhatsApp number is not linked yet.")
    const data = tenantData("giftcity")
    await hub.link(data, { id: "u-admin", name: "Yousef Al-Emadi" })
    for (let tries = 0; tries < 400 && hub.qr("giftcity") === ""; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    await provider.scan()
    for (let tries = 0; tries < 400 && (await loadLink(data)).status !== "connected"; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await now("u-des")).toEqual({ canReceive: true, reason: "" })

    // A customer login, and a disabled account.
    expect((await now("u-faisal")).reason).toContain("customer login")
    await admin.patch("/api/access/users/u-des").send({ active: false }).expect(200)
    expect(await now("u-des")).toEqual({ canReceive: false, reason: "The account is disabled." })
    // Nothing in the list is a full number for anyone but the person being edited, as before: the new field has none.
    expect(Object.keys((await users())[0]!.whatsappNow).sort()).toEqual(["canReceive", "reason"])
  })
})
