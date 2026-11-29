import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Runs before each test file is loaded, so the database path is set before the server opens it.
    setupFiles: ["tests/setup.ts"],
  },
})
