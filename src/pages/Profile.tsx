// The signed-in person's own profile: their name, their password, and, for staff, their role, what it lets
// them do, and their WhatsApp messages. Everything shown is about them alone, taken from their session.
import { useState } from "react"
import { formatWhen } from "../domain.ts"
import type { ProfileView } from "../shared/api.ts"
import { useUser } from "../store.tsx"
import { useResource, useSave } from "../useResource.ts"
import { Field, PagePending } from "../components/ui.tsx"

type Staff = NonNullable<ProfileView["staff"]>

export function Profile() {
  const { data, loadError, reload, replace } = useResource<ProfileView>("/profile")
  if (!data) return <PagePending error={loadError} retry={reload} />
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Your profile</h1>
          <p className="sub">{data.staff ? `${data.staff.email} · ${data.staff.roleName}` : "Your name and password."}</p>
        </div>
      </header>
      <section className="stack">
        <NameForm name={data.name} onSaved={replace} />
        <PasswordForm />
        {data.staff ? (
          <>
            <WhatsApp staff={data.staff} onSaved={replace} />
            <RoleSummary staff={data.staff} />
          </>
        ) : null}
      </section>
    </div>
  )
}

function NameForm({ name: saved, onSaved }: { name: string; onSaved: (view: ProfileView) => void }) {
  const { refreshUser } = useUser()
  const { busy, error, save } = useSave()
  const [name, setName] = useState(saved)
  const [done, setDone] = useState("")
  return (
    <form
      className="card fields"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        setDone("")
        void save<ProfileView>("PATCH", "/profile", { name }).then(async (view) => {
          if (!view) return
          onSaved(view)
          setName(view.name)
          setDone("Name saved.")
          // The name in the top bar comes from the session.
          await refreshUser()
        })
      }}
    >
      <h2>Your details</h2>
      <Field label="Display name"><input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></Field>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {done ? <p className="muted" role="status">{done}</p> : null}
      <div><button type="submit" className="btn primary" disabled={busy || name.trim() === saved}>Save name</button></div>
    </form>
  )
}

function PasswordForm() {
  const { busy, error, save, clear } = useSave()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")
  const [mismatch, setMismatch] = useState(false)
  const [done, setDone] = useState("")
  return (
    <form
      className="card fields"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        setDone("")
        clear()
        if (next !== again) {
          setMismatch(true)
          return
        }
        setMismatch(false)
        void save("POST", "/profile/password", { currentPassword: current, newPassword: next }).then((result) => {
          if (!result) return
          setCurrent("")
          setNext("")
          setAgain("")
          setDone("Password changed. Anywhere else you were signed in has been signed out.")
        })
      }}
    >
      <h2>Change your password</h2>
      <Field label="Current password"><input type="password" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="current-password" /></Field>
      <Field label="New password (at least 8 characters)"><input type="password" value={next} onChange={(event) => setNext(event.target.value)} autoComplete="new-password" /></Field>
      <Field label="New password again"><input type="password" value={again} onChange={(event) => setAgain(event.target.value)} autoComplete="new-password" /></Field>
      {mismatch ? <p className="form-error" role="alert">The two new passwords are not the same.</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {done ? <p className="muted" role="status">{done}</p> : null}
      <div><button type="submit" className="btn primary" disabled={busy || !current || !next}>Change password</button></div>
    </form>
  )
}

function WhatsApp({ staff, onSaved }: { staff: Staff; onSaved: (view: ProfileView) => void }) {
  const { user } = useUser()
  const { busy, error, save } = useSave()
  const { phone, consent, withdrawn, companyLinked, stages } = staff.whatsapp
  const agreed = Boolean(consent)
  return (
    <div className="card fields">
      <h2>WhatsApp messages</h2>
      <p>
        Your number: <strong>{phone || "none yet"}</strong>
        <br />
        <span className="muted">Your administrator sets this number. Ask them if it is wrong.</span>
      </p>
      <label className="permission">
        <span>I agree to receive WhatsApp messages about my work</span>
        <input
          type="checkbox"
          role="switch"
          checked={agreed}
          disabled={busy || (!agreed && !phone)}
          onChange={(event) => {
            void save<ProfileView>("PATCH", "/profile", { whatsappConsent: event.target.checked }).then((view) => {
              if (view) onSaved(view)
            })
          }}
        />
      </label>
      {consent ? <p className="muted">Turned on by {consent.by === user.name ? "you" : consent.by} on {formatWhen(consent.at)}. Turning it off stops messages straight away.</p> : null}
      {!consent && withdrawn ? <p className="muted">You turned WhatsApp messages off. Only you can turn them back on.</p> : null}
      {!consent && !phone ? <p className="muted">You can turn messages on once your administrator has added your number.</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}

      <h3>Stage notices</h3>
      {stages.length ? (
        <>
          <p>Your company sends notices when an order you can see reaches:</p>
          <ul>{stages.map((entry) => <li key={entry.stage}>{entry.label}</li>)}</ul>
        </>
      ) : <p>Your company does not send you any stage notices.</p>}
      {stages.length > 0 && !agreed ? <p className="muted">You will not get them while WhatsApp messages are off.</p> : null}
      {stages.length > 0 && agreed && !companyLinked ? <p className="muted">Your company has not linked its WhatsApp number yet, so nothing is being sent.</p> : null}
      <p className="muted">Only an administrator can change which stages you hear about.</p>
    </div>
  )
}

function RoleSummary({ staff }: { staff: Staff }) {
  const groups = [...new Set(staff.permissions.map((entry) => entry.group))]
  return (
    <div className="card fields">
      <h2>Your role: {staff.roleName}</h2>
      <p className="muted">Job title: {staff.title}. Only someone who manages roles can change your role or what it allows.</p>
      {groups.length ? groups.map((group) => (
        <div key={group}>
          <h3>{group}</h3>
          <ul>
            {staff.permissions.filter((entry) => entry.group === group).map((entry) => (
              <li key={entry.label}>{entry.label}{entry.own ? " (only your own)" : ""}</li>
            ))}
          </ul>
        </div>
      )) : <p>Your role does not allow anything yet.</p>}
    </div>
  )
}
