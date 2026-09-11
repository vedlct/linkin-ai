import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // Served from /best-wool/ on the server, but from the root while developing —
  // a sub-path in development puts the application somewhere other than
  // localhost:5173 and opening that address shows an empty page.
  //
  // This must match where nginx serves the build. Change both together.
  base: command === "build" ? "/best-wool/" : "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    open: true,
  },
}))
