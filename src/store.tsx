import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { api, ApiError, explain } from "./api.ts"
import type { User } from "./types.ts"

interface Desk {
  ready: boolean
  user: User | null
  notice: string
  login: (email: string, password: string) => Promise<string | null>
  logout: () => Promise<void>
  /** An API call as the signed-in user. Signs this tab out if the session is gone. */
  request: <T>(method: string, path: string, body?: unknown) => Promise<T>
  resetDemo: () => Promise<void>
  dismissNotice: () => void
}

const DeskContext = createContext<Desk | null>(null)

let bootPromise: Promise<{ user: User | null; notice: string }> | null = null

function boot() {
  bootPromise ??= api<{ user: User }>("GET", "/auth/me")
    .then(({ user }) => ({ user, notice: "" }))
    .catch((error: unknown) => ({ user: null, notice: error instanceof ApiError && error.status === 401 ? "" : explain(error) }))
  return bootPromise
}

export function DeskProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [notice, setNotice] = useState("")
  const userRef = useRef<User | null>(null)

  /** The ref changes at once, so the next request is sent as the right account. */
  const show = useCallback((next: User | null) => {
    userRef.current = next
    setUser(next)
  }, [])

  useEffect(() => {
    let cancel = false
    void boot().then((result) => {
      if (cancel) return
      show(result.user)
      setNotice(result.notice)
      setReady(true)
    })
    return () => {
      cancel = true
    }
  }, [show])

  const request = useCallback(
    async <T,>(method: string, path: string, body?: unknown) => {
      const id = userRef.current?.id
      try {
        return await api<T>(method, path, body, id)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401 && userRef.current?.id === id) {
          show(null)
          setNotice(error.message)
        }
        throw error
      }
    },
    [show],
  )

  const desk = useMemo<Desk>(() => {
    return {
      ready,
      user,
      notice,
      request,
      dismissNotice: () => setNotice(""),
      login: async (email, password) => {
        try {
          const result = await api<{ user: User }>("POST", "/auth/login", { email, password })
          setNotice("")
          show(result.user)
          return null
        } catch (error) {
          return explain(error)
        }
      },
      logout: async () => {
        try {
          await api("POST", "/auth/logout", undefined, userRef.current?.id)
        } catch (error) {
          // A 401 means the session is already gone. Otherwise stay signed in and say so.
          if (!(error instanceof ApiError && error.status === 401)) {
            setNotice("Could not sign out. Check the connection and try again.")
            return
          }
        }
        setNotice("")
        show(null)
      },
      resetDemo: async () => {
        try {
          await request("POST", "/db/reset")
          // Every screen starts again from the restored records.
          window.location.reload()
        } catch (error) {
          setNotice(explain(error))
        }
      },
    }
  }, [ready, user, notice, request, show])

  return <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>
}

export function useDesk() {
  const desk = useContext(DeskContext)
  if (!desk) throw new Error("useDesk must be used inside DeskProvider")
  return desk
}

/** For screens that only render when someone is signed in. */
export function useUser() {
  const desk = useDesk()
  if (!desk.user) throw new Error("The desk is not open")
  return { ...desk, user: desk.user }
}
