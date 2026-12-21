import react from "@vitejs/plugin-react"
import { defineConfig, type Connect, type Plugin } from "vite"

/** /attendance is the attendance app's own page. In production the server does this; see server/index.ts. */
function attendancePage(): Plugin {
  const serve: Connect.NextHandleFunction = (req, _res, next) => {
    if (/^\/attendance\/?(\?.*)?$/.test(req.url ?? "")) req.url = "/attendance.html"
    next()
  }
  return {
    name: "attendance-page",
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  }
}

export default defineConfig({
  plugins: [react(), attendancePage()],
  // Two apps, built apart: the office desk and the attendance app.
  build: { rolldownOptions: { input: { office: "index.html", attendance: "attendance.html" } } },
  server: {
    // The API runs beside Vite (npm run dev). `vite preview` uses the same proxy.
    // PORT moves the API and the proxy together.
    proxy: { "/api": `http://127.0.0.1:${process.env.PORT || 3001}` },
  },
})
