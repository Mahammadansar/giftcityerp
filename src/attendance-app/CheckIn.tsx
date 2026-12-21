// Checking in and out. The server decides everything; this screen asks for the thumb check and the location.
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser"
import { useState } from "react"
import { explain } from "../api.ts"
import { duration, formatDate } from "../domain.ts"
import type { AttendanceMe } from "../shared/api.ts"
import { statusOf } from "../shared/attendanceStatus.ts"
import type { Request } from "./App.tsx"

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

export function CheckIn({ me, request, show, reload }: { me: AttendanceMe; request: Request; show: (me: AttendanceMe) => void; reload: () => Promise<void> }) {
  const [notice, setNotice] = useState<Notice | null>(null)
  // Set after a passed thumb check: the question "Do you want to check in now?".
  const [ticket, setTicket] = useState<{ ticket: string; action: "in" | "out" } | null>(null)
  const [busy, setBusy] = useState("")

  async function work(label: string, task: () => Promise<void>) {
    setBusy(label)
    setNotice(null)
    try {
      await task()
    } catch (error) {
      setNotice(bad("Not saved", explain(error)))
      await reload()
    } finally {
      setBusy("")
    }
  }

  function setUp() {
    if (!browserSupportsWebAuthn()) return setNotice(bad("Phone not set up", "This browser cannot use a passkey. Open the page in your phone's own browser."))
    void work("Setting up…", async () => {
      const options = await request<never>("POST", "/phone/options")
      let response
      try {
        response = await startRegistration({ optionsJSON: options })
      } catch (error) {
        return setNotice(passkeyProblem(error))
      }
      show(await request<AttendanceMe>("POST", "/phone", { response }))
      setNotice({ bad: false, title: "Phone set up", text: "You can now check in with this phone." })
    })
  }

  function thumb(action: "in" | "out") {
    void work("Waiting for your thumb…", async () => {
      const options = await request<never>("POST", "/check/options", { action })
      let response
      try {
        response = await startAuthentication({ optionsJSON: options })
      } catch (error) {
        return setNotice(passkeyProblem(error))
      }
      const { ticket } = await request<{ ticket: string }>("POST", "/check/verify", { action, response })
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
        await request("POST", "/check/no-location", { ticket: spent.ticket, reason: blocked ? "blocked" : "unavailable" })
        return setNotice(
          blocked
            ? bad("Location blocked", "Nothing was saved. Allow location for this site in your browser and phone settings, then try again.")
            : bad("Weak signal", "Your phone could not find where it is. Turn location on, move near a window or outside, then try again."),
        )
      }
      const { latitude, longitude, accuracy } = found.coords
      const result = await request<{ message: string; me: AttendanceMe }>("POST", "/check", { ticket: spent.ticket, latitude, longitude, accuracy })
      show(result.me)
      setNotice({ bad: false, title: "Saved", text: result.message })
    })
  }

  return (
    <>
      <section className="card">
        <p className="muted">{formatDate(me.today)}</p>
        <h1>{me.next === "out" ? `Checked in since ${me.since}` : "Not checked in"}</h1>
        {notice ? (
          <p className={notice.bad ? "notice bad" : "notice"} role={notice.bad ? "alert" : "status"}>
            <strong>{notice.title}.</strong> {notice.text}
          </p>
        ) : null}
        {busy ? <p role="status">{busy}</p> : null}
        {me.phone === "none" ? (
          <p className="notice bad" role="alert"><strong>Phone not set up.</strong> Ask your administrator to allow phone setup, then open this page again on your phone.</p>
        ) : me.phone === "setup" ? (
          <>
            <p>Set up this phone once. It will ask for your fingerprint, face, or screen lock.</p>
            <button type="button" className="btn primary big" disabled={!!busy} onClick={setUp}>Set up this phone</button>
          </>
        ) : ticket ? (
          <div role="group" aria-label={`Check ${ticket.action}`}>
            <p className="question">Do you want to check {ticket.action} now?</p>
            <div className="answers">
              <button type="button" className="btn primary big" onClick={yes}>Yes</button>
              <button type="button" className="btn big" onClick={() => setTicket(null)}>No</button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn primary big" disabled={!!busy} onClick={() => thumb(me.next)}>Check {me.next}</button>
        )}
      </section>

      <section className="card">
        <h2>Your last days</h2>
        <ul className="days">
          {me.days.map((day) => (
            <li key={day.date}>
              <div>
                <strong>{formatDate(day.date)}</strong>
                <span className="muted">{day.sessions.map((s) => `${s.in} to ${s.out || "…"}`).join(", ") || "No record"}</span>
              </div>
              <div>
                {day.lateMinutes ? <span className="pill warn">Late {day.lateMinutes} min</span> : null}
                {day.minutes ? <span>{duration(day.minutes)}</span> : <span className={`pill ${statusOf(day).tone}`}>{statusOf(day).label}</span>}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}
