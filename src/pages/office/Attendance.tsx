// Attendance for the office: a day for everyone, a month for one person, the failed tries, phones, and settings.
// A part or a button shows only to someone whose permissions allow it.
import { useState, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { ExportButton } from "../../components/excel.tsx"
import { Chip, Drawer, Field, PagePending, Pill } from "../../components/ui.tsx"
import { duration, formatDate, formatWhen } from "../../domain.ts"
import type { AttendanceDay, AttendanceMonth, AttendanceOffice, AttendancePerson, AttendanceRow, AttendanceSession, AttendanceSettings, AttendanceTry } from "../../shared/api.ts"
import { can } from "../../shared/permissions.ts"
import { useUser } from "../../store.tsx"
import { useResource, useSave } from "../../useResource.ts"
import { StatusPill } from "../attendance/parts.tsx"

const EVERY = { every: 15_000 }
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const TABS = [
  { id: "day", label: "Day", needs: ["attendance.view"] },
  { id: "month", label: "Month", needs: ["attendance.view"] },
  { id: "refused", label: "Failed tries", needs: ["attendance.view", "attendance.manage"] },
  { id: "phones", label: "Phones", needs: ["attendance.manage"] },
  { id: "settings", label: "Settings", needs: ["attendance.settings"] },
] as const

export function Attendance() {
  const { user } = useUser()
  const [params, setParams] = useSearchParams()
  const tabs = TABS.filter((tab) => tab.needs.every((key) => can(user, key)))
  const current = tabs.find((tab) => tab.id === params.get("tab")) ?? tabs[0]
  if (!current) return null
  const Section = { day: Day, month: Month, refused: Refused, phones: Phones, settings: Settings }[current.id]
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Attendance</h1>
          <p className="sub">Who is in, who is away, and the hours worked.</p>
        </div>
        {can(user, "attendance.mark") ? <Link className="btn" to="/attendance">Open the check in page</Link> : null}
      </header>
      {tabs.length > 1 ? (
        <div className="chips" role="group" aria-label="Section">
          {tabs.map((tab) => <Chip key={tab.id} on={tab.id === current.id} onClick={() => setParams({ tab: tab.id }, { replace: true })}>{tab.label}</Chip>)}
        </div>
      ) : null}
      <Section />
    </div>
  )
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="table-wrap card">
      <table className="table stack-on-phone">
        <thead><tr>{head.map((label, i) => <th key={i}>{label}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/** The record being corrected, or a new one for this person and date. */
type Editing = { row: AttendanceRow; session?: AttendanceSession } | null

/** The cells for one person's day, the same in both views. */
function Cells({ row, onEdit }: { row: AttendanceRow; onEdit: (editing: Editing) => void }) {
  const { user } = useUser()
  const mayEdit = can(user, "attendance.manage") && row.userId !== user.id
  return (
    <>
      <td data-label="Status">
        <StatusPill row={row} /> {row.lateMinutes ? <Pill tone="warn">Late {row.lateMinutes} min</Pill> : null}
      </td>
      <td data-label="In and out">
        {row.sessions.map((session) => (
          <div key={session.id} className="attendance-session">
            <span>
              <strong>{session.in} to {session.out || "…"}</strong>{" "}
              <span className="muted">{session.inOffice ? `${session.inOffice}, ${session.inDistance} m` : "Entered by hand"}</span>
            </span>
            {mayEdit ? <button type="button" className="btn small" aria-label={`Correct ${row.name}, ${session.in}`} onClick={() => onEdit({ row, session })}>Correct</button> : null}
            {session.history.map((line) => <div key={line} className="muted">{line}</div>)}
          </div>
        ))}
        {!row.sessions.length ? <span className="muted">No record</span> : null}
      </td>
      <td data-label="Hours">{row.minutes ? duration(row.minutes) : "—"}</td>
      {can(user, "attendance.manage") ? (
        <td>{mayEdit ? <button type="button" className="btn small" aria-label={`Add a record for ${row.name}, ${row.date}`} onClick={() => onEdit({ row })}>Add</button> : null}</td>
      ) : null}
    </>
  )
}

function CorrectDrawer({ editing, onClose, onDone }: { editing: NonNullable<Editing>; onClose: () => void; onDone: () => void }) {
  const { row, session } = editing
  const { busy, error, save } = useSave()
  const [times, setTimes] = useState({ in: session?.in ?? "", out: session?.out ?? "", reason: "" })
  const set = (key: keyof typeof times) => (event: { target: { value: string } }) => setTimes({ ...times, [key]: event.target.value })
  return (
    <Drawer title={`${session ? "Correct" : "Add"}: ${row.name}, ${formatDate(row.date)}`} onClose={onClose}>
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault()
          const sent = session
            ? save("PATCH", `/attendance/records/${session.id}`, times)
            : save("POST", "/attendance/records", { userId: row.userId, date: row.date, ...times })
          void sent.then((saved) => {
            if (!saved) return
            onDone()
            onClose()
          })
        }}
      >
        <Field label="Check in"><input type="time" required value={times.in} onChange={set("in")} /></Field>
        <Field label="Check out (empty if not yet)"><input type="time" value={times.out} onChange={set("out")} /></Field>
        <Field label="Reason"><textarea required maxLength={300} value={times.reason} onChange={set("reason")} /></Field>
        <p className="muted">A check out earlier than the check in counts as the next day. The reason goes to the activity log.</p>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="btn primary" disabled={busy}>Save</button>
      </form>
    </Drawer>
  )
}

function Day() {
  const { user } = useUser()
  const [date, setDate] = useState("")
  const [q, setQ] = useState("")
  const [status, setStatus] = useState("")
  const [editing, setEditing] = useState<Editing>(null)
  const { data, loadError, reload } = useResource<AttendanceDay>(`/attendance/day?date=${date}`, EVERY)
  if (!data) return <PagePending error={loadError} retry={reload} />
  const rows = data.rows.filter((row) => row.name.toLowerCase().includes(q.trim().toLowerCase()) && (!status || (status === "late" ? row.lateMinutes > 0 : row.status === status)))
  const tally = (match: (row: AttendanceRow) => boolean) => data.rows.filter(match).length
  return (
    <section className="stack">
      <div className="toolbar">
        <div className="filters">
          <Field label="Date"><input type="date" value={data.date} max={data.today} onChange={(event) => setDate(event.target.value)} /></Field>
          <Field label="Name"><input type="search" className="search" value={q} onChange={(event) => setQ(event.target.value)} /></Field>
          <Field label="Show">
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">Everyone</option>
              <option value="in">In now</option>
              <option value="done">Present</option>
              <option value="absent">Absent</option>
              <option value="late">Late</option>
              <option value="waiting">Not in yet</option>
              <option value="missed">Missed check out</option>
            </select>
          </Field>
        </div>
        {can(user, "attendance.export") ? <div className="row-actions"><ExportButton path={`/attendance/export.xlsx?${new URLSearchParams({ date: data.date, q, status })}`} /></div> : null}
      </div>
      <p>
        <strong>{tally((row) => row.status === "in")}</strong> in now · <strong>{tally((row) => row.sessions.length > 0)}</strong> came ·{" "}
        <strong>{tally((row) => row.status === "absent")}</strong> absent · <strong>{tally((row) => row.lateMinutes > 0)}</strong> late
      </p>
      {rows.length ? (
        <Table head={["Name", "Status", "In and out", "Hours", ...(can(user, "attendance.manage") ? [""] : [])]}>
          {rows.map((row) => (
            <tr key={row.userId}>
              <td data-label="Name"><strong>{row.name}</strong></td>
              <Cells row={row} onEdit={setEditing} />
            </tr>
          ))}
        </Table>
      ) : <div className="card state"><strong>No one to show.</strong></div>}
      {editing ? <CorrectDrawer editing={editing} onClose={() => setEditing(null)} onDone={() => void reload()} /> : null}
    </section>
  )
}

function Month() {
  const { user } = useUser()
  const [month, setMonth] = useState("")
  const [person, setPerson] = useState("")
  const [editing, setEditing] = useState<Editing>(null)
  const { data, loadError, reload } = useResource<AttendanceMonth>(`/attendance/month?month=${month}&user=${encodeURIComponent(person)}`, EVERY)
  if (!data) return <PagePending error={loadError} retry={reload} />
  return (
    <section className="stack">
      <div className="toolbar">
        <div className="filters">
          <Field label="Month"><input type="month" value={data.month} onChange={(event) => setMonth(event.target.value)} /></Field>
          <Field label="Person">
            <select value={data.userId} onChange={(event) => setPerson(event.target.value)}>
              {data.people.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </Field>
        </div>
        {can(user, "attendance.export") && data.userId ? <div className="row-actions"><ExportButton path={`/attendance/export.xlsx?${new URLSearchParams({ month: data.month, user: data.userId })}`} /></div> : null}
      </div>
      <p>
        <strong>{data.totals.present}</strong> days present · <strong>{data.totals.absent}</strong> absent · <strong>{data.totals.late}</strong> late ·{" "}
        <strong>{duration(data.totals.minutes)}</strong> worked
      </p>
      {data.rows.length ? (
        <Table head={["Date", "Status", "In and out", "Hours", ...(can(user, "attendance.manage") ? [""] : [])]}>
          {data.rows.map((row) => (
            <tr key={row.date}>
              <td data-label="Date">{formatDate(row.date)}</td>
              <Cells row={row} onEdit={setEditing} />
            </tr>
          ))}
        </Table>
      ) : <div className="card state"><strong>Nothing for this month.</strong></div>}
      {editing ? <CorrectDrawer editing={editing} onClose={() => setEditing(null)} onDone={() => void reload()} /> : null}
    </section>
  )
}

function Refused() {
  const { data, loadError, reload } = useResource<{ tries: AttendanceTry[] }>("/attendance/refused", EVERY)
  if (!data) return <PagePending error={loadError} retry={reload} />
  if (!data.tries.length) return <div className="card state"><strong>No failed tries.</strong></div>
  return (
    <Table head={["When", "Name", "Tried to", "What happened", "Distance", "Accuracy"]}>
      {data.tries.map((entry) => (
        <tr key={entry.id}>
          <td data-label="When">{entry.at}</td>
          <td data-label="Name">{entry.name}</td>
          <td data-label="Tried to">Check {entry.action}</td>
          <td data-label="What happened">{entry.reason}</td>
          <td data-label="Distance">{entry.distance === null ? "—" : `${entry.distance} m`}</td>
          <td data-label="Accuracy">{entry.accuracy === null ? "—" : `${entry.accuracy} m`}</td>
        </tr>
      ))}
    </Table>
  )
}

function Phones() {
  const { data, loadError, reload, replace } = useResource<{ people: AttendancePerson[] }>("/attendance/people", EVERY)
  const { busy, error, save } = useSave()
  // A reset removes the phone, so it is pressed twice.
  const [resetting, setResetting] = useState("")
  if (!data) return <PagePending error={loadError} retry={reload} />
  const send = (method: string, path: string, body?: unknown) => {
    setResetting("")
    void save<{ people: AttendancePerson[] }>(method, path, body).then((next) => next && replace(next))
  }
  return (
    <section className="stack">
      <p className="muted">Allow phone setup, then ask the person to sign in at <strong>{window.location.origin}/attendance</strong> on their own phone within 24 hours.</p>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <Table head={["Name", "Phone", "Counted in absences", ""]}>
        {data.people.map((person) => (
          <tr key={person.id}>
            <td data-label="Name"><strong>{person.name}</strong><div className="muted">{person.roleName}</div></td>
            <td data-label="Phone">
              {person.registeredAt ? <><Pill tone="good">Set up</Pill> <span className="muted">{formatWhen(person.registeredAt)}</span></>
                : person.setupUntil ? <><Pill tone="info">Setup open</Pill> <span className="muted">until {formatWhen(person.setupUntil)}</span></>
                : <Pill tone="neutral">Not set up</Pill>}
            </td>
            <td data-label="Counted in absences">
              <label className="inline-check">
                <input type="checkbox" checked={person.tracked} disabled={busy} onChange={(event) => send("PATCH", `/attendance/people/${person.id}`, { tracked: event.target.checked })} />
                <span>{person.tracked ? "Yes" : "No"}</span>
              </label>
            </td>
            <td>
              {!person.registeredAt ? (
                <button type="button" className="btn small" disabled={busy} onClick={() => send("POST", `/attendance/people/${person.id}/allow-phone`)}>Allow phone setup</button>
              ) : resetting === person.id ? (
                <button type="button" className="btn small danger" disabled={busy} onClick={() => send("POST", `/attendance/people/${person.id}/reset-phone`)}>Yes, remove this phone</button>
              ) : (
                <button type="button" className="btn small" disabled={busy} onClick={() => setResetting(person.id)}>Reset phone</button>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </section>
  )
}

function Settings() {
  const { data, loadError, reload } = useResource<AttendanceSettings>("/attendance/settings", { every: 60_000 })
  if (!data) return <PagePending error={loadError} retry={reload} />
  return (
    <section className="stack">
      {!data.timezone ? <p className="banner" role="alert">No one can check in until the company's time zone is set.</p> : null}
      {!data.offices.length ? <p className="banner" role="alert">No one can check in until an office is added.</p> : null}
      <Rules data={data} saved={reload} />
      <Offices offices={data.offices} saved={reload} />
    </section>
  )
}

function Rules({ data, saved }: { data: AttendanceSettings; saved: () => Promise<void> }) {
  const { busy, error, save } = useSave()
  const [rules, setRules] = useState(data.rules)
  const [zone, setZone] = useState(data.timezone)
  const [holiday, setHoliday] = useState({ date: "", name: "" })
  const [done, setDone] = useState(false)
  const set = (changes: Partial<typeof rules>) => {
    setDone(false)
    setRules({ ...rules, ...changes })
  }
  return (
    <form
      className="card fields attendance-form"
      onSubmit={(event) => {
        event.preventDefault()
        void save("PATCH", "/attendance/settings", { ...rules, ...(data.canSetTimezone && zone !== data.timezone ? { timezone: zone } : {}) }).then((next) => {
          if (!next) return
          setDone(true)
          void saved()
        })
      }}
    >
      <h2>Hours and days off</h2>
      <Field label="Start time"><input type="time" required value={rules.startTime} onChange={(event) => set({ startTime: event.target.value })} /></Field>
      <Field label="Grace (minutes)"><input type="number" min={0} max={240} value={rules.graceMinutes} onChange={(event) => set({ graceMinutes: Number(event.target.value) })} /></Field>
      <Field label="Weakest location accuracy accepted (metres)"><input type="number" min={1} max={1000} value={rules.maxAccuracyM} onChange={(event) => set({ maxAccuracyM: Number(event.target.value) })} /></Field>
      <Field label="Company time zone">
        <input value={zone} disabled={!data.canSetTimezone} placeholder="Asia/Qatar" onChange={(event) => setZone(event.target.value)} />
      </Field>
      <fieldset>
        <legend>Weekly days off</legend>
        {WEEK.map((name, day) => (
          <label key={name} className="inline-check">
            <input type="checkbox" checked={rules.weeklyOff.includes(day)} onChange={(event) => set({ weeklyOff: event.target.checked ? [...rules.weeklyOff, day] : rules.weeklyOff.filter((entry) => entry !== day) })} />
            <span>{name}</span>
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Holidays</legend>
        {rules.holidays.map((day) => (
          <div key={day.date} className="attendance-session">
            <span>{formatDate(day.date)}, {day.name}</span>
            <button type="button" className="btn small" aria-label={`Remove ${day.name}`} onClick={() => set({ holidays: rules.holidays.filter((entry) => entry.date !== day.date) })}>Remove</button>
          </div>
        ))}
        <div className="row-actions">
          <input type="date" aria-label="Holiday date" value={holiday.date} onChange={(event) => setHoliday({ ...holiday, date: event.target.value })} />
          <input aria-label="Holiday name" placeholder="Name" maxLength={60} value={holiday.name} onChange={(event) => setHoliday({ ...holiday, name: event.target.value })} />
          <button
            type="button"
            className="btn small"
            disabled={!holiday.date || !holiday.name.trim()}
            onClick={() => {
              set({ holidays: [...rules.holidays.filter((entry) => entry.date !== holiday.date), holiday].sort((a, b) => a.date.localeCompare(b.date)) })
              setHoliday({ date: "", name: "" })
            }}
          >
            Add holiday
          </button>
        </div>
      </fieldset>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {done ? <p role="status">Saved.</p> : null}
      <button type="submit" className="btn primary" disabled={busy}>Save</button>
    </form>
  )
}

const NEW_OFFICE = { id: "", name: "", latitude: "", longitude: "", radiusM: "150" }

function Offices({ offices, saved }: { offices: AttendanceOffice[]; saved: () => Promise<void> }) {
  const { busy, error, save, clear } = useSave()
  const [editing, setEditing] = useState<typeof NEW_OFFICE | null>(null)
  const [removing, setRemoving] = useState("")
  const [locating, setLocating] = useState("")
  const close = () => {
    setEditing(null)
    setLocating("")
    clear()
  }
  const set = (key: keyof typeof NEW_OFFICE) => (event: { target: { value: string } }) => setEditing((old) => old && { ...old, [key]: event.target.value })

  function here() {
    setLocating("Finding…")
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setEditing((old) => old && { ...old, latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6) })
        setLocating(`Found, accurate to about ${Math.round(coords.accuracy)} m.`)
      },
      () => setLocating("Could not read the location. Allow it, or type the numbers."),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    )
  }

  return (
    <div className="card attendance-form">
      <h2>Offices</h2>
      {offices.map((office) => (
        <div key={office.id} className="attendance-session">
          <span>
            <strong>{office.name}</strong> <span className="muted">{office.latitude}, {office.longitude}, within {office.radiusM} m</span>
          </span>
          <span className="row-actions">
            <button type="button" className="btn small" onClick={() => setEditing({ id: office.id, name: office.name, latitude: String(office.latitude), longitude: String(office.longitude), radiusM: String(office.radiusM) })}>Edit</button>
            {removing === office.id ? (
              <button type="button" className="btn small danger" disabled={busy} onClick={() => void save("DELETE", `/attendance/offices/${office.id}`, undefined).then((next) => next && saved())}>Yes, remove</button>
            ) : (
              <button type="button" className="btn small" onClick={() => setRemoving(office.id)}>Remove</button>
            )}
          </span>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setEditing(NEW_OFFICE)}>Add office</button>
      {error && !editing ? <p className="form-error" role="alert">{error}</p> : null}
      {editing ? (
        <Drawer title={editing.id ? "Edit office" : "Add office"} onClose={close}>
          <form
            className="fields"
            onSubmit={(event) => {
              event.preventDefault()
              const body = { name: editing.name, latitude: Number(editing.latitude), longitude: Number(editing.longitude), radiusM: Number(editing.radiusM) }
              void save(editing.id ? "PATCH" : "POST", `/attendance/offices${editing.id ? `/${editing.id}` : ""}`, body).then((next) => {
                if (!next) return
                close()
                void saved()
              })
            }}
          >
            <Field label="Name"><input required maxLength={60} value={editing.name} onChange={set("name")} /></Field>
            <button type="button" className="btn" onClick={here}>Use my current location</button>
            {locating ? <p role="status" className="muted">{locating}</p> : null}
            <Field label="Latitude"><input type="number" step="any" min={-90} max={90} required value={editing.latitude} onChange={set("latitude")} /></Field>
            <Field label="Longitude"><input type="number" step="any" min={-180} max={180} required value={editing.longitude} onChange={set("longitude")} /></Field>
            <Field label="Radius (metres)"><input type="number" min={1} max={5000} required value={editing.radiusM} onChange={set("radiusM")} /></Field>
            {error ? <p className="form-error" role="alert">{error}</p> : null}
            <button type="submit" className="btn primary" disabled={busy}>Save</button>
          </form>
        </Drawer>
      ) : null}
    </div>
  )
}
