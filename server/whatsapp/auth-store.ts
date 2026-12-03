// A company's WhatsApp session, kept encrypted in its own rows. Never written to files, never sent to a browser.
//
// Each value is sealed with AES-256-GCM. The key is derived for each company from WHATSAPP_AUTH_KEY, and
// the company and the entry's name are bound to the sealed value, so a value copied to another company's
// row, or to another entry, does not open.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto"
import { clearAuth, readAuth, writeAuth } from "../data/whatsapp.ts"
import type { TenantData } from "../data/tenant.ts"

/** What a provider keeps between restarts. Values are text the provider chooses, usually JSON. */
export interface AuthStore {
  get(keys: string[]): Promise<Map<string, string>>
  /** null removes the entry. */
  set(entries: [key: string, value: string | null][]): Promise<void>
  clear(): Promise<void>
}

const VERSION = "v1"

/** The 32-byte key from WHATSAPP_AUTH_KEY (base64), or null when it is missing or the wrong size. */
export function authKeyFromEnv(value = process.env.WHATSAPP_AUTH_KEY): Buffer | null {
  if (!value) return null
  const key = Buffer.from(value, "base64")
  return key.length === 32 ? key : null
}

function companyKey(secret: Buffer, tenantId: string) {
  return Buffer.from(hkdfSync("sha256", secret, "order-desk-whatsapp", tenantId, 32))
}

export function sealer(secret: Buffer, tenantId: string) {
  const key = companyKey(secret, tenantId)
  const bound = (name: string) => Buffer.from(`${tenantId}\n${name}`)
  return {
    seal(name: string, plain: string) {
      const nonce = randomBytes(12)
      const cipher = createCipheriv("aes-256-gcm", key, nonce)
      cipher.setAAD(bound(name))
      const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
      return `${VERSION}.${Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64")}`
    },
    open(name: string, sealed: string) {
      const [version, payload = ""] = sealed.split(".")
      if (version !== VERSION) throw new Error("The WhatsApp session is in an unknown format.")
      const raw = Buffer.from(payload, "base64")
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12))
      decipher.setAAD(bound(name))
      decipher.setAuthTag(raw.subarray(12, 28))
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")
    },
  }
}

/** The store for one company. Writes for that company are saved one after another, in order. */
export function encryptedStore(data: TenantData, secret: Buffer): AuthStore {
  const box = sealer(secret, data.tenantId)
  let tail: Promise<unknown> = Promise.resolve()
  const inOrder = <T>(work: () => Promise<T>) => {
    const result = tail.then(work)
    tail = result.catch(() => undefined)
    return result
  }
  return {
    async get(keys) {
      await tail
      const rows = await readAuth(data, keys)
      return new Map([...rows].map(([name, sealed]) => [name, box.open(name, sealed)]))
    },
    set(entries) {
      return inOrder(() => writeAuth(data, entries.map(([name, value]) => [name, value === null ? null : box.seal(name, value)])))
    },
    async clear() {
      await inOrder(() => clearAuth(data))
    },
  }
}
