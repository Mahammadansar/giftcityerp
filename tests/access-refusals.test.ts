// The Access page hides what a person cannot use. The server must still refuse it.
import { beforeAll, describe, expect, it } from "vitest"
import type { PermissionKey } from "../src/shared/permissions.ts"
import { seed, signIn, signInAs } from "./server.ts"

async function personWith(name: string, keys: PermissionKey[]) {
  const owner = await signInAs("ceo")
  const permissions = Object.fromEntries(["office.access", ...keys].map((key) => [key, "all"]))
  const created = await owner.post("/api/access/roles").send({ name, permissions }).expect(201)
  const role = created.body.roles.find((entry: { name: string }) => entry.name === name)
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@giftcity.qa`
  await owner.post("/api/access/users").send({ name, email, role: role.id, password: "giftcity" }).expect(201)
  return signIn(email)
}

const ROUTES: ["get" | "post" | "patch" | "put", string, "users" | "roles" | "log" | "whatsapp"][] = [
  ["get", "/api/access/users", "users"],
  ["post", "/api/access/users", "users"],
  ["patch", "/api/access/users/u-sales", "users"],
  ["post", "/api/access/users/u-sales/reset-password", "users"],
  ["get", "/api/access/roles", "roles"],
  ["post", "/api/access/roles", "roles"],
  ["patch", "/api/access/roles/accountant", "roles"],
  ["get", "/api/access/activity", "log"],
  ["get", "/api/access/whatsapp", "whatsapp"],
  ["post", "/api/access/whatsapp/link", "whatsapp"],
  ["post", "/api/access/whatsapp/unlink", "whatsapp"],
  ["put", "/api/access/whatsapp/rules", "whatsapp"],
  ["patch", "/api/access/whatsapp/limits", "whatsapp"],
]

describe("the server refuses every part of Access the page hides", () => {
  beforeAll(seed)

  it.each([
    ["Notice keeper", ["whatsapp.manage"], ["whatsapp"]],
    ["People keeper", ["users.manage"], ["users", "log"]],
    ["Role keeper", ["roles.manage"], ["roles", "log"]],
  ] as [string, PermissionKey[], string[]][])("%s gets 403 outside its own sections", async (name, keys, allowed) => {
    const agent = await personWith(name, keys)
    for (const [method, url, part] of ROUTES) {
      if (allowed.includes(part)) continue
      const response = await agent[method](url).send({})
      expect(response.status, `${method} ${url}`).toBe(403)
    }
  })
})
