import { useState } from "react"
import { useDesk } from "../store.tsx"
import { Mark } from "../components/ui.tsx"
import { DEMO_PASSWORD, DEMO_USERS, PEARL_USERS } from "../data/demo.ts"

/** One-click sign-in for the sample accounts. Development builds, and a demo build made with VITE_DEMO_MODE=1. */
const DEMO_GROUPS = import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "1"
  ? [
      { title: "Gift City", users: DEMO_USERS },
      { title: "Pearl Prints", users: PEARL_USERS },
    ]
  : []

/** The office sign-in, or with attendance the plain phone one for the check in page, where only staff can do anything. */
export function Login({ attendance = false }: { attendance?: boolean }) {
  const { login, notice } = useDesk()
  const groups = attendance ? DEMO_GROUPS.map((group) => ({ ...group, users: group.users.filter((user) => user.role !== "customer") })) : DEMO_GROUPS
  // On the check in page each person types their own, so nobody is offered someone else's.
  const [email, setEmail] = useState(attendance ? "" : (DEMO_GROUPS[0]?.users[0]?.email ?? ""))
  const [password, setPassword] = useState(!attendance && DEMO_GROUPS.length ? DEMO_PASSWORD : "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit(nextEmail = email, nextPassword = password) {
    setBusy(true)
    setError("")
    const message = await login(nextEmail, nextPassword)
    // On success this page unmounts, so only a failure needs state.
    if (message) {
      setError(message)
      setBusy(false)
    }
  }
  const form = (
    <>
      {groups.length ? <p className="sub">Demo password for every sample account: {DEMO_PASSWORD}</p> : null}
      {notice ? <p className="form-error" role="status">{notice}</p> : null}
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <label className="field">
          <span>Email</span>
          <input value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
        </label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className={attendance ? "btn primary big" : "btn primary"} disabled={busy}>{attendance ? "Sign in" : "Enter the books"}</button>
      </form>
      {groups.map((group) => (
        <div className="role-block" key={group.title}>
          <p>{group.title}</p>
          <div className="role-grid">
            {group.users.map((user) => (
              <button key={user.id} type="button" className="role-card" disabled={busy} onClick={() => void submit(user.email, DEMO_PASSWORD)}>
                <strong>{user.name}</strong>
                <span>{user.title}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  )

  if (attendance) {
    return (
      <main className="check-in">
        <header>
          <Mark />
          <div>
            <strong>Attendance</strong>
            <span>Check in and out</span>
          </div>
        </header>
        <section className="card check-card">
          <h1>Sign in</h1>
          {form}
        </section>
      </main>
    )
  }

  return (
    <div className="login">
      <section className="login-brand">
        <div>
          <Mark />
          <p className="eyebrow">Order Desk</p>
          <h1>One order, from the desk to the door.</h1>
          <p className="lede">The office confirms the work. The studio, the print floor, and the driver move the same record.</p>
        </div>
        <p className="brand-foot">Order Desk</p>
      </section>
      <section className="login-panel">
        <h2>Sign in</h2>
        {form}
      </section>
    </div>
  )
}
