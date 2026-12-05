import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { createBrowserRouter, RouterProvider } from "react-router-dom"
import App from "./App.tsx"
import { DeskProvider } from "./store.tsx"
import "./index.css"

// A data router, so a screen with unsaved changes can hold a navigation and ask first (useBlocker).
// Every page is still declared in App's <Routes>.
const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <DeskProvider>
        <App />
      </DeskProvider>
    ),
  },
])

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
