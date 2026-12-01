import { useCallback, useEffect, useRef, useState } from "react"
import { explain } from "./api.ts"
import type { OrderDetailView } from "./shared/api.ts"
import { useDesk } from "./store.tsx"

const REFRESH_MS = 3000

/** "" is a PATCH. The others name a POST route under the order. */
export type OrderAction = "" | "advance" | "override-stage" | "payments" | "deliver" | "cancel"

/** Loads a GET route and keeps it fresh, so one desk sees what another changes. */
export function useResource<T>(path: string) {
  const { request } = useDesk()
  const [state, setState] = useState<{ path: string; data?: T; error: string }>({ path, error: "" })
  // Bumped whenever newer data arrives another way, so a slow response cannot overwrite it.
  const latest = useRef(0)

  const load = useCallback(async () => {
    const ticket = ++latest.current
    try {
      const data = await request<T>("GET", path)
      if (ticket === latest.current) setState({ path, data, error: "" })
    } catch (error) {
      // Keep what is on screen. The next refresh tries again.
      if (ticket === latest.current) setState((old) => ({ path, data: old.path === path ? old.data : undefined, error: explain(error) }))
    }
  }, [path, request])

  useEffect(() => {
    let timer = 0
    let stopped = false
    // The next refresh waits for this one, so requests never pile up.
    async function tick() {
      await load()
      if (!stopped) timer = window.setTimeout(tick, REFRESH_MS)
    }
    void tick()
    return () => {
      stopped = true
      latest.current += 1
      window.clearTimeout(timer)
    }
  }, [load])

  const replace = useCallback(
    (data: T) => {
      latest.current += 1
      setState({ path, data, error: "" })
    },
    [path],
  )

  const current = state.path === path
  return { data: current ? state.data : undefined, loadError: current ? state.error : "", replace, reload: load }
}

/** One order and the actions on it. Every change answers with the updated order. */
export function useOrder(id: string) {
  const { request } = useDesk()
  const path = `/orders/${encodeURIComponent(id)}`
  const { data, loadError, replace, reload } = useResource<{ order: OrderDetailView }>(path)
  const [failure, setFailure] = useState<{ action: OrderAction; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  /** Resolves true when saved. */
  async function send(action: OrderAction, body: unknown) {
    setBusy(true)
    try {
      replace(await request<{ order: OrderDetailView }>(action ? "POST" : "PATCH", action ? `${path}/${action}` : path, body))
      setFailure(null)
      return true
    } catch (error) {
      setFailure({ action, message: explain(error) })
      return false
    } finally {
      setBusy(false)
    }
  }

  return { order: data?.order, loadError, reload, error: failure?.message ?? "", failed: failure?.action, busy, send }
}
