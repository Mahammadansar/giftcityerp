// Excel on the office screens: an Export button that downloads what the screen shows, and a drawer that
// takes an import from template to preview to confirm. Nothing is saved before confirm.
import { useRef, useState } from "react"
import { ApiError, download, explain, upload, uploadForFile } from "../api.ts"
import type { ImportPreview, ImportResult } from "../shared/api.ts"
import { useUser } from "../store.tsx"
import { Drawer, Pill } from "./ui.tsx"

const MAX_BYTES = 2 * 1024 * 1024

/** Downloads the screen's list as an Excel file. path carries the screen's filters. */
export function ExportButton({ path }: { path: string }) {
  const { user } = useUser()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function run() {
    setBusy(true)
    setError("")
    try {
      await download(path, user.id)
    } catch (problem) {
      setError(explain(problem))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void run()}>{busy ? "Preparing…" : "Export to Excel"}</button>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </>
  )
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`

/** list is the API path, such as "customers" or "stock". onDone reloads the screen after a saved import. */
export function ImportDrawer({ list, title, onClose, onDone }: { list: "customers" | "stock"; title: string; onClose: () => void; onDone: () => void }) {
  const { user } = useUser()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [view, setView] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function work(task: () => Promise<void>) {
    setBusy(true)
    setError("")
    try {
      await task()
    } catch (problem) {
      setError(explain(problem))
    } finally {
      setBusy(false)
    }
  }

  function check(chosen: File) {
    setView(null)
    setResult(null)
    setFile(chosen)
    if (!/\.xlsx$/i.test(chosen.name)) return setError("Choose an Excel workbook saved as .xlsx.")
    if (chosen.size > MAX_BYTES) return setError("The file is larger than 2 MB. Split it into smaller files.")
    void work(async () => setView(await upload<ImportPreview>(`/${list}/import/preview`, chosen, user.id)))
  }

  function confirm() {
    if (!file || !view) return
    const { counts } = view
    void work(async () => {
      try {
        setResult(await upload<ImportResult>(`/${list}/import/confirm?new=${counts.new}&update=${counts.update}&error=${counts.error}`, file, user.id))
        setView(null)
        onDone()
      } catch (problem) {
        // The records changed since the preview: show the new preview so nothing is saved unseen.
        if (problem instanceof ApiError && problem.status === 409) setView(await upload<ImportPreview>(`/${list}/import/preview`, file, user.id))
        throw problem
      }
    })
  }

  const counts = view?.counts
  const saving = counts ? counts.new + counts.update : 0
  return (
    <Drawer title={title} onClose={onClose}>
      <div className="fields">
        <p className="muted">
          Fill the template in Excel, then choose the file. You will see what would change before anything is saved. Rows with a problem are left out.
        </p>
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void work(() => download(`/${list}/import/template.xlsx`, user.id))}>Download the template</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => input.current?.click()}>{file ? "Choose another file" : "Choose a file"}</button>
          <input
            ref={input}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            onChange={(event) => {
              const chosen = event.target.files?.[0]
              event.target.value = ""
              if (chosen) check(chosen)
            }}
          />
        </div>
        {file ? <p className="muted">{file.name}</p> : null}
        {busy ? <p role="status">Working…</p> : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}

        {result ? (
          <p className="banner" role="status">
            Imported: {plural(result.added, "new record", "new records")}, {plural(result.updated, "update", "updates")}. {result.skipped ? `${plural(result.skipped, "row was", "rows were")} left as they were.` : ""}
          </p>
        ) : null}

        {view && counts ? (
          <>
            <div className="row-actions" aria-label="What the file would do">
              <Pill tone="good">{plural(counts.new, "new", "new")}</Pill>
              <Pill tone="info">{plural(counts.update, "update", "updates")}</Pill>
              <Pill tone="neutral">{plural(counts.unchanged, "unchanged", "unchanged")}</Pill>
              <Pill tone={counts.error ? "bad" : "neutral"}>{plural(counts.error, "problem", "problems")}</Pill>
            </div>
            {view.ignored.length ? <p className="note">Not read: {view.ignored.join(", ")}. {view.note}</p> : null}
            {view.rows.length ? (
              <ul className="import-rows">
                {view.rows.map((row) => (
                  <li key={row.line}>
                    <span className="muted">Row {row.line}</span> {row.label ? <strong>{row.label}</strong> : null}{" "}
                    {row.action === "new" ? <Pill tone="good">New</Pill> : row.action === "update" ? <Pill tone="info">Changes {row.changes.join(", ")}</Pill> : <span className="form-error">{row.problem}</span>}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="row-actions">
              <button type="button" className="btn primary" disabled={busy || !saving} onClick={confirm}>
                {saving ? `Import ${plural(counts.new, "new record", "new records")} and ${plural(counts.update, "update", "updates")}` : "Nothing to import"}
              </button>
              {counts.error ? (
                <button type="button" className="btn" disabled={busy} onClick={() => void work(() => uploadForFile(`/${list}/import/errors.xlsx`, file!, user.id))}>
                  Download rows with problems
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </Drawer>
  )
}
