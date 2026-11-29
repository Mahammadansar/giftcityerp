import fs from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig, type ViteDevServer } from "vite"

const dataFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "data", "db.json")

let queue = Promise.resolve()

function enqueue(task: () => Promise<void> | void) {
  queue = queue.then(task, task).then(
    () => undefined,
    () => undefined,
  )
}

function readDb() {
  try {
    return JSON.parse(fs.readFileSync(dataFile, "utf8")) as Record<string, unknown>
  } catch {
    return null
  }
}

function writeDb(incoming: Record<string, unknown>) {
  const prev = readDb()
  const base = Number(incoming.baseRevision ?? 0)
  const force = Boolean(incoming.force)
  if (prev && !force && base !== Number(prev.revision ?? 0)) {
    return { conflict: true, db: prev }
  }
  const revision = Number(prev?.revision ?? 0) + 1
  const db: Record<string, unknown> = { ...incoming, revision, empty: false }
  delete db.baseRevision
  delete db.force
  delete db.conflict
  fs.mkdirSync(path.dirname(dataFile), { recursive: true })
  fs.writeFileSync(dataFile, JSON.stringify(db))
  return { conflict: false, db }
}

function readBody(req: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

function giftcityApi() {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    const url = req.url?.split("?")[0]
    if (url !== "/api/db") {
      next()
      return
    }
    res.setHeader("Content-Type", "application/json")
    enqueue(async () => {
      try {
        if (req.method === "GET") {
          res.end(JSON.stringify(readDb() ?? { empty: true, revision: 0, version: 0 }))
          return
        }
        if (req.method === "PUT") {
          const raw = await readBody(req)
          const body = JSON.parse(raw) as Record<string, unknown>
          res.end(JSON.stringify(writeDb(body)))
          return
        }
        if (req.method === "DELETE") {
          if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile)
          res.end(JSON.stringify({ empty: true, revision: 0, version: 0 }))
          return
        }
        res.statusCode = 405
        res.end(JSON.stringify({ error: "Method not allowed" }))
      } catch {
        if (!res.headersSent) res.statusCode = 500
        if (!res.writableEnded) res.end(JSON.stringify({ error: "Could not save the books" }))
      }
    })
  }

  return {
    name: "giftcity-api",
    configureServer(server: ViteDevServer) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server: ViteDevServer) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig({
  plugins: [react(), giftcityApi()],
})
