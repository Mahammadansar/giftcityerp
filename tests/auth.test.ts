import request from "supertest"
import { beforeAll, describe, expect, it } from "vitest"
import { DEMO_PASSWORD, DEMO_USERS } from "../src/data/demo.ts"
import { app, seed, signInAs, sql } from "./server.ts"

const SECRET = /password|\$2[aby]\$/i
const login = (body: object) => request(app).post("/api/auth/login").send(body)

beforeAll(seed)

describe("login", () => {
  it.each(DEMO_USERS)("signs in $email as $role", async ({ email, role }) => {
    const response = await login({ email, password: DEMO_PASSWORD }).expect(200)
    expect(response.body.user).toMatchObject({ email, role })
    expect(response.text).not.toMatch(SECRET)
    const [cookie] = response.get("Set-Cookie")!
    expect(cookie).toMatch(/^gc_session=.+; .*HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
  })

  it("ignores the case of the email", async () => {
    await login({ email: "LAYLA@GiftCity.qa", password: DEMO_PASSWORD }).expect(200)
  })

  it.each([
    ["a wrong password", { email: "layla@giftcity.qa", password: "wrong" }],
    ["an unknown email", { email: "nobody@giftcity.qa", password: DEMO_PASSWORD }],
  ])("refuses %s without setting a cookie", async (_label, body) => {
    const response = await login(body).expect(401)
    expect(response.body).toEqual({ error: "That email or password is not on the staff list." })
    expect(response.get("Set-Cookie")).toBeUndefined()
  })

  it("asks for both fields", async () => {
    await login({ email: "layla@giftcity.qa" }).expect(400)
    await login({}).expect(400)
  })

  it("stores only bcrypt hashes", () => {
    const hashes = (sql.prepare("SELECT password_hash AS hash FROM users").all() as { hash: string }[]).map((row) => row.hash)
    expect(new Set(hashes).size).toBe(DEMO_USERS.length)
    for (const hash of hashes) expect(hash).toMatch(/^\$2b\$10\$/)
  })
})

describe("sessions", () => {
  it.each([
    ["get", "/api/auth/me"],
    ["post", "/api/auth/logout"],
    ["get", "/api/orders"],
    ["post", "/api/orders"],
    ["get", "/api/payments"],
    ["post", "/api/db/reset"],
  ] as const)("a missing session gets 401 from %s %s", async (method, url) => {
    const response = await request(app)[method](url).expect(401)
    expect(response.body).toEqual({ error: "Sign in to continue." })
  })

  it("refuses a made-up cookie", async () => {
    await request(app).get("/api/auth/me").set("Cookie", "gc_session=made-up").expect(401)
  })

  it("returns the signed-in user without secrets", async () => {
    const user = await signInAs("accountant")
    const response = await user.get("/api/auth/me").expect(200)
    expect(response.body.user.role).toBe("accountant")
    expect(response.text).not.toMatch(SECRET)
  })

  it("ends at logout, even if the old cookie is sent again", async () => {
    const response = await login({ email: "layla@giftcity.qa", password: DEMO_PASSWORD }).expect(200)
    const cookie = response.get("Set-Cookie")![0]!.split(";")[0]!
    await request(app).get("/api/auth/me").set("Cookie", cookie).expect(200)
    await request(app).post("/api/auth/logout").set("Cookie", cookie).expect(200)
    await request(app).get("/api/auth/me").set("Cookie", cookie).expect(401)
  })

  it("ends when it expires", async () => {
    const user = await signInAs("admin")
    sql.prepare("UPDATE sessions SET expires_at = 0 WHERE user_id = 'u-admin'").run()
    await user.get("/api/auth/me").expect(401)
  })
})
