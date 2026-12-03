// A provider that sends nothing. Used by every test, and in development unless WHATSAPP_PROVIDER=baileys.
// It shows a QR code, and counts it as scanned after a moment. Tests can make it fail or disconnect.
import type { AuthStore } from "./auth-store.ts"
import type { CloseReason, Connection, ConnectionEvents, WhatsAppProvider } from "./provider.ts"

export interface SentMessage {
  to: string
  text: string
  /** When it was sent, in milliseconds. */
  at: number
}

export class MockProvider implements WhatsAppProvider {
  readonly name = "mock"
  /** Every message sent through any connection, oldest first. */
  readonly sent: SentMessage[] = []
  /** Numbers that have no WhatsApp account. */
  readonly unregistered = new Set<string>()
  /** The next sends fail with this message. */
  failNext = 0
  failMessage = "The mock was told to fail."
  /** How long after the QR appears it counts as scanned. 0 waits for scan(). */
  scanAfterMs: number
  readonly ownNumber: string
  private live: { events: ConnectionEvents; store: AuthStore; closed: boolean } | null = null

  constructor(options: { scanAfterMs?: number; ownNumber?: string } = {}) {
    this.scanAfterMs = options.scanAfterMs ?? 3000
    this.ownNumber = options.ownNumber ?? "+97400000000"
  }

  connect(store: AuthStore, events: ConnectionEvents): Connection {
    const live = { events, store, closed: false }
    this.live = live
    void (async () => {
      const linked = (await store.get(["creds"])).has("creds")
      if (live.closed) return
      if (linked) return events.open(this.ownNumber)
      events.qr(`mock-qr-${Date.now()}`)
      if (this.scanAfterMs) setTimeout(() => void this.scan(), this.scanAfterMs).unref()
    })()
    const ensureOpen = () => {
      if (live.closed) throw new Error("Not connected.")
    }
    return {
      send: async (to, text) => {
        ensureOpen()
        if (this.failNext > 0) {
          this.failNext -= 1
          throw new Error(this.failMessage)
        }
        this.sent.push({ to, text, at: Date.now() })
      },
      isRegistered: async (to) => !this.unregistered.has(to),
      close: async () => {
        live.closed = true
      },
      logout: async () => {
        live.closed = true
        await store.clear()
      },
    }
  }

  /** The phone scans the QR code. Like Baileys, the session is saved and a restart is asked for. */
  async scan() {
    const live = this.live
    if (!live || live.closed) return
    await live.store.set([["creds", JSON.stringify({ mock: true })]])
    live.closed = true
    live.events.closed("restart", "Linked. Reconnecting.")
  }

  /** WhatsApp ends the connection. */
  drop(reason: CloseReason, detail = "The mock dropped the connection.") {
    const live = this.live
    if (!live || live.closed) return
    live.closed = true
    live.events.closed(reason, detail)
  }
}
