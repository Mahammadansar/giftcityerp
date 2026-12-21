// A phone in software: it makes real passkeys and signs real answers, so the server's own checks run in full.
// Each option makes it lie in one way, to prove the server notices.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto"

export interface Lie {
  origin?: string
  rpId?: string
  /** False: the phone did not ask for a fingerprint, face, or PIN. */
  verified?: boolean
}

const b64 = (value: Buffer) => value.toString("base64url")
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest()

/** Just enough CBOR for an attestation: small whole numbers, text, bytes, and maps. */
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]))
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value])
  const entries = value instanceof Map ? [...value] : Object.entries(value as object)
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([key, entry]) => [cbor(key), cbor(entry)])])
}

export function authenticator() {
  const id = randomBytes(16)
  let key: KeyObject
  let counter = 0

  function authData(flags: number, lie: Lie) {
    const count = Buffer.alloc(4)
    count.writeUInt32BE(++counter)
    return Buffer.concat([sha(lie.rpId ?? "localhost"), Buffer.from([flags | (lie.verified === false ? 0 : 0x04)]), count])
  }
  const clientData = (type: string, challenge: string, lie: Lie) => Buffer.from(JSON.stringify({ type, challenge, origin: lie.origin ?? "http://localhost:5173", crossOrigin: false }))
  const envelope = (response: object) => ({ id: b64(id), rawId: b64(id), type: "public-key", clientExtensionResults: {}, response })

  return {
    register(challenge: string, lie: Lie = {}) {
      const pair = generateKeyPairSync("ec", { namedCurve: "P-256" })
      key = pair.privateKey
      const jwk = pair.publicKey.export({ format: "jwk" })
      const publicKey = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]))
      const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, publicKey])
      const data = Buffer.concat([authData(0x41, lie), attested])
      return envelope({
        clientDataJSON: b64(clientData("webauthn.create", challenge, lie)),
        attestationObject: b64(cbor({ fmt: "none", attStmt: {}, authData: data })),
        transports: ["internal"],
      })
    },
    answer(challenge: string, lie: Lie = {}) {
      const data = authData(0x01, lie)
      const client = clientData("webauthn.get", challenge, lie)
      return envelope({ clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(sign("sha256", Buffer.concat([data, sha(client)]), key)) })
    },
  }
}
