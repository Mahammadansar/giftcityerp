import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { seedDb } from "./data/seed.ts"
import { DB_VERSION } from "./domain.ts"
import type { Mutation } from "./mutations.ts"
import type { Db, User } from "./types.ts"

const SESSION_KEY = "giftcity.session"
const LOCAL_KEY = "giftcity.books"

interface SaveResult {
  error: string | null
  db: Db | null
}

interface Desk {
  ready: boolean
  mode: "shared" | "local"
  db: Db | null
  user: User | null
  notice: string
  login: (email: string, password: string) => string | null
  logout: () => void
  run: (mutate: (db: Db) => Mutation) => Promise<SaveResult>
  resetDemo: () => Promise<void>
  dismissNotice: () => void
}

const DeskContext = createContext<Desk | null>(null)

function asDb(value: unknown): Db | null {
  if (!value || typeof value !== "object") return null
  const row = value as Partial<Db>
  if (!Array.isArray(row.orders) || !Array.isArray(row.users) || !Array.isArray(row.customers)) return null
  return row as Db
}

function phaseReady(db: Db | null): db is Db {
  if (!db || db.version !== DB_VERSION) return false
  return Array.isArray(db.suppliers) && Array.isArray(db.stocks) && Array.isArray(db.moves) && Array.isArray(db.purchases) && Array.isArray(db.expenses) && Array.isArray(db.tasks)
}

async function putDb(body: unknown) {
  const response = await fetch("/api/db", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error("save failed")
  const raw: unknown = await response.json()
  if (!raw || typeof raw !== "object") throw new Error("bad response")
  const row = raw as { conflict?: boolean; db?: unknown }
  return { conflict: Boolean(row.conflict), db: asDb(row.db) }
}

let bootPromise: Promise<{ mode: "shared" | "local"; db: Db }> | null = null

function bootDb() {
  if (!bootPromise) bootPromise = loadDb()
  return bootPromise
}

async function loadDb(): Promise<{ mode: "shared" | "local"; db: Db }> {
  try {
    const response = await fetch("/api/db", { cache: "no-store" })
    if (!response.ok) throw new Error("no api")
    const body: unknown = await response.json()
    const envelope = body && typeof body === "object" ? (body as { empty?: boolean; revision?: number; db?: unknown }) : {}
    const parsed = asDb("orders" in (body as object) ? body : envelope.db)
    if (envelope.empty || !phaseReady(parsed)) {
      const seeded = seedDb()
      const saved = await putDb({ ...seeded, baseRevision: parsed?.revision ?? envelope.revision ?? 0, force: true })
      if (saved.db && saved.db.version === DB_VERSION) return { mode: "shared", db: saved.db }
      if (saved.conflict && saved.db) return { mode: "shared", db: saved.db }
      return { mode: "shared", db: { ...seeded, revision: 1 } }
    }
    return { mode: "shared", db: parsed }
  } catch {
    const cached = asDb(JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"))
    if (phaseReady(cached)) return { mode: "local", db: cached }
    const seeded = { ...seedDb(), revision: 1 }
    localStorage.setItem(LOCAL_KEY, JSON.stringify(seeded))
    return { mode: "local", db: seeded }
  }
}

export function DeskProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<"shared" | "local">("shared")
  const [db, setDb] = useState<Db | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const dbRef = useRef<Db | null>(null)
  const modeRef = useRef<"shared" | "local">("shared")
  const inflight = useRef(false)

  useEffect(() => {
    dbRef.current = db
  }, [db])

  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  useEffect(() => {
    let cancel = false
    bootDb().then((result) => {
      if (cancel) return
      setMode(result.mode)
      setDb(result.db)
      dbRef.current = result.db
      const saved = sessionStorage.getItem(SESSION_KEY)
      if (saved && result.db.users.some((user) => user.id === saved)) setUserId(saved)
      setReady(true)
    })
    return () => {
      cancel = true
    }
  }, [])

  useEffect(() => {
    if (!ready || mode !== "shared") return
    const timer = window.setInterval(async () => {
      if (inflight.current) return
      try {
        const response = await fetch("/api/db", { cache: "no-store" })
        if (!response.ok) return
        const body: unknown = await response.json()
        const parsed = asDb(body)
        if (!phaseReady(parsed) || parsed.revision === dbRef.current?.revision) return
        dbRef.current = parsed
        setDb(parsed)
      } catch {
        /* The next poll will try again. */
      }
    }, 3000)
    return () => window.clearInterval(timer)
  }, [ready, mode])

  const user = useMemo(() => db?.users.find((row) => row.id === userId) ?? null, [db, userId])

  const api = useMemo<Desk>(() => {
    return {
      ready,
      mode,
      db,
      user,
      notice,
      dismissNotice: () => setNotice(""),
      login: (email, password) => {
        const current = dbRef.current
        if (!current) return "The books are still opening."
        const match = current.users.find((row) => row.email.toLowerCase() === email.trim().toLowerCase() && row.password === password)
        if (!match) return "That email or password is not on the staff list."
        sessionStorage.setItem(SESSION_KEY, match.id)
        setUserId(match.id)
        return null
      },
      logout: () => {
        sessionStorage.removeItem(SESSION_KEY)
        setUserId(null)
      },
      run: async (mutate) => {
        const current = dbRef.current
        if (!current) return { error: "The books are still opening.", db: null }
        inflight.current = true
        let working = current
        try {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const result = mutate(structuredClone(working))
            if ("error" in result) return { error: result.error, db: null }
            if (modeRef.current === "local") {
              const next = { ...result.db, revision: working.revision + 1 }
              localStorage.setItem(LOCAL_KEY, JSON.stringify(next))
              dbRef.current = next
              setDb(next)
              return { error: null, db: next }
            }
            const saved = await putDb({ ...result.db, baseRevision: working.revision })
            if (saved.db && !saved.conflict) {
              dbRef.current = saved.db
              setDb(saved.db)
              return { error: null, db: saved.db }
            }
            if (saved.conflict && saved.db) {
              working = saved.db
              continue
            }
            return { error: "Could not save that change.", db: null }
          }
          dbRef.current = working
          setDb(working)
          setNotice("The books changed at another desk. Review the screen and try again.")
          return { error: "The books changed at another desk. Review the screen and try again.", db: working }
        } catch {
          return { error: "Could not reach the shared books.", db: null }
        } finally {
          inflight.current = false
        }
      },
      resetDemo: async () => {
        const seeded = seedDb()
        inflight.current = true
        try {
          if (modeRef.current === "local") {
            const next = { ...seeded, revision: 1 }
            localStorage.setItem(LOCAL_KEY, JSON.stringify(next))
            dbRef.current = next
            setDb(next)
            return
          }
          const saved = await putDb({ ...seeded, force: true, baseRevision: 0 })
          const next = saved.db ?? { ...seeded, revision: 1 }
          dbRef.current = next
          setDb(next)
          setNotice("Sample books restored.")
        } finally {
          inflight.current = false
        }
      },
    }
  }, [ready, mode, db, user, notice])

  return <DeskContext.Provider value={api}>{children}</DeskContext.Provider>
}

export function useDesk() {
  const desk = useContext(DeskContext)
  if (!desk) throw new Error("useDesk must be used inside DeskProvider")
  return desk
}

export function useBooks() {
  const desk = useDesk()
  if (!desk.db || !desk.user) throw new Error("The desk is not open")
  return { ...desk, db: desk.db, user: desk.user }
}
