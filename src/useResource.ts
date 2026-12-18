import { useCallback, useEffect, useRef, useState } from "react"
import { explain } from "./api.ts"
import type { OrderDetailView } from "./shared/api.ts"
import { useDesk } from "./store.tsx"

const REFRESH_MS = 3000

/** "" is a PATCH. The others name a POST route under the order. */
export type OrderAction = "" | "advance" | "override-stage" | "payments" | "deliver" | "cancel"

export interface RefreshOptions {
  /** Milliseconds between refreshes. */
  every?: number
  /** Stops refreshing while true, and refreshes once when it turns false. */
  paused?: boolean
  /** Stops refreshing while the browser tab is hidden, and refreshes once when it is shown again. */
  pauseWhenHidden?: boolean
}

/** Loads a GET route and keeps it fresh, so one desk sees what another changes. */
export function useResource<T>(path: string, { every = REFRESH_MS, paused = false, pauseWhenHidden = false }: RefreshOptions = {}) {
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

  const asleep = useRef(paused)
  const controls = useRef({ wake() {}, sleep() {} })

  useEffect(() => {
    let timer = 0
    let stopped = false
    let running = false
    const resting = () => asleep.current || (pauseWhenHidden && document.hidden)
    // The next refresh waits for this one, so requests never pile up.
    async function tick() {
      running = true
      await load()
      running = false
      if (!stopped && !resting()) timer = window.setTimeout(tick, every)
    }
    controls.current = {
      // Looks again at once, if nothing now says to rest. A refresh already under way carries on by itself.
      wake() {
        if (stopped || resting() || running) return
        window.clearTimeout(timer)
        void tick()
      },
      sleep: () => window.clearTimeout(timer),
    }
    const onVisibility = () => (document.hidden ? controls.current.sleep() : controls.current.wake())
    if (pauseWhenHidden) document.addEventListener("visibilitychange", onVisibility)
    void tick()
    return () => {
      stopped = true
      latest.current += 1
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [load, every, pauseWhenHidden])

  // Pausing stops the next refresh. Resuming refreshes once, then carries on.
  useEffect(() => {
    const was = asleep.current
    asleep.current = paused
    if (paused === was) return
    if (paused) controls.current.sleep()
    else controls.current.wake()
  }, [paused])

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

/** One request at a time, with its error kept for the form that sent it. */
export function useSave() {
  const { request } = useDesk()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function save<T>(method: string, path: string, body: unknown) {
    setBusy(true)
    setError("")
    try {
      return await request<T>(method, path, body)
    } catch (failure) {
      setError(explain(failure))
      return null
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, save, clear: () => setError("") }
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
