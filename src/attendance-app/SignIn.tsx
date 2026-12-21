import { useState } from "react"
import { api, explain } from "../api.ts"
import { DEMO_PASSWORD, DEMO_USERS, PEARL_USERS } from "../data/demo.ts"
import type { AttendanceMe } from "../shared/api.ts"

/** One-tap sign-in for the sample staff. Development builds, and a demo build made with VITE_DEMO_MODE=1. */
// A sample customer account has a customer record behind it; staff have none.
const SAMPLES = import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "1" ? [...DEMO_USERS, ...PEARL_USERS].filter((user) => !user.customerId) : []

export function SignIn({ onSignedIn }: { onSignedIn: (me: AttendanceMe) => void }) {
  // Empty, so nobody is offered someone else's account on a shared address.
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit(nextEmail: string, nextPassword: string) {
    setBusy(true)
    setError("")
    try {
      onSignedIn(await api<AttendanceMe>("POST", "/check-in/login", { email: nextEmail, password: nextPassword }))
    } catch (failure) {
      setError(explain(failure))
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <h1>Sign in</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit(email, password)
        }}
      >
        <label>
          <span>Email</span>
          <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" />
        </label>
        <label>
          <span>Password</span>
          <input type="password" required value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
        </label>
        {error ? <p className="notice bad" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary big" disabled={busy}>Sign in</button>
      </form>
      {SAMPLES.length ? (
        <div className="samples">
          <p className="muted">Sample accounts. Password for each: {DEMO_PASSWORD}</p>
          {SAMPLES.map((user) => (
            <button key={user.id} type="button" className="btn small" disabled={busy} onClick={() => void submit(user.email, DEMO_PASSWORD)}>{user.name}</button>
          ))}
        </div>
      ) : null}
    </section>
  )
}
