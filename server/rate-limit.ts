// Slows down repeated tries. Kept in memory: the app runs as one process, and a restart forgetting the count is fine.

/** Sign-in: after this many tries that did not succeed, one more is taken only after a short pause. Never a lock. */
export const SIGN_IN = { free: 5, pauseMs: 30_000, forgetMs: 15 * 60_000 }
/** Passkey tries for one person. */
export const PASSKEY = { tries: 10, windowMs: 10 * 60_000 }

const signIns = new Map<string, { count: number; last: number }>()
const tries = new Map<string, number[]>()

/** Seconds to wait before this account may be tried again from this device, or 0. A 0 counts as one try. */
export function signInWait(source: string, now = Date.now()) {
  if (signIns.size > 10_000) for (const [key, entry] of signIns) if (now - entry.last > SIGN_IN.forgetMs) signIns.delete(key)
  const found = signIns.get(source)
  const entry = found && now - found.last <= SIGN_IN.forgetMs ? found : { count: 0, last: 0 }
  // A try made during the pause is not counted, so pressing again never makes the wait longer.
  if (entry.count >= SIGN_IN.free && now - entry.last < SIGN_IN.pauseMs) return Math.ceil((SIGN_IN.pauseMs - (now - entry.last)) / 1000)
  signIns.set(source, { count: entry.count + 1, last: now })
  return 0
}

export const signInSucceeded = (source: string) => void signIns.delete(source)

/** False when this key has used up its tries for now. */
export function allowTry(key: string, now = Date.now()) {
  if (tries.size > 10_000) tries.clear()
  const recent = (tries.get(key) ?? []).filter((at) => now - at < PASSKEY.windowMs)
  const allowed = recent.length < PASSKEY.tries
  tries.set(key, allowed ? [...recent, now] : recent)
  return allowed
}

/** Forgets every count. For tests. */
export function resetLimits() {
  signIns.clear()
  tries.clear()
}
