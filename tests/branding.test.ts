// A company's logo and colours are checked, stored, and sent to its own people only.
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { DEFAULT_BRANDING } from "../src/shared/settings.ts"
import { seed, signIn } from "./server.ts"

const pearl = () => signIn("dana@pearlprints.example")
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString("base64")}`

beforeAll(async () => {
  await seed()
  await restoreSample("pearl")
})

describe("branding", () => {
  it("differs between the two sample companies", async () => {
    const ours = (await (await signIn("layla@giftcity.qa")).get("/api/auth/me").expect(200)).body.company
    const theirs = (await (await pearl()).get("/api/auth/me").expect(200)).body.company
    expect(ours).toMatchObject({ name: "Gift City", branding: DEFAULT_BRANDING })
    expect(theirs.branding.primary).toBe("#1f2f5c")
  })

  it("can be changed by the company, for that company only", async () => {
    const owner = await pearl()
    await owner.patch("/api/settings").send({ branding: { logo: PNG, primary: "#4A1030" } }).expect(200)
    expect((await owner.get("/api/auth/me").expect(200)).body.company.branding).toMatchObject({ logo: PNG, primary: "#4a1030", accent: "#9a4f1c" })
    const ours = (await (await signIn("layla@giftcity.qa")).get("/api/auth/me").expect(200)).body.company
    expect(ours.branding).toEqual(DEFAULT_BRANDING)
  })

  it.each([
    ["an SVG", { logo: "data:image/svg+xml;base64,PHN2Zy8+" }, "PNG, JPEG, or WebP"],
    ["a file that is not the image it claims to be", { logo: "data:image/png;base64,PHNjcmlwdD4=" }, "PNG, JPEG, or WebP"],
    ["a web address", { logo: "https://example.com/logo.png" }, "PNG, JPEG, or WebP"],
    ["a large image", { logo: `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(210 * 1024)]).toString("base64")}` }, "200 KB"],
    ["style text as a colour", { primary: "red;}" }, "must be a colour"],
    ["a pale main colour", { primary: "#ffee99" }, "darker"],
    ["a dark background", { background: "#101010" }, "lighter"],
  ])("refuses %s", async (_label, branding, message) => {
    const response = await (await pearl()).patch("/api/settings").send({ branding }).expect(400)
    expect(response.body.error).toContain(message)
  })

  it("accepts the default colours", async () => {
    const { logo: _logo, ...colours } = DEFAULT_BRANDING
    await (await pearl()).patch("/api/settings").send({ branding: colours }).expect(200)
  })
})
