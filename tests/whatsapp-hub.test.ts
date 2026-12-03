// Linking, reconnecting, restarting, and logging out, with the mock provider. No real WhatsApp is used.
import { randomBytes } from "node:crypto"
import { beforeEach, describe, expect, it } from "vitest"
import { auditEntries } from "../server/data/audit.ts"
import { tenantData } from "../server/data/tenant.ts"
import { loadLink } from "../server/data/whatsapp.ts"
import { encryptedStore } from "../server/whatsapp/auth-store.ts"
import { Hub } from "../server/whatsapp/hub.ts"
import { MockProvider } from "../server/whatsapp/mock.ts"
import { seed, sql } from "./server.ts"

const secret = randomBytes(32)

/** Restoring the sample keeps the WhatsApp link, so each test starts from an unlinked company. */
async function fresh() {
  await seed()
  sql.prepare("DELETE FROM whatsapp_links").run()
  sql.prepare("DELETE FROM whatsapp_auth").run()
}
const data = tenantData("giftcity")
const admin = { id: "u-admin", name: "Yousef Al-Emadi" }

async function until(check: () => Promise<boolean> | boolean, what: string) {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out waiting for ${what}.`)
}

const status = async () => (await loadLink(data)).status
const saved = async () => (await encryptedStore(data, secret).get(["creds"])).has("creds")
const lastAction = async () => (await auditEntries(data))[0]?.action

function setUp(options: { retryMs?: number } = {}) {
  const provider = new MockProvider({ scanAfterMs: 0, ownNumber: "+97455501234" })
  const hub = new Hub({ provider, secret, startGapMs: 0, retryMs: options.retryMs ?? 5 })
  return { provider, hub }
}

async function linked(options: { retryMs?: number } = {}) {
  const { provider, hub } = setUp(options)
  await hub.link(data, admin)
  await until(() => hub.qr("giftcity") !== "", "the QR code")
  await provider.scan()
  await until(async () => (await status()) === "connected", "the connection")
  return { provider, hub }
}

describe("linking a number", () => {
  beforeEach(fresh)

  it("shows a QR code, then connects once it is scanned, and logs who linked it", async () => {
    const { provider, hub } = setUp()
    await hub.link(data, admin)
    expect(await status()).toBe("connecting")
    await until(() => hub.qr("giftcity") !== "", "the QR code")
    expect(hub.connection("giftcity")).toBeNull()
    await provider.scan()
    await until(async () => (await status()) === "connected", "the connection")
    expect(await loadLink(data)).toMatchObject({ status: "connected", numberHint: "•••• 1234", lastError: "" })
    expect(hub.qr("giftcity")).toBe("")
    expect(hub.connection("giftcity")).not.toBeNull()
    expect((await auditEntries(data))[0]).toMatchObject({ actor: "Yousef Al-Emadi", action: "Linked WhatsApp number", newValue: "•••• 1234" })
    await hub.stopAll()
  })

  it("goes back to not linked when the QR code is never scanned", async () => {
    const { provider, hub } = setUp()
    await hub.link(data, admin)
    await until(() => hub.qr("giftcity") !== "", "the QR code")
    provider.drop("retry", "QR refs attempts ended")
    await until(async () => (await status()) === "not_linked", "giving up")
    expect((await loadLink(data)).lastError).toBe("The QR code was not scanned in time. Try linking again.")
    await hub.stopAll()
  })

  it("refuses a second link while one is connected", async () => {
    const { hub } = await linked()
    await expect(hub.link(data, admin)).rejects.toThrow("A number is already linked. Unlink it first.")
    await hub.stopAll()
  })

  it("needs WHATSAPP_AUTH_KEY", async () => {
    const hub = new Hub({ provider: new MockProvider(), secret: null })
    expect(hub.available).toBe(false)
    await expect(hub.link(data, admin)).rejects.toThrow("WHATSAPP_AUTH_KEY is missing")
  })
})

describe("staying connected", () => {
  beforeEach(fresh)

  it("reconnects after a dropped connection, without a new QR code", async () => {
    // Long enough to see the drop before the reconnection.
    const { provider, hub } = await linked({ retryMs: 300 })
    provider.drop("retry", "Connection Lost")
    await until(async () => (await loadLink(data)).lastError === "Connection Lost", "the drop to be noted")
    expect(hub.connection("giftcity")).toBeNull()
    await until(async () => (await status()) === "connected", "the reconnection")
    expect((await loadLink(data)).lastError).toBe("")
    await hub.stopAll()
  })

  it("picks the connection up again after a restart", async () => {
    const first = await linked()
    await first.hub.stopAll()
    const { hub } = setUp()
    await hub.startAll()
    await until(async () => hub.connection("giftcity") !== null, "the restart")
    expect(hub.qr("giftcity")).toBe("")
    expect(await status()).toBe("connected")
    await hub.stopAll()
  })

  it("asks for a new link after a restart if the QR code was never scanned", async () => {
    const { hub } = setUp()
    await hub.link(data, admin)
    await hub.stopAll()
    await setUp().hub.startAll()
    expect(await status()).toBe("not_linked")
  })

  it("marks the number logged out, rather than guessing, when the session cannot be read", async () => {
    const first = await linked()
    await first.hub.stopAll()
    const hub = new Hub({ provider: new MockProvider(), secret: randomBytes(32), startGapMs: 0 })
    await hub.startAll()
    expect(await loadLink(data)).toMatchObject({ status: "logged_out" })
    expect((await loadLink(data)).lastError).toMatch(/WHATSAPP_AUTH_KEY/)
    expect(await lastAction()).toBe("WhatsApp session could not be read")
  })

  it("waits and notes the problem when another process opens the same session", async () => {
    const { provider, hub } = await linked()
    provider.drop("replaced")
    await until(async () => (await loadLink(data)).lastError.startsWith("Another copy of the app"), "the warning")
    expect(await status()).toBe("connecting")
    expect(hub.connection("giftcity")).toBeNull()
    await hub.stopAll()
  })
})

describe("logging out", () => {
  beforeEach(fresh)

  it("when WhatsApp logs the number out, deletes the session and says so", async () => {
    const { provider, hub } = await linked()
    provider.drop("logged_out", "Stream Errored (conflict)")
    await until(async () => (await status()) === "logged_out", "the logout")
    expect(await saved()).toBe(false)
    expect(hub.connection("giftcity")).toBeNull()
    expect(await lastAction()).toBe("WhatsApp logged the number out")
    await hub.stopAll()
  })

  it("when an admin unlinks, logs out, deletes the session, and logs it", async () => {
    const { hub } = await linked()
    await hub.unlink(data, admin)
    expect(await loadLink(data)).toMatchObject({ status: "not_linked", numberHint: "" })
    expect(await saved()).toBe(false)
    expect(await lastAction()).toBe("Unlinked WhatsApp number")
  })
})
