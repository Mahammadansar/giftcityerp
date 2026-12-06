import { useState } from "react"
import { useDesk } from "../store.tsx"
import { Mark } from "../components/ui.tsx"
import { DEMO_PASSWORD, DEMO_USERS, PEARL_USERS } from "../data/demo.ts"

/** One-click sign-in for the sample accounts. Development builds show both companies. A demo host that builds with VITE_DEMO_LOGINS=true shows Gift City only. */
const DEMO_GROUPS = import.meta.env.DEV
  ? [
      { title: "Gift City", users: DEMO_USERS },
      { title: "Pearl Prints", users: PEARL_USERS },
    ]
  : import.meta.env.VITE_DEMO_LOGINS === "true"
    ? [{ title: "Gift City", users: DEMO_USERS }]
    : []

export function Login() {
  const { login, notice } = useDesk()
  const [email, setEmail] = useState(DEMO_GROUPS[0]?.users[0]?.email ?? "")
  const [password, setPassword] = useState(DEMO_GROUPS.length ? DEMO_PASSWORD : "")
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
        {DEMO_GROUPS.length ? <p className="sub">Demo password for every sample account: {DEMO_PASSWORD}</p> : null}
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
          <button type="submit" className="btn primary" disabled={busy}>Enter the books</button>
        </form>
        {DEMO_GROUPS.map((group) => (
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
      </section>
    </div>
  )
}
