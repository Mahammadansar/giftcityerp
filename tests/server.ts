// Shared setup for tests that call the API.
import path from "node:path"
import request from "supertest"
import { app } from "../server/app.ts"
import { restoreSample } from "../server/data/samples.ts"
import { DATA_DIR, sql } from "../server/data/sqlite.ts"
import { DEMO_PASSWORD, DEMO_USERS } from "../src/data/demo.ts"
import type { Role } from "../src/types.ts"

export { app, sql }

/** Loads Gift City, and only Gift City, into this test file's throwaway database. */
export function seed(): Promise<unknown> {
  // Seeding erases records, so refuse to run against the real data folder.
  if (DATA_DIR === path.resolve(import.meta.dirname, "..", "data")) throw new Error("Tests must not use data/.")
  return restoreSample("giftcity")
}

const year = new Date().getFullYear()
export const orderId = (n: number) => `GC-${year}-${String(n).padStart(5, "0")}`

export const accountFor = (role: Role) => DEMO_USERS.find((user) => user.role === role)!

/** A Supertest agent keeps the session cookie between requests. */
export async function signIn(email: string) {
  const agent = request.agent(app)
  await agent.post("/api/auth/login").send({ email, password: DEMO_PASSWORD }).expect(200)
  return agent
}

export const signInAs = (role: Role) => signIn(accountFor(role).email)
