// What the app needs from a WhatsApp provider. Baileys is one. The official Cloud API can be another
// later, with nothing else in the app changing. Outgoing messages only: no provider passes on, stores,
// or answers incoming messages.
import type { AuthStore } from "./auth-store.ts"

export type LinkStatus = "not_linked" | "connecting" | "connected" | "logged_out"

/**
 * Why a connection ended.
 * restart: the provider asks for a new connection at once, as Baileys does after a QR is scanned.
 * retry: it dropped, so try again after a pause.
 * logged_out: WhatsApp ended the session. The number has to be linked again.
 * replaced: another process opened the same session.
 */
export type CloseReason = "restart" | "retry" | "logged_out" | "replaced"

export interface ConnectionEvents {
  /** A QR code to scan, as text. A new one arrives every 20 seconds or so until it is scanned. */
  qr(text: string): void
  /** Connected. ownNumber is the linked number in international form. */
  open(ownNumber: string): void
  closed(reason: CloseReason, detail: string): void
}

export interface Connection {
  /** to is in international form, such as +97455512345. */
  send(to: string, text: string): Promise<void>
  /** Whether the number has a WhatsApp account. */
  isRegistered(to: string): Promise<boolean>
  /** Stops without unlinking, as on shutdown. */
  close(): Promise<void>
  /** Unlinks the number. */
  logout(): Promise<void>
}

export interface WhatsAppProvider {
  readonly name: string
  connect(store: AuthStore, events: ConnectionEvents): Connection
}
