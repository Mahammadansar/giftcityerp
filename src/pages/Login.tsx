import { useState } from "react"
import { COMPANY, ROLE_LABEL } from "../domain.ts"
import { useDesk } from "../store.tsx"
import { Mark } from "../components/ui.tsx"
import { DEMO_PASSWORD, DEMO_USERS } from "../data/demo.ts"
import type { Role } from "../types.ts"

const OFFICE: Role[] = ["ceo", "admin", "sales_manager", "sales_executive", "accountant"]
const FLOOR: Role[] = ["production_manager", "designer", "production_staff", "delivery"]
const MORE: Role[] = ["store_manager", "customer"]

export function Login() {
  const { login, notice } = useDesk()
  const [email, setEmail] = useState("layla@giftcity.qa")
  const [password, setPassword] = useState(DEMO_PASSWORD)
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
          <p className="eyebrow">{COMPANY.line}</p>
          <h1>One order, from the desk to the door.</h1>
          <p className="lede">The office confirms the work. The studio, the print floor, and the driver move the same record. Layla can see what is paid, what is late, and what is ready to leave.</p>
        </div>
        <p className="brand-foot">{COMPANY.address}<br />{COMPANY.phone}</p>
      </section>
      <section className="login-panel">
        <h2>Sign in</h2>
        <p className="sub">Demo password for every desk: {DEMO_PASSWORD}</p>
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
        <div className="role-block">
          <p>Office</p>
          <div className="role-grid">
            {DEMO_USERS.filter((user) => OFFICE.includes(user.role)).map((user) => (
              <button key={user.id} type="button" className="role-card" disabled={busy} onClick={() => void submit(user.email, DEMO_PASSWORD)}>
                <strong>{user.name}</strong>
                <span>{ROLE_LABEL[user.role]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="role-block">
          <p>Production</p>
          <div className="role-grid">
            {DEMO_USERS.filter((user) => FLOOR.includes(user.role)).map((user) => (
              <button key={user.id} type="button" className="role-card" disabled={busy} onClick={() => void submit(user.email, DEMO_PASSWORD)}>
                <strong>{user.name}</strong>
                <span>{ROLE_LABEL[user.role]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="role-block">
          <p>Store and customers</p>
          <div className="role-grid">
            {DEMO_USERS.filter((person) => MORE.includes(person.role)).map((person) => (
              <button key={person.id} type="button" className="role-card" disabled={busy} onClick={() => void submit(person.email, DEMO_PASSWORD)}>
                <strong>{person.name}</strong>
                <span>{ROLE_LABEL[person.role]}</span>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
