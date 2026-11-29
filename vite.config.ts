import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  server: {
    // The API runs beside Vite (npm run dev). `vite preview` uses the same proxy.
    // PORT moves the API and the proxy together.
    proxy: { "/api": `http://127.0.0.1:${process.env.PORT || 3001}` },
  },
})
