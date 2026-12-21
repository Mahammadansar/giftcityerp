// The attendance app: its own page, bundle, and sign-in. It shares only the server and database with the
// office app, so nothing from the office's screens or store is imported here.
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App.tsx"
import "./style.css"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
