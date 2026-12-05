const OFFLINE = "Could not reach the server."

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** The server's error messages are written to be shown as they are. */
export const explain = (error: unknown) => (error instanceof ApiError ? error.message : OFFLINE)

/** viewer is the account this tab is showing. The server refuses the call if the cookie belongs to someone else. */
export async function api<T>(method: string, path: string, body?: unknown, viewer?: string): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers["Content-Type"] = "application/json"
  if (viewer) headers["X-Viewer"] = viewer
  const response = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" })
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const message = (data as { error?: unknown } | null)?.error
    throw new ApiError(response.status, typeof message === "string" ? message : OFFLINE)
  }
  return data as T
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

/** Sends a request whose answer may be a file. A refusal is read as the usual error message. */
async function fetchFile(method: string, path: string, file: Blob | undefined, viewer: string | undefined) {
  const headers: Record<string, string> = {}
  if (file) headers["Content-Type"] = XLSX
  if (viewer) headers["X-Viewer"] = viewer
  const response = await fetch(`/api${path}`, { method, headers, body: file, cache: "no-store" }).catch(() => null)
  if (!response) throw new ApiError(0, OFFLINE)
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: unknown } | null
    throw new ApiError(response.status, typeof data?.error === "string" ? data.error : OFFLINE)
  }
  return response
}

/** Saves the answer as a file, named as the server named it. */
async function save(response: Response) {
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "download.xlsx"
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Downloads an Excel file, such as an export or a template. */
export async function download(path: string, viewer?: string) {
  await save(await fetchFile("GET", path, undefined, viewer))
}

/** Sends an Excel file and downloads the file the server answers with. */
export async function uploadForFile(path: string, file: Blob, viewer?: string) {
  await save(await fetchFile("POST", path, file, viewer))
}

/** Sends an Excel file and reads the answer. */
export async function upload<T>(path: string, file: Blob, viewer?: string): Promise<T> {
  const data: unknown = await (await fetchFile("POST", path, file, viewer)).json().catch(() => null)
  if (!data) throw new ApiError(0, OFFLINE)
  return data as T
}
