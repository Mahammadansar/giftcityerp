// The WhatsApp session is kept encrypted in the company's own rows, and nowhere else.
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { tenantData } from "../server/data/tenant.ts"
import { authKeyFromEnv, encryptedStore, sealer } from "../server/whatsapp/auth-store.ts"
import { seed, sql } from "./server.ts"

const secret = randomBytes(32)
const CREDS = JSON.stringify({ noiseKey: "private-noise-key", me: { id: "97455512345:1@s.whatsapp.net" } })

describe("the WhatsApp session store", () => {
  beforeAll(async () => {
    await seed()
    await restoreSample("pearl")
  })

  it("reads back what it saved, and stores none of it in the clear", async () => {
    const store = encryptedStore(tenantData("giftcity"), secret)
    await store.set([["creds", CREDS], ["pre-key:1", "{\"k\":1}"]])
    expect(await store.get(["creds", "pre-key:1", "pre-key:2"])).toEqual(new Map([["creds", CREDS], ["pre-key:1", "{\"k\":1}"]]))
    const stored = JSON.stringify(sql.prepare("SELECT * FROM whatsapp_auth").all())
    expect(stored).not.toContain("private-noise-key")
    expect(stored).not.toContain("97455512345")
  })

  it("removes an entry saved as null, and clears only its own company", async () => {
    const giftcity = encryptedStore(tenantData("giftcity"), secret)
    const pearl = encryptedStore(tenantData("pearl"), secret)
    await pearl.set([["creds", "pearl"]])
    await giftcity.set([["pre-key:1", null]])
    expect([...(await giftcity.get(["creds", "pre-key:1"])).keys()]).toEqual(["creds"])
    await giftcity.clear()
    expect(await giftcity.get(["creds"])).toEqual(new Map())
    expect(await pearl.get(["creds"])).toEqual(new Map([["creds", "pearl"]]))
  })

  it("does not open a value copied into another company's row", async () => {
    await encryptedStore(tenantData("giftcity"), secret).set([["creds", CREDS]])
    const { value } = sql.prepare("SELECT value FROM whatsapp_auth WHERE tenant_id = 'giftcity' AND key = 'creds'").get() as { value: string }
    sql.prepare("UPDATE whatsapp_auth SET value = ? WHERE tenant_id = 'pearl' AND key = 'creds'").run(value)
    await expect(encryptedStore(tenantData("pearl"), secret).get(["creds"])).rejects.toThrow()
  })

  it("does not open a value moved to another entry, or with another key", () => {
    const box = sealer(secret, "giftcity")
    const sealed = box.seal("creds", CREDS)
    expect(() => box.open("pre-key:1", sealed)).toThrow()
    expect(() => sealer(randomBytes(32), "giftcity").open("creds", sealed)).toThrow()
    expect(box.open("creds", sealed)).toBe(CREDS)
  })

  it("takes its key from WHATSAPP_AUTH_KEY only when it is 32 bytes", () => {
    expect(authKeyFromEnv(undefined)).toBeNull()
    expect(authKeyFromEnv(randomBytes(16).toString("base64"))).toBeNull()
    expect(authKeyFromEnv(secret.toString("base64"))).toEqual(secret)
  })

  it("is never kept in files: no server code uses Baileys' file store", () => {
    const root = path.join(import.meta.dirname, "..", "server")
    const offenders = fs
      .readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && /useMultiFileAuthState|useSingleFileAuthState/.test(fs.readFileSync(path.join(root, file), "utf8")))
    expect(offenders).toEqual([])
    expect(fs.readdirSync(path.join(import.meta.dirname, "..")).filter((name) => /auth_info/i.test(name))).toEqual([])
  })
})
