// Restoring the sample data puts the records back, but the company's own logo stays.
import { beforeEach, describe, expect, it } from "vitest"
import { DEFAULT_BRANDING } from "../src/shared/settings.ts"
import { seed, signIn } from "./server.ts"

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString("base64")}`

beforeEach(seed)

describe("restoring the sample data", () => {
  it("keeps the logo and puts the colours back", async () => {
    const owner = await signIn("layla@giftcity.qa")
    await owner.patch("/api/settings").send({ branding: { logo: PNG, primary: "#4a1030" } }).expect(200)
    await owner.post("/api/db/reset").expect(200)
    const { branding } = (await owner.get("/api/auth/me").expect(200)).body.company
    expect(branding.logo).toBe(PNG)
    expect(branding.primary).toBe(DEFAULT_BRANDING.primary)
  })

  it("leaves a company without a logo without one", async () => {
    const owner = await signIn("layla@giftcity.qa")
    await owner.patch("/api/settings").send({ branding: { logo: "" } }).expect(200)
    await owner.post("/api/db/reset").expect(200)
    expect((await owner.get("/api/auth/me").expect(200)).body.company.branding.logo).toBe("")
  })
})
