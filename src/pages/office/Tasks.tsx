import { useState } from "react"
import { Link } from "react-router-dom"
import { canOffice, formatDate, personName, todayISO } from "../../domain.ts"
import { addTask, setTaskStatus } from "../../mutations.ts"
import { useBooks } from "../../store.tsx"
import { Drawer, Field, Pill } from "../../components/ui.tsx"
import type { Task } from "../../types.ts"

export function Tasks() {
  const { db, user, run } = useBooks()
  const [open, setOpen] = useState(false)
  const [mine, setMine] = useState(false)
  const [error, setError] = useState("")
  const rows = db.tasks.filter((task) => !mine || task.assigneeId === user.id)

  async function update(task: Task, status: Task["status"]) {
    const result = await run((current) => setTaskStatus(current, user, task.id, status))
    setError(result.error ?? "")
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Tasks</h1>
          <p className="sub">Who is chasing the mugs, the mockup, and the van.</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setOpen(true)}>Assign task</button>
      </header>
      <div className="filters">
        <button type="button" className={mine ? "btn small" : "btn primary small"} onClick={() => setMine(false)}>Everyone</button>
        <button type="button" className={mine ? "btn primary small" : "btn small"} onClick={() => setMine(true)}>Mine</button>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      <div className="stack">
        {rows.map((task) => (
          <article key={task.id} className="card">
            <div className="card-head">
              <h2>{task.title}</h2>
              <Pill tone={task.status === "done" ? "good" : task.due < todayISO() ? "bad" : "warn"}>{task.status}</Pill>
            </div>
            <p className="muted">{personName(db, task.assigneeId)} · due {formatDate(task.due)}{task.orderId ? <> · <Link to={canOffice(user.role) ? `/office/orders/${task.orderId}` : `/production/orders/${task.orderId}`}>{task.orderId}</Link></> : null}</p>
            {task.status !== "done" ? (
              <div className="row-actions">
                {task.status === "open" ? <button type="button" className="btn small" onClick={() => void update(task, "doing")}>Start</button> : null}
                <button type="button" className="btn small primary" onClick={() => void update(task, "done")}>Done</button>
              </div>
            ) : null}
          </article>
        ))}
        {!rows.length ? <p className="empty">No tasks on this list.</p> : null}
      </div>
      {open ? <TaskForm onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function TaskForm({ onClose }: { onClose: () => void }) {
  const { db, user, run } = useBooks()
  const staff = db.users.filter((person) => person.role !== "customer")
  const [title, setTitle] = useState("")
  const [assigneeId, setAssigneeId] = useState(staff[0]?.id ?? "")
  const [orderId, setOrderId] = useState("")
  const [due, setDue] = useState(todayISO())
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const result = await run((current) => addTask(current, user, { title, assigneeId, orderId, due }))
    setBusy(false)
    if (result.error) setError(result.error)
    else onClose()
  }

  return (
    <Drawer title="Assign task" onClose={onClose}>
      <div className="fields">
        <Field label="Task"><input value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field label="Assignee">
          <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
            {staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </Field>
        <Field label="Order">
          <select value={orderId} onChange={(event) => setOrderId(event.target.value)}>
            <option value="">No order</option>
            {db.orders.map((order) => <option key={order.id} value={order.id}>{order.id}</option>)}
          </select>
        </Field>
        <Field label="Due"><input type="date" value={due} onChange={(event) => setDue(event.target.value)} /></Field>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>Assign</button>
      </div>
    </Drawer>
  )
}
