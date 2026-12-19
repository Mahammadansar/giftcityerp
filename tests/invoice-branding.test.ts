// The two colours of the printed invoice, and the company setting for the short year, are checked and kept per company.
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { loadSettings } from "../server/data/settings.ts"
import { tenantData } from "../server/data/tenant.ts"
import { DEFAULT_BRANDING } from "../src/shared/settings.ts"
import { seed, signIn, signInAs, sql } from "./server.ts"

const colours = async (agent: Awaited<ReturnType<typeof signIn>>) => ((await agent.get("/api/settings").expect(200)).body.settings.branding as typeof DEFAULT_BRANDING)

beforeAll(async () => {
  await seed()
  await restoreSample("pearl")
})

describe("the invoice colours", () => {
  it("follow the screens' colours until set", async () => {
    const owner = await signInAs("ceo")
    expect(await colours(owner)).toMatchObject({ invoiceColor: "", invoiceAccent: "" })
  })

  it("are kept for the company that set them, in lower case, and no other", async () => {
    const owner = await signInAs("ceo")
    await owner.patch("/api/settings").send({ branding: { invoiceColor: "#5A1420", invoiceAccent: "#B8913F" } }).expect(200)
    expect(await colours(owner)).toMatchObject({ invoiceColor: "#5a1420", invoiceAccent: "#b8913f" })
    expect(await colours(await signIn("dana@pearlprints.example"))).toMatchObject({ invoiceColor: "", invoiceAccent: "" })
  })

  it("can be cleared again, and leave the screens' colours alone", async () => {
    const owner = await signInAs("ceo")
    const before = await colours(owner)
    await owner.patch("/api/settings").send({ branding: { invoiceColor: "", invoiceAccent: "" } }).expect(200)
    expect(await colours(owner)).toEqual({ ...before, invoiceColor: "", invoiceAccent: "" })
  })

  it("need to be a colour written with six digits", async () => {
    const owner = await signInAs("ceo")
    for (const bad of ["red", "#fff", "5a1420", "#5a142g", "#5a14201"]) {
      const response = await owner.patch("/api/settings").send({ branding: { invoiceColor: bad } }).expect(400)
      expect(response.body.error, bad).toMatch(/invoiceColor/)
    }
    await owner.patch("/api/settings").send({ branding: { invoiceAccent: 5 } }).expect(400)
  })

  it("accept a gold that the screens would refuse, because the invoice's accent is only for paper", async () => {
    const owner = await signInAs("ceo")
    await owner.patch("/api/settings").send({ branding: { accent: "#b8913f" } }).expect(400)
    await owner.patch("/api/settings").send({ branding: { invoiceAccent: "#b8913f" } }).expect(200)
  })

  it("are refused for a role that does not manage the company", async () => {
    await (await signInAs("sales_manager")).patch("/api/settings").send({ branding: { invoiceColor: "#5a1420" } }).expect(403)
  })

  it("are filled in with their defaults for a company saved before they existed", async () => {
    const stored = JSON.parse((sql.prepare("SELECT data FROM tenant_settings WHERE tenant_id = 'pearl'").get() as { data: string }).data)
    delete stored.branding.invoiceColor
    delete stored.branding.invoiceAccent
    sql.prepare("UPDATE tenant_settings SET data = ? WHERE tenant_id = 'pearl'").run(JSON.stringify(stored))
    const settings = await loadSettings(tenantData("pearl"))
    expect(settings.branding).toMatchObject({ invoiceColor: "", invoiceAccent: "", primary: stored.branding.primary })
  })
})
