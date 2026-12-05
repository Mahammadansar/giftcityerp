import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { api, ApiError, explain } from "./api.ts"
import { formatMoney, todayISO } from "./domain.ts"
import type { User } from "./types.ts"
import type { CompanyView } from "./shared/settings.ts"

/** Who is signed in, and the company they belong to. */
interface Session {
  user: User
  company: CompanyView
}

interface Desk {
  ready: boolean
  user: User | null
  company: CompanyView | null
  notice: string
  login: (email: string, password: string) => Promise<string | null>
  logout: () => Promise<void>
  /** An API call as the signed-in user. Signs this tab out if the session is gone. */
  request: <T>(method: string, path: string, body?: unknown) => Promise<T>
  resetDemo: () => Promise<void>
  /** Loads the signed-in person again, after they change their own details. */
  refreshUser: () => Promise<void>
  dismissNotice: () => void
}

const DeskContext = createContext<Desk | null>(null)

let bootPromise: Promise<{ session: Session | null; notice: string }> | null = null

function boot() {
  bootPromise ??= api<Session>("GET", "/auth/me")
    .then((session) => ({ session, notice: "" }))
    .catch((error: unknown) => ({ session: null, notice: error instanceof ApiError && error.status === 401 ? "" : explain(error) }))
  return bootPromise
}

export function DeskProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [session, setSession] = useState<Session | null>(null)
  const user = session?.user ?? null
  const [notice, setNotice] = useState("")
  const userRef = useRef<User | null>(null)

  /** The ref changes at once, so the next request is sent as the right account. */
  const show = useCallback((next: Session | null) => {
    userRef.current = next?.user ?? null
    setSession(next)
  }, [])

  useEffect(() => {
    let cancel = false
    void boot().then((result) => {
      if (cancel) return
      show(result.session)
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
      company: session?.company ?? null,
      notice,
      request,
      dismissNotice: () => setNotice(""),
      login: async (email, password) => {
        try {
          const result = await api<Session>("POST", "/auth/login", { email, password })
          setNotice("")
          show(result)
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
      refreshUser: async () => {
        try {
          const id = userRef.current?.id
          const next = await request<Session>("GET", "/auth/me")
          if (userRef.current?.id === id) show(next)
        } catch {
          // The page keeps what it has. A lost session already signed this tab out.
        }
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
  }, [ready, user, session, notice, request, show])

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
  if (!desk.user || !desk.company) throw new Error("The desk is not open")
  return { ...desk, user: desk.user, company: desk.company }
}

/** The signed-in person's company, with money and dates the way it writes them. */
export function useCompany() {
  const { company } = useUser()
  return {
    company,
    cash: (value: number) => formatMoney(value, company.currency),
    today: todayISO(undefined, company.timezone),
  }
}
