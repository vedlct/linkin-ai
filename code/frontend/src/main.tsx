import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import App from "./App.tsx"
import { AppProviders } from "@/app/providers"

/**
 * A page opened before a new version went live asks for the old version's
 * files, which are gone. Load the new version instead — once: if the reload
 * itself fails the same way, say so rather than reloading for ever.
 */
const RELOADED = "knitops-reloaded-for-new-version"

window.addEventListener("vite:preloadError", (event) => {
  try {
    if (sessionStorage.getItem(RELOADED) === location.pathname) return
    sessionStorage.setItem(RELOADED, location.pathname)
  } catch {
    // No storage: reload anyway; a second failure shows the error.
  }

  event.preventDefault()
  location.reload()
})

window.addEventListener("load", () => {
  // Loaded cleanly: a later new version may reload again.
  window.setTimeout(() => {
    try {
      sessionStorage.removeItem(RELOADED)
    } catch {
      /* nothing kept */
    }
  }, 10000)
})

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProviders>
        <App />
    </AppProviders>
  </StrictMode>
)
