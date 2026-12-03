// Who may link WhatsApp and manage notices, and who may see staff phone numbers.
import { beforeAll, describe, expect, it } from "vitest"
import { addNewPermissions } from "../server/data/roles.ts"
import { tenantData } from "../server/data/tenant.ts"
import { canOpen } from "../src/shared/navigation.ts"
import { templateGrants } from "../src/shared/permissions.ts"
import type { AccessUsers } from "../src/shared/api.ts"
import type { User } from "../src/types.ts"
import { seed, signInAs, sql } from "./server.ts"

const me = async (agent: Awaited<ReturnType<typeof signInAs>>) => (await agent.get("/api/auth/me").expect(200)).body.user as User

describe("the whatsapp.manage permission", () => {
  beforeAll(seed)

  it("starts with the owner and admin only", () => {
    expect(templateGrants("ceo")["whatsapp.manage"]).toBe("all")
    expect(templateGrants("admin")["whatsapp.manage"]).toBe("all")
    for (const role of ["sales_manager", "sales_executive", "accountant", "production_manager", "designer", "production_staff", "delivery", "store_manager", "customer"]) {
      expect(templateGrants(role)["whatsapp.manage"]).toBeUndefined()
    }
  })

  it("is offered once to a company made before it existed", async () => {
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'whatsapp.manage'").run()
    sql.prepare("DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key = 'whatsapp.manage'").run()
    await addNewPermissions(tenantData("giftcity"))
    const holders = sql.prepare("SELECT role_id FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'whatsapp.manage' ORDER BY role_id").all()
    expect(holders).toEqual([{ role_id: "admin" }, { role_id: "ceo" }])
  })

  it("opens Access on its own", async () => {
    const owner = await signInAs("ceo")
    await owner.patch("/api/access/roles/accountant").send({ permissions: { "whatsapp.manage": "all" } }).expect(200)
    expect(canOpen(await me(await signInAs("accountant")), "/office/access")).toBe(true)
    await seed()
  })
})

describe("staff WhatsApp numbers and agreement", () => {
  beforeAll(seed)
  const NUMBER = "+97455512345"
  const users = async (agent: Awaited<ReturnType<typeof signInAs>>) => (await agent.get("/api/access/users").expect(200)).body as AccessUsers
  const aisha = async (agent: Awaited<ReturnType<typeof signInAs>>) => (await users(agent)).users.find((user) => user.id === "u-des")!

  it("are set by someone who manages users, who is recorded with the time", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: "+974 5551 2345", whatsappConsent: true }).expect(200)
    const row = await aisha(admin)
    expect(row.phone).toBe(NUMBER)
    expect(row.whatsappConsent).toMatchObject({ by: "Yousef Al-Emadi" })
    expect(Date.parse(row.whatsappConsent!.at)).not.toBeNaN()
  })

  it("are logged with the number masked", async () => {
    const admin = await signInAs("admin")
    const { entries } = (await admin.get("/api/access/activity").expect(200)).body as { entries: { action: string; oldValue: string; newValue: string }[] }
    expect(entries.map((entry) => entry.action)).toEqual(expect.arrayContaining(["Changed WhatsApp number", "Recorded WhatsApp agreement"]))
    expect(JSON.stringify(entries)).not.toContain("5551")
    expect(entries.find((entry) => entry.action === "Changed WhatsApp number")!.newValue).toBe("•••• 2345")
  })

  it("never reach the person's own session or anyone else's", async () => {
    for (const role of ["designer", "ceo", "sales_manager"] as const) {
      const body = JSON.stringify((await (await signInAs(role)).get("/api/auth/me").expect(200)).body)
      expect(body).not.toContain("5551")
      expect(body).not.toContain("whatsappConsent")
      expect(body).not.toContain("whatsapp_consent")
    }
  })

  it("cannot be changed or read without users.manage", async () => {
    const manager = await signInAs("sales_manager")
    await manager.get("/api/access/users").expect(403)
    await manager.patch("/api/access/users/u-des").send({ phone: "+97400000000" }).expect(403)
  })

  it("need the agreement again for a new number", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: "+97466612345" }).expect(200)
    expect(await aisha(admin)).toMatchObject({ phone: "+97466612345", whatsappConsent: null })
  })

  it("refuse an agreement without a number, a number without a country code, and customer accounts", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: "" }).expect(200)
    expect((await admin.patch("/api/access/users/u-des").send({ whatsappConsent: true }).expect(400)).body.error).toBe("Enter a WhatsApp number before recording the agreement.")
    expect((await admin.patch("/api/access/users/u-des").send({ phone: "55512345" }).expect(400)).body.error).toMatch(/must start with \+/)
    const customer = (await users(admin)).users.find((user) => user.role === "customer")!
    expect((await admin.patch(`/api/access/users/${customer.id}`).send({ phone: NUMBER }).expect(400)).body.error).toBe("WhatsApp notices are for staff accounts only.")
  })

  it("can be withdrawn, which is logged", async () => {
    const admin = await signInAs("admin")
    await admin.patch("/api/access/users/u-des").send({ phone: NUMBER, whatsappConsent: true }).expect(200)
    await admin.patch("/api/access/users/u-des").send({ whatsappConsent: false }).expect(200)
    expect(await aisha(admin)).toMatchObject({ phone: NUMBER, whatsappConsent: null })
    const { entries } = (await admin.get("/api/access/activity").expect(200)).body as { entries: { action: string }[] }
    expect(entries[0]!.action).toBe("Removed WhatsApp agreement")
  })
})
