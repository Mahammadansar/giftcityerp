import { useCallback, useEffect, useRef, useState } from "react"
import { api, ApiError, explain } from "../api.ts"
import type { AttendanceMe } from "../shared/api.ts"
import { CheckIn } from "./CheckIn.tsx"
import { SignIn } from "./SignIn.tsx"

/** A call to the server as the person this page shows. */
export type Request = <T>(method: string, path: string, body?: unknown) => Promise<T>

export function App() {
  // undefined: still asking who is signed in. null: no one.
  const [me, setMe] = useState<AttendanceMe | null>()
  const [error, setError] = useState("")
  const viewer = useRef<string | undefined>(undefined)

  const show = useCallback((next: AttendanceMe | null) => {
    viewer.current = next?.userId
    setMe(next)
  }, [])

  const request = useCallback<Request>(
    async <T,>(method: string, path: string, body?: unknown) => {
      try {
        return await api<T>(method, `/check-in${path}`, body, viewer.current)
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          // Someone who was signed in is told why they no longer are.
          setError(viewer.current ? failure.message : "")
          show(null)
        }
        throw failure
      }
    },
    [show],
  )

  const load = useCallback(async () => {
    try {
      show(await request<AttendanceMe>("GET", "/me"))
      setError("")
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) setError(explain(failure))
    }
  }, [request, show])

  // Looks again now and then, and when the phone is picked up, so a page left open shows the new day.
  const signedOut = me === null
  useEffect(() => {
    if (signedOut) return
    const look = () => void (document.hidden || load())
    look()
    const timer = window.setInterval(look, 30_000)
    document.addEventListener("visibilitychange", look)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", look)
    }
  }, [signedOut, load])

  async function signOut() {
    try {
      await request("POST", "/logout")
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) return setError("Could not sign out. Check the connection and try again.")
    }
    setError("")
    show(null)
  }

  return (
    <main>
      <header>
        <img src="/attendance-icon.svg" alt="" />
        <div>
          <strong>{me?.company ?? "Attendance"}</strong>
          <span>{me?.name ?? "Check in and out"}</span>
        </div>
        {me ? <button type="button" className="btn small" onClick={() => void signOut()}>Sign out</button> : null}
      </header>
      {error ? <p className="notice bad" role="alert">{error}</p> : null}
      {me ? (
        <CheckIn me={me} request={request} show={show} reload={load} />
      ) : me === null ? (
        <SignIn
          onSignedIn={(next) => {
            setError("")
            show(next)
          }}
        />
      ) : error ? (
        <button type="button" className="btn primary big" onClick={() => void load()}>Try again</button>
      ) : (
        <p role="status">Loading…</p>
      )}
    </main>
  )
}
