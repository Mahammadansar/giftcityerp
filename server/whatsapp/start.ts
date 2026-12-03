// Starts WhatsApp stage notices for this process. Called from server/index.ts only, so tests and
// npm run db:seed never open a connection.
//
// WHATSAPP_PROVIDER: "mock" (the default in development) sends nothing; "baileys" uses a real number;
// "off" (the default when NODE_ENV=production) runs no WhatsApp at all.
// WHATSAPP_AUTH_KEY: 32 random bytes in base64, which encrypt each company's session. Needed for baileys.
import { createHash } from "node:crypto"
import { authKeyFromEnv } from "./auth-store.ts"
import { Hub, setWhatsAppHub } from "./hub.ts"
import { MockProvider } from "./mock.ts"
import type { WhatsAppProvider } from "./provider.ts"
import { Sender, setWhatsAppSender } from "./sender.ts"

/** The mock stores only a made-up session, so without a key it may use this fixed one. */
const MOCK_KEY = createHash("sha256").update("order-desk mock whatsapp session").digest()

export async function startWhatsApp() {
  const fallback = process.env.NODE_ENV === "production" ? "off" : "mock"
  const choice = (process.env.WHATSAPP_PROVIDER || fallback).trim().toLowerCase()
  if (choice === "off") return null
  if (choice !== "mock" && choice !== "baileys") {
    console.warn(`WhatsApp is off: WHATSAPP_PROVIDER must be mock, baileys, or off, not "${choice}".`)
    return null
  }
  // Loaded only when asked for, so the mock never loads Baileys.
  const provider: WhatsAppProvider = choice === "baileys" ? new (await import("./baileys.ts")).BaileysProvider() : new MockProvider()
  const key = authKeyFromEnv()
  if (process.env.WHATSAPP_AUTH_KEY && !key) console.warn("WHATSAPP_AUTH_KEY must be 32 bytes written in base64. See the README.")
  const secret = key ?? (choice === "mock" ? MOCK_KEY : null)
  if (!secret) console.warn("WhatsApp cannot link a number until WHATSAPP_AUTH_KEY is set. See the README.")

  const hub = new Hub({ provider, secret })
  const sender = new Sender(hub)
  setWhatsAppHub(hub)
  setWhatsAppSender(sender)
  console.log(choice === "mock" ? "WhatsApp: test mode, no messages are sent." : "WhatsApp: sending through Baileys.")
  // Reconnecting can take a while, so it does not hold up the server starting.
  void hub.startAll().catch((error) => console.error(`WhatsApp could not start: ${error instanceof Error ? error.message : String(error)}`))
  sender.start()

  return {
    /** Closes every connection without unlinking. Queued notices wait for the next start. */
    async stop() {
      sender.stop()
      await hub.stopAll()
    },
  }
}
