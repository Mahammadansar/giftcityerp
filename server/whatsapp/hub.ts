// One long-lived WhatsApp connection for each company that has linked a number.
//
// The hub links and unlinks numbers, reconnects after a drop, picks the connections up again after a
// restart, and stops when WhatsApp logs a number out. It never runs inside a request: a stage change
// only adds rows to the queue, and the sender reads them later.
import { record } from "../data/audit.ts"
import { tenantData, type TenantData } from "../data/tenant.ts"
import { listTenants } from "../data/tenants.ts"
import { loadLink, saveLink, type LinkRecord } from "../data/whatsapp.ts"
import { Problem } from "../validate.ts"
import { encryptedStore, type AuthStore } from "./auth-store.ts"
import { maskPhone } from "./phone.ts"
import type { CloseReason, Connection, WhatsAppProvider } from "./provider.ts"

interface Actor {
  id: string
  name: string
}

/** Entries the hub writes to the audit log on WhatsApp's behalf. */
const WHATSAPP: Actor = { id: "", name: "WhatsApp" }

interface Live {
  connection: Connection | null
  connected: boolean
  qr: string
  attempt: number
  timer: NodeJS.Timeout | undefined
  /** Raised on every new connection, so events from an older one are ignored. */
  generation: number
  /** Who asked to link, until the first connection opens. */
  linking: Actor | null
  /** The QR code was scanned: the provider asked for a restart while linking. */
  scanned: boolean
}

export interface HubOptions {
  provider: WhatsAppProvider
  /** The WHATSAPP_AUTH_KEY. Without it, WhatsApp cannot be used. */
  secret: Buffer | null
  /** The pause between companies when connections are picked up after a restart. */
  startGapMs?: number
  /** The first pause before reconnecting after a drop. It doubles each time, up to five minutes. */
  retryMs?: number
}

const MAX_RETRY_MS = 5 * 60_000

export class Hub {
  readonly provider: WhatsAppProvider
  private readonly secret: Buffer | null
  private readonly startGapMs: number
  private readonly retryMs: number
  private readonly links = new Map<string, Live>()

  constructor(options: HubOptions) {
    this.provider = options.provider
    this.secret = options.secret
    this.startGapMs = options.startGapMs ?? 2000
    this.retryMs = options.retryMs ?? 2000
  }

  get available() {
    return this.secret !== null
  }

  /** The QR code to scan while linking, or "". Held in memory only. */
  qr(tenantId: string) {
    return this.links.get(tenantId)?.qr ?? ""
  }

  /** The open connection, or null while it is not connected. */
  connection(tenantId: string) {
    const live = this.links.get(tenantId)
    return live?.connected ? live.connection : null
  }

  private live(tenantId: string): Live {
    let live = this.links.get(tenantId)
    if (!live) {
      live = { connection: null, connected: false, qr: "", attempt: 0, timer: undefined, generation: 0, linking: null, scanned: false }
      this.links.set(tenantId, live)
    }
    return live
  }

  private store(data: TenantData): AuthStore {
    if (!this.secret) throw new Problem(503, "WhatsApp is not set up on this server. WHATSAPP_AUTH_KEY is missing.")
    return encryptedStore(data, this.secret)
  }

  /** Starts linking: forgets any earlier session and shows a new QR code. */
  async link(data: TenantData, actor: Actor) {
    const store = this.store(data)
    if ((await loadLink(data)).status === "connected") throw new Problem(409, "A number is already linked. Unlink it first.")
    await this.halt(data.tenantId)
    await store.clear()
    await saveLink(data, { status: "connecting", numberHint: "", linkedAt: "", lastError: "" })
    const live = this.live(data.tenantId)
    live.linking = actor
    live.scanned = false
    this.open(data, store)
  }

  /** Unlinks the number and deletes the session. */
  async unlink(data: TenantData, actor: Actor) {
    const was = await loadLink(data)
    const live = this.live(data.tenantId)
    const connection = live.connection
    await this.halt(data.tenantId, false)
    if (connection) await connection.logout().catch(() => undefined)
    if (this.secret) await this.store(data).clear()
    await saveLink(data, { status: "not_linked", numberHint: "", linkedAt: "", lastError: "" })
    await record(data, actor, { action: "Unlinked WhatsApp number", target: "WhatsApp", old: was.numberHint || was.status, new: "Not linked" })
  }

  /** Picks up every company's connection after a restart, one after another. */
  async startAll() {
    if (!this.available) return
    for (const tenant of await listTenants()) {
      try {
        if (await this.resume(tenantData(tenant.id))) await pause(this.startGapMs)
      } catch (error) {
        console.error(`WhatsApp could not start for ${tenant.id}: ${message(error)}`)
      }
    }
  }

  /** Reconnects one company whose number was linked. Resolves true when it started a connection. */
  async resume(data: TenantData) {
    const link = await loadLink(data)
    if (link.status !== "connected" && link.status !== "connecting") return false
    const store = this.store(data)
    let saved: boolean
    try {
      saved = (await store.get(["creds"])).has("creds")
    } catch {
      await store.clear()
      await this.loggedOut(data, "The saved session could not be read. If WHATSAPP_AUTH_KEY changed, link the number again.", "unreadable")
      return false
    }
    if (!saved) {
      // Linking had started, but the QR code was never scanned.
      await saveLink(data, { status: "not_linked", lastError: "" })
      return false
    }
    await saveLink(data, { status: "connecting" })
    this.open(data, store)
    return true
  }

  /** Closes every connection without unlinking, as on shutdown. */
  async stopAll() {
    await Promise.all([...this.links.keys()].map((tenantId) => this.halt(tenantId)))
  }

  /** Stops the current connection, and ignores anything it says from now on. */
  private async halt(tenantId: string, close = true) {
    const live = this.live(tenantId)
    live.generation += 1
    clearTimeout(live.timer)
    live.timer = undefined
    const connection = live.connection
    live.connection = null
    live.connected = false
    live.qr = ""
    if (close && connection) await connection.close().catch(() => undefined)
  }

  private open(data: TenantData, store: AuthStore) {
    const live = this.live(data.tenantId)
    live.generation += 1
    const generation = live.generation
    const current = () => live.generation === generation
    const later = (work: () => Promise<unknown>) => void work().catch((error) => console.error(`WhatsApp (${data.tenantId}): ${message(error)}`))

    live.connected = false
    live.connection = this.provider.connect(store, {
      qr: (text) => {
        if (current()) live.qr = text
      },
      open: (number) => {
        if (!current()) return
        live.qr = ""
        live.attempt = 0
        live.connected = true
        const linker = live.linking
        live.linking = null
        later(async () => {
          const hint = maskPhone(number)
          const changes: Partial<LinkRecord> = { status: "connected", numberHint: hint, lastError: "" }
          if (linker) changes.linkedAt = new Date().toISOString()
          await saveLink(data, changes)
          if (linker) await record(data, linker, { action: "Linked WhatsApp number", target: "WhatsApp", old: "Not linked", new: hint })
          console.log(`WhatsApp (${data.tenantId}): connected`)
        })
      },
      closed: (reason, detail) => {
        if (!current()) return
        live.connected = false
        live.connection = null
        later(() => this.afterClose(data, store, reason, detail))
      },
    })
  }

  private async afterClose(data: TenantData, store: AuthStore, reason: CloseReason, detail: string) {
    const live = this.live(data.tenantId)
    if (reason === "restart") {
      if (live.linking) live.scanned = true
      return this.open(data, store)
    }
    if (reason === "logged_out") {
      await store.clear()
      return this.loggedOut(data, detail)
    }
    if (live.linking && !live.scanned) {
      // The QR code was not scanned before WhatsApp gave up on it.
      live.linking = null
      live.qr = ""
      await saveLink(data, { status: "not_linked", lastError: "The QR code was not scanned in time. Try linking again." })
      return
    }
    // A dropped connection, or another process using the same session. Wait, then try again.
    const wait = reason === "replaced" ? MAX_RETRY_MS : Math.min(this.retryMs * 2 ** live.attempt, MAX_RETRY_MS) * (0.8 + Math.random() * 0.4)
    live.attempt += 1
    const why = reason === "replaced" ? "Another copy of the app opened this WhatsApp session. Run the app as one process only." : detail
    await saveLink(data, { status: "connecting", lastError: why })
    console.warn(`WhatsApp (${data.tenantId}): disconnected, retrying in ${Math.round(wait / 1000)}s`)
    const generation = live.generation
    live.timer = setTimeout(() => {
      if (live.generation === generation) this.open(data, store)
    }, wait)
    live.timer.unref()
  }

  private async loggedOut(data: TenantData, detail: string, cause: "whatsapp" | "unreadable" = "whatsapp") {
    const live = this.live(data.tenantId)
    live.qr = ""
    live.linking = null
    const was = await loadLink(data)
    await saveLink(data, { status: "logged_out", lastError: detail })
    const action = cause === "whatsapp" ? "WhatsApp logged the number out" : "WhatsApp session could not be read"
    await record(data, WHATSAPP, { action, target: "WhatsApp", old: was.numberHint, new: "Logged out" })
    console.warn(`WhatsApp (${data.tenantId}): ${cause === "whatsapp" ? "logged out by WhatsApp" : "saved session could not be read, link the number again"}`)
  }
}

const pause = (ms: number) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve())
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// ---- the one hub this process runs ----

let running: Hub | null = null

/** The hub, or null when this process does not run one (as in tests that do not set one up). */
export const whatsappHub = () => running

export function setWhatsAppHub(hub: Hub | null) {
  running = hub
}
