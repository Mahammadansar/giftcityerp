// The passkey (WebAuthn) steps, done by @simplewebauthn/server. A challenge is kept here, used once, and lives
// two minutes. It belongs to one session and one purpose, so an old answer cannot be sent again.
import { randomBytes } from "node:crypto"
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { Problem } from "./validate.ts"

export const CHALLENGE_MS = 2 * 60_000

export type Action = "in" | "out"

export interface StoredPasskey {
  id: string
  publicKey: string
  counter: number
  transports: string[]
}

/** The site the passkeys belong to. It comes from this server's settings, never from the request. */
export function relyingParty(env = process.env) {
  const address = env.APP_URL || env.RENDER_EXTERNAL_URL || (env.NODE_ENV === "production" ? "" : "http://localhost:5173")
  if (!address) throw new Problem(503, "Phone check in is not set up on this server. Ask your administrator to set APP_URL.")
  const url = new URL(address)
  return { id: url.hostname, origin: url.origin }
}

/** Something handed out once and taken back once, within two minutes. */
function once<T>() {
  const held = new Map<string, { value: T; expires: number }>()
  return {
    put(key: string, value: T) {
      const now = Date.now()
      for (const [other, entry] of held) if (entry.expires <= now) held.delete(other)
      held.set(key, { value, expires: now + CHALLENGE_MS })
    },
    take(key: string) {
      const entry = held.get(key)
      held.delete(key)
      return entry && entry.expires > Date.now() ? entry.value : undefined
    },
  }
}

const challenges = once<string>()
const tickets = once<{ session: string; action: Action }>()

const expired = () => new Problem(409, "That passkey check has run out. Try again.")
const unproven = () => new Problem(401, "The passkey check did not pass. Try again with the phone you set up.")

export async function registrationOptions(session: string, user: { id: string; name: string; email: string }) {
  const options = await generateRegistrationOptions({
    rpName: "Order Desk",
    rpID: relyingParty().id,
    userName: user.email,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    // The phone's own unlock (fingerprint, face, or PIN), not a separate security key.
    authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
  })
  challenges.put(`${session} register`, options.challenge)
  return options
}

/** The passkey to store, after checking the phone's answer. */
export async function verifyRegistration(session: string, response: unknown): Promise<StoredPasskey> {
  const challenge = challenges.take(`${session} register`)
  if (!challenge) throw expired()
  const party = relyingParty()
  const result = await verifyRegistrationResponse({
    response: response as RegistrationResponseJSON, expectedChallenge: challenge, expectedOrigin: party.origin, expectedRPID: party.id, requireUserVerification: true,
  }).catch(() => null)
  if (!result?.verified) throw unproven()
  const { credential } = result.registrationInfo
  return { id: credential.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter, transports: credential.transports ?? [] }
}

export async function authenticationOptions(session: string, action: Action, passkey: StoredPasskey) {
  const options = await generateAuthenticationOptions({
    rpID: relyingParty().id,
    allowCredentials: [{ id: passkey.id, transports: passkey.transports as never }],
    userVerification: "required",
  })
  challenges.put(`${session} ${action}`, options.challenge)
  return options
}

/** Checks a fresh answer. Resolves to the new signature counter. */
export async function verifyAuthentication(session: string, action: Action, response: unknown, passkey: StoredPasskey) {
  const challenge = challenges.take(`${session} ${action}`)
  if (!challenge) throw expired()
  const party = relyingParty()
  const result = await verifyAuthenticationResponse({
    response: response as AuthenticationResponseJSON, expectedChallenge: challenge, expectedOrigin: party.origin, expectedRPID: party.id, requireUserVerification: true,
    credential: { id: passkey.id, publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")), counter: passkey.counter, transports: passkey.transports as never },
  }).catch(() => null)
  // The library does not compare the id, so another credential's answer is refused here as well.
  if (!result?.verified || (response as AuthenticationResponseJSON).id !== passkey.id) throw unproven()
  return result.authenticationInfo.newCounter
}

/** Proof that the check passed, spent by the answer to "Do you want to check in now?". */
export function issueTicket(session: string, action: Action) {
  const ticket = randomBytes(24).toString("base64url")
  tickets.put(ticket, { session, action })
  return ticket
}

export function takeTicket(session: string, ticket: string) {
  const found = tickets.take(ticket)
  if (!found || found.session !== session) throw expired()
  return found.action
}
