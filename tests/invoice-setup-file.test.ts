// The ready settings file for Gift City's hosted demo: it must carry no secret, and the settings route must accept it as it is.
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import { accountFor, app, seed } from "./server.ts"

const file = path.join(import.meta.dirname, "..", "deploy", "gift-city-settings.json")
const settings = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown> & { branding: { logo: string } }

// The file is a quarter of a megabyte because of the logo, which the test client resets the connection on now and then.
// So this goes to a real listening server, as the curl commands in the README do.
const server = app.listen(0)
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`
afterAll(() => void server.close())
beforeAll(seed)

async function send(method: string, route: string, cookie: string, body?: unknown) {
  const response = await fetch(`${base()}${route}`, { method, headers: { "Content-Type": "application/json", Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

async function owner() {
  const response = await fetch(`${base()}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: accountFor("ceo").email, password: DEMO_PASSWORD }) })
  expect(response.status).toBe(200)
  return response.headers.get("set-cookie")!.split(";")[0]!
}

describe("deploy/gift-city-settings.json", () => {
  it("holds no password, key or token", () => {
    const text = fs.readFileSync(file, "utf8").replace(settings.branding.logo, "")
    expect(text).not.toMatch(/password|secret|token|api[_-]?key/i)
    expect(Object.keys(settings).toSorted()).toEqual(["address", "branding", "currency", "email", "invoicePrefix", "legalName", "phone", "quotePrefix", "registrationNo", "shortYear", "timezone"])
  })

  it("is accepted by the settings route as it is, and is what an invoice then shows", async () => {
    const cookie = await owner()
    expect((await send("PATCH", "/api/settings", cookie, settings)).status).toBe(200)
    const saved = (await send("GET", "/api/settings", cookie)).body.settings
    expect({ ...saved, branding: { ...saved.branding, logo: saved.branding.logo === settings.branding.logo } }).toMatchObject({
      legalName: "GIFT CITY MURRAH",
      address: "Office No-7, Building 541, Zone 55, Street 280\nOld Murrah, Opp. Safari Hypermarket, Salwa Road, Doha, Qatar",
      phone: "+974 3370 2677 · 3371 8277 · 6633 4429",
      email: "giftcity.advertising@gmail.com",
      registrationNo: "CR 128469",
      currency: "QAR",
      shortYear: true,
      branding: { logo: true, invoiceColor: "#5a1420", invoiceAccent: "#b8913f" },
    })
    const orders = (await send("GET", "/api/orders", cookie)).body.orders as { id: string; cancelledAt?: string }[]
    const invoice = (await send("POST", `/api/orders/${orders.find((row) => !row.cancelledAt)!.id}/invoice`, cookie)).body.invoice
    expect(invoice.number).toMatch(/^INV-\d{2}-00001$/)
  })

  it("has a logo within the 200 KB limit", () => {
    const bytes = Buffer.from(settings.branding.logo.split(",")[1]!, "base64")
    expect(bytes.length).toBeLessThanOrEqual(200 * 1024)
    expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG")
  })
})
