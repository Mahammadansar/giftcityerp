// The Baileys provider: a WhatsApp Web session for the company's own linked number.
// Baileys is unofficial. Use a dedicated number, and expect WhatsApp to change things without notice.
//
// Outgoing only. Nothing here listens for incoming messages, so none are stored, shown, or answered.
// History sync is turned off, and the logger is silent so no number or message text reaches the console.
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  fetchLatestWaWebVersion,
  initAuthCreds,
  makeCacheableSignalKeyStore,
  proto,
  type AuthenticationState,
  type SignalDataTypeMap,
} from "@whiskeysockets/baileys"
import type { AuthStore } from "./auth-store.ts"
import type { CloseReason, Connection, ConnectionEvents, WhatsAppProvider } from "./provider.ts"

const silent = {
  level: "silent",
  child: () => silent,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
}

const jid = (to: string) => `${to.replace(/^\+/, "")}@s.whatsapp.net`

/** "97455512345:12@s.whatsapp.net" becomes "+97455512345". */
const ownNumber = (id: string | undefined) => (id ? `+${id.split(/[:@]/)[0]}` : "")

/** The session as Baileys expects it, read from and saved to the encrypted store. */
async function sessionFrom(store: AuthStore) {
  const saved = (await store.get(["creds"])).get("creds")
  const creds = saved ? JSON.parse(saved, BufferJSON.reviver) : initAuthCreds()
  const state: AuthenticationState = {
    creds,
    keys: {
      async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
        const found = await store.get(ids.map((id) => `${type}:${id}`))
        const result: { [id: string]: SignalDataTypeMap[T] } = {}
        for (const id of ids) {
          const raw = found.get(`${type}:${id}`)
          if (raw === undefined) continue
          let value = JSON.parse(raw, BufferJSON.reviver)
          if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value)
          result[id] = value
        }
        return result
      },
      async set(data) {
        const entries: [string, string | null][] = []
        for (const [type, values] of Object.entries(data)) {
          for (const [id, value] of Object.entries(values ?? {})) entries.push([`${type}:${id}`, value ? JSON.stringify(value, BufferJSON.replacer) : null])
        }
        await store.set(entries)
      },
    },
  }
  return { state, saveCreds: () => store.set([["creds", JSON.stringify(state.creds, BufferJSON.replacer)]]) }
}

function reasonFor(code: number | undefined): CloseReason {
  switch (code) {
    case DisconnectReason.loggedOut:
    case DisconnectReason.badSession:
    case DisconnectReason.forbidden:
    case DisconnectReason.multideviceMismatch:
      return "logged_out"
    case DisconnectReason.connectionReplaced:
      return "replaced"
    case DisconnectReason.restartRequired:
      return "restart"
    default:
      return "retry"
  }
}

export class BaileysProvider implements WhatsAppProvider {
  readonly name = "baileys"

  connect(store: AuthStore, events: ConnectionEvents): Connection {
    let socket: ReturnType<typeof makeWASocket> | null = null
    let stopped = false

    void (async () => {
      try {
        const { state, saveCreds } = await sessionFrom(store)
        // The bundled version can fall behind WhatsApp's. Ask for the current one, and fall back if that fails.
        const latest = await fetchLatestWaWebVersion().catch(() => undefined)
        if (stopped) return
        socket = makeWASocket({
          auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, silent) },
          logger: silent,
          ...(latest?.version ? { version: latest.version } : {}),
          browser: Browsers.ubuntu("Order Desk"),
          markOnlineOnConnect: false,
          syncFullHistory: false,
          shouldSyncHistoryMessage: () => false,
          getMessage: async () => undefined,
        })
        socket.ev.on("creds.update", () => void saveCreds())
        socket.ev.on("connection.update", (update) => {
          if (stopped) return
          if (update.qr) events.qr(update.qr)
          if (update.connection === "open") events.open(ownNumber(socket?.user?.id))
          if (update.connection === "close") {
            const error = update.lastDisconnect?.error as { output?: { statusCode?: number }; message?: string } | undefined
            stopped = true
            events.closed(reasonFor(error?.output?.statusCode), error?.message ?? "The connection closed.")
          }
        })
      } catch (error) {
        if (!stopped) {
          stopped = true
          events.closed("retry", error instanceof Error ? error.message : "Could not start WhatsApp.")
        }
      }
    })()

    const live = () => {
      if (!socket || stopped) throw new Error("WhatsApp is not connected.")
      return socket
    }
    return {
      async send(to, text) {
        await live().sendMessage(jid(to), { text })
      },
      async isRegistered(to) {
        const [result] = (await live().onWhatsApp(to.replace(/^\+/, ""))) ?? []
        return Boolean(result?.exists)
      },
      async close() {
        stopped = true
        await socket?.end(undefined)
      },
      async logout() {
        stopped = true
        await socket?.logout().catch(() => undefined)
        await store.clear()
      },
    }
  }
}
