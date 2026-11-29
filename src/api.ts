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
