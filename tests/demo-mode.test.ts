// Demo mode loads the sample companies into an empty database, and never touches one that has a company.
// Loading the samples hashes every sample password, so a busy computer gets longer than the usual five seconds.
import bcrypt from "bcrypt"
import { describe, expect, it } from "vitest"
import { insertTenant, listTenants } from "../server/data/tenants.ts"
import { loadSettings, saveSettings } from "../server/data/settings.ts"
import { tenantData } from "../server/data/tenant.ts"
import { startDemo } from "../server/demo.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import { accountFor, sql } from "./server.ts"

const count = () => (sql.prepare("SELECT COUNT(*) AS n FROM tenants").get() as { n: number }).n

describe("demo mode", { timeout: 30_000 }, () => {
  it("does nothing unless it is switched on", async () => {
    for (const env of [{}, { DEMO_MODE: "0" }, { DEMO_MODE: "true" }]) expect(await startDemo(env)).toBe(false)
    expect(count()).toBe(0)
  })

  it("loads both sample companies into an empty database, and Gift City gets its own invoice details and logo", async () => {
    expect(await startDemo({ DEMO_MODE: "1" })).toBe(true)
    expect((await listTenants()).map((tenant) => tenant.id).toSorted()).toEqual(["giftcity", "pearl"])
    const gift = await loadSettings(tenantData("giftcity"))
    expect(gift).toMatchObject({ legalName: "GIFT CITY MURRAH", registrationNo: "CR 128469", shortYear: true, branding: { invoiceColor: "#5a1420" } })
    expect(gift.branding.logo).toMatch(/^data:image\/png;base64,/)
    expect((await loadSettings(tenantData("pearl"))).branding.logo).toBe("")
  })

  // Not through the API: Gift City's logo makes every sign-in answer a quarter of a megabyte, which the test client resets now and then.
  it("loads the sample accounts with the demo password, and the sample orders", async () => {
    const ceo = sql.prepare("SELECT password_hash FROM users WHERE tenant_id = 'giftcity' AND email = ?").get(accountFor("ceo").email) as { password_hash: string }
    expect(await bcrypt.compare(DEMO_PASSWORD, ceo.password_hash)).toBe(true)
    expect((sql.prepare("SELECT COUNT(*) AS n FROM orders WHERE tenant_id = 'giftcity'").get() as { n: number }).n).toBeGreaterThan(0)
  })

  it("leaves a database that already has companies exactly as it is", async () => {
    const data = tenantData("giftcity")
    await saveSettings(data, { ...(await loadSettings(data)), phone: "changed by hand" })
    expect(await startDemo({ DEMO_MODE: "1" })).toBe(false)
    expect((await loadSettings(data)).phone).toBe("changed by hand")
    expect(count()).toBe(2)
  })
})

describe("demo mode on a database with a real company", { timeout: 30_000 }, () => {
  it("adds no sample company", async () => {
    sql.exec("PRAGMA foreign_keys = OFF; DELETE FROM tenants; PRAGMA foreign_keys = ON")
    await insertTenant({ id: "real", name: "Real Co", slug: "real", plan: "standard", status: "active", isSample: false, createdAt: "2026-01-01T00:00:00.000Z" })
    expect(await startDemo({ DEMO_MODE: "1" })).toBe(false)
    expect((await listTenants()).map((tenant) => tenant.id)).toEqual(["real"])
  })
})
