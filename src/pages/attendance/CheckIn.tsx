// The phone page for checking in and out. It sits outside the office menu and shows only the signed-in
// person's own attendance. The server decides everything; this page asks for the thumb check and the location.
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser"
import { useState } from "react"
import { Link } from "react-router-dom"
import { explain } from "../../api.ts"
import { Mark, PagePending, Pill } from "../../components/ui.tsx"
import { duration, formatDate } from "../../domain.ts"
import { canOpen, landingFor } from "../../shared/navigation.ts"
import type { AttendanceMe } from "../../shared/api.ts"
import { useDesk } from "../../store.tsx"
import { useResource } from "../../useResource.ts"
import { StatusPill } from "./parts.tsx"

interface Notice {
  bad: boolean
  title: string
  text: string
}

const bad = (title: string, text: string): Notice => ({ bad: true, title, text })
const CANCELLED = bad("Passkey cancelled", "The thumb check was cancelled or timed out, so nothing was saved. Try again, on the phone you set up.")

/** A failure of the phone's own passkey step, as opposed to the server's answer. */
function passkeyProblem(error: unknown) {
  const name = (error as { name?: string }).name
  if (name === "NotAllowedError" || name === "AbortError") return CANCELLED
  return bad("Thumb check did not work", "This phone or browser could not do the passkey check. Try again, or ask your administrator.")
}

const position = () =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) return reject({ code: 2 })
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 })
  })

export function CheckIn() {
  const { user, company, request, logout } = useDesk()
  const allowed = user ? canOpen(user, "/attendance") : false
  // Looks again now and then, so a phone left open shows the new day.
  const { data: me, loadError, replace: setMe, reload: load } = useResource<AttendanceMe>("/attendance/me", { every: 30_000, pauseWhenHidden: true })
  const [notice, setNotice] = useState<Notice | null>(null)
  // Set after a passed thumb check: the question "Do you want to check in now?".
  const [ticket, setTicket] = useState<{ ticket: string; action: "in" | "out" } | null>(null)
  const [busy, setBusy] = useState("")

  if (!user || !company) return null

  async function work(label: string, task: () => Promise<void>) {
    setBusy(label)
    setNotice(null)
    try {
      await task()
    } catch (error) {
      setNotice(bad("Not saved", explain(error)))
      await load()
    } finally {
      setBusy("")
    }
  }

  function setUp() {
    if (!browserSupportsWebAuthn()) return setNotice(bad("Phone not set up", "This browser cannot use a passkey. Open the page in your phone's own browser."))
    void work("Setting up…", async () => {
      const options = await request<never>("POST", "/attendance/phone/options")
      let response
      try {
        response = await startRegistration({ optionsJSON: options })
      } catch (error) {
        return setNotice(passkeyProblem(error))
      }
      setMe(await request<AttendanceMe>("POST", "/attendance/phone", { response }))
      setNotice({ bad: false, title: "Phone set up", text: "You can now check in with this phone." })
    })
  }

  function thumb(action: "in" | "out") {
    void work("Waiting for your thumb…", async () => {
      const options = await request<never>("POST", "/attendance/check/options", { action })
      let response
      try {
        response = await startAuthentication({ optionsJSON: options })
      } catch (error) {
        return setNotice(passkeyProblem(error))
      }
      const { ticket } = await request<{ ticket: string }>("POST", "/attendance/check/verify", { action, response })
      setTicket({ ticket, action })
    })
  }

  function yes() {
    if (!ticket) return
    const spent = ticket
    setTicket(null)
    void work("Finding your location…", async () => {
      let found: GeolocationPosition
      try {
        found = await position()
      } catch (error) {
        const blocked = (error as { code?: number }).code === 1
        await request("POST", "/attendance/check/no-location", { ticket: spent.ticket, reason: blocked ? "blocked" : "unavailable" })
        return setNotice(
          blocked
            ? bad("Location blocked", "Nothing was saved. Allow location for this site in your browser and phone settings, then try again.")
            : bad("Weak signal", "Your phone could not find where it is. Turn location on, move near a window or outside, then try again."),
        )
      }
      const { latitude, longitude, accuracy } = found.coords
      const result = await request<{ message: string; me: AttendanceMe }>("POST", "/attendance/check", { ticket: spent.ticket, latitude, longitude, accuracy })
      setMe(result.me)
      setNotice({ bad: false, title: "Saved", text: result.message })
    })
  }

  const landing = landingFor(user)
  return (
    <main className="check-in">
      <header>
        <Mark />
        <div>
          <strong>{company.name}</strong>
          <span>{user.name}</span>
        </div>
        <button type="button" className="btn small" onClick={() => void logout()}>Sign out</button>
      </header>

      {!allowed ? (
        <section className="card check-card" role="alert">
          <h1>Not allowed</h1>
          <p>Your account cannot check in here. Ask your administrator.</p>
        </section>
      ) : !me ? (
        <PagePending error={loadError} retry={load} />
      ) : (
        <>
          <section className="card check-card">
            <p className="muted">{formatDate(me.today)}</p>
            <h1>{me.next === "out" ? `Checked in since ${me.since}` : "Not checked in"}</h1>
            {notice ? (
              <p className={notice.bad ? "check-notice bad" : "check-notice"} role={notice.bad ? "alert" : "status"}>
                <strong>{notice.title}.</strong> {notice.text}
              </p>
            ) : null}
            {busy ? <p role="status">{busy}</p> : null}
            {me.phone === "none" ? (
              <p className="check-notice bad" role="alert"><strong>Phone not set up.</strong> Ask your administrator to allow phone setup, then open this page again on your phone.</p>
            ) : me.phone === "setup" ? (
              <>
                <p>Set up this phone once. It will ask for your fingerprint, face, or screen lock.</p>
                <button type="button" className="btn primary big" disabled={!!busy} onClick={setUp}>Set up this phone</button>
              </>
            ) : ticket ? (
              <div role="group" aria-label={`Check ${ticket.action}`}>
                <p className="check-question">Do you want to check {ticket.action} now?</p>
                <div className="check-answers">
                  <button type="button" className="btn primary big" onClick={yes}>Yes</button>
                  <button type="button" className="btn big" onClick={() => setTicket(null)}>No</button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn primary big" disabled={!!busy} onClick={() => thumb(me.next)}>Check {me.next}</button>
            )}
          </section>

          <section className="card check-card">
            <h2>Your last days</h2>
            <ul className="check-days">
              {me.days.map((day) => (
                <li key={day.date}>
                  <div>
                    <strong>{formatDate(day.date)}</strong>
                    <span className="muted">{day.sessions.map((s) => `${s.in} to ${s.out || "…"}`).join(", ") || "No record"}</span>
                  </div>
                  <div>
                    {day.lateMinutes ? <Pill tone="warn">Late {day.lateMinutes} min</Pill> : null}
                    {day.minutes ? <span>{duration(day.minutes)}</span> : <StatusPill row={day} />}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {landing !== "/attendance" && landing !== "/no-access" ? <Link to={landing}>Open the office app</Link> : null}
    </main>
  )
}
