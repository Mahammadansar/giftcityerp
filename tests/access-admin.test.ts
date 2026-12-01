// Managing users and roles inside a company, and the log of those changes.
import request from "supertest"
import { beforeEach, describe, expect, it } from "vitest"
import { restoreSample } from "../server/data/samples.ts"
import { addNewPermissions } from "../server/data/roles.ts"
import { tenantData } from "../server/data/tenant.ts"
import { DEMO_PASSWORD } from "../src/data/demo.ts"
import type { AccessRoles, AccessUsers, AuditEntry } from "../src/shared/api.ts"
import { app, orderId, seed, signIn, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signIn>>

const owner = () => signIn("layla@giftcity.qa")
const pearlOwner = () => signIn("dana@pearlprints.example")
const login = (email: string, password = DEMO_PASSWORD) => request(app).post("/api/auth/login").send({ email, password })
const users = async (agent: Agent) => (await agent.get("/api/access/users").expect(200)).body as AccessUsers
const roles = async (agent: Agent) => (await agent.get("/api/access/roles").expect(200)).body as AccessRoles
const log = async (agent: Agent) => (await agent.get("/api/access/activity").expect(200)).body.entries as AuditEntry[]
const NEW = { name: "Sami New", email: "Sami@GiftCity.qa", role: "accountant", password: "first-pass-123" }

beforeEach(async () => {
  await seed()
  await restoreSample("pearl")
  sql.prepare("DELETE FROM audit_log").run()
})

describe("users", () => {
  it("can be added, with the access of their role", async () => {
    const admin = await owner()
    const { body } = await admin.post("/api/access/users").send(NEW).expect(201)
    expect((body as AccessUsers).users.find((user) => user.email === "sami@giftcity.qa")).toMatchObject({ name: "Sami New", roleName: "Accountant", title: "Accountant", active: true })
    const sami = await signInWith("sami@giftcity.qa", NEW.password)
    await sami.get("/api/payments").expect(200)
    await sami.get("/api/access/users").expect(403)
    expect(await log(admin)).toMatchObject([{ actor: "Layla Al-Thani", action: "Added user", target: "Sami New (sami@giftcity.qa)", oldValue: "", newValue: "Accountant" }])
  })

  it.each([
    [{ ...NEW, email: "mariam@giftcity.qa" }, 409, "already has an account"],
    [{ ...NEW, email: "dana@pearlprints.example" }, 409, "already has an account"],
    [{ ...NEW, email: "not-an-email" }, 400, "valid email"],
    [{ ...NEW, password: "short" }, 400, "at least 8"],
    [{ ...NEW, role: "no-such-role" }, 404, "Role not found"],
    [{ ...NEW, role: "customer" }, 400, "Choose the customer"],
    [{ ...NEW, customerId: "c-abc" }, 400, "does not belong to a customer"],
    [{ ...NEW, tenantId: "pearl" }, 400, "cannot include"],
  ])("refuses %o", async (body, status, message) => {
    const admin = await owner()
    const response = await admin.post("/api/access/users").send(body).expect(status)
    expect(response.body.error).toContain(message)
    expect(await log(admin)).toEqual([])
  })

  it("can be renamed and given another role, with both values logged", async () => {
    const admin = await owner()
    const mariam = await signIn("mariam@giftcity.qa")
    await mariam.get("/api/payments").expect(200)
    await admin.patch("/api/access/users/u-acc").send({ name: "Mariam H", role: "designer" }).expect(200)
    // The new role applies to the next request.
    await mariam.get("/api/payments").expect(403)
    expect((await log(admin)).map(({ action, oldValue, newValue }) => [action, oldValue, newValue])).toEqual([
      ["Changed user role", "Accountant", "Designer"],
      ["Changed user name", "Mariam Hassan", "Mariam H"],
    ])
  })

  it("cannot sign in once disabled, and loses open sessions", async () => {
    const admin = await owner()
    const mariam = await signIn("mariam@giftcity.qa")
    await admin.patch("/api/access/users/u-acc").send({ active: false }).expect(200)
    await mariam.get("/api/orders").expect(401)
    const refused = await login("mariam@giftcity.qa").expect(401)
    expect(refused.body.error).toBe("This account is disabled. Ask your administrator.")
    expect(refused.get("Set-Cookie")).toBeUndefined()
    // Someone guessing learns nothing about the account.
    expect((await login("mariam@giftcity.qa", "wrong-password").expect(401)).body.error).toBe("That email or password is not on the staff list.")
    await admin.patch("/api/access/users/u-acc").send({ active: true }).expect(200)
    await login("mariam@giftcity.qa").expect(200)
    expect((await log(admin)).map((entry) => entry.action)).toEqual(["Enabled user", "Disabled user"])
  })

  it("can have their password reset, which ends their sessions and is logged without the password", async () => {
    const admin = await owner()
    const mariam = await signIn("mariam@giftcity.qa")
    await admin.post("/api/access/users/u-acc/reset-password").send({ password: "brand-new-secret" }).expect(200)
    await mariam.get("/api/orders").expect(401)
    await login("mariam@giftcity.qa").expect(401)
    await login("mariam@giftcity.qa", "brand-new-secret").expect(200)
    const entries = await log(admin)
    expect(entries).toMatchObject([{ action: "Reset password", target: "Mariam Hassan (mariam@giftcity.qa)" }])
    expect(JSON.stringify(sql.prepare("SELECT * FROM audit_log").all())).not.toContain("brand-new-secret")
  })
})

describe("the company is never locked out", () => {
  /** Leaves Layla as the only person who can manage users. */
  async function onlyOwner() {
    const admin = await owner()
    await admin.patch("/api/access/users/u-admin").send({ active: false }).expect(200)
    return admin
  }

  it.each([
    ["disabled", { active: false }],
    ["demoted", { role: "accountant" }],
  ])("the last person who can manage users cannot be %s", async (_label, change) => {
    const admin = await onlyOwner()
    const before = await log(admin)
    const response = await admin.patch("/api/access/users/u-ceo").send(change).expect(409)
    expect(response.body.error).toBe("At least one active person must be able to manage users.")
    expect((await users(admin)).users.find((user) => user.id === "u-ceo")).toMatchObject({ active: true, role: "ceo" })
    expect(await log(admin)).toEqual(before)
  })

  it("nor can the permission be unticked from the only role that has such a person", async () => {
    const admin = await onlyOwner()
    for (const permissions of [{ "users.manage": false }, { "roles.manage": false }]) {
      await admin.patch("/api/access/roles/ceo").send({ permissions }).expect(409)
    }
    expect((await roles(admin)).roles.find((role) => role.id === "ceo")!.grants).toMatchObject({ "users.manage": "all", "roles.manage": "all" })
  })

  it("allows it while someone else can still manage", async () => {
    const admin = await owner()
    await admin.patch("/api/access/users/u-admin").send({ role: "accountant" }).expect(200)
  })
})

describe("roles", () => {
  it("can be created, ticked, and given to a user", async () => {
    const admin = await owner()
    const created = await admin
      .post("/api/access/roles")
      .send({ name: "Cashier", permissions: { "office.access": "all", "orders.view": "all", "prices.view": "all", "payments.record": "all" } })
      .expect(201)
    const cashier = (created.body as AccessRoles).roles.find((role) => role.name === "Cashier")!
    await admin.post("/api/access/users").send({ ...NEW, role: cashier.id }).expect(201)
    const sami = await signInWith("sami@giftcity.qa", NEW.password)
    await sami.post(`/api/orders/${orderId(125)}/payments`).send({ amount: 1, method: "Cash" }).expect(201)
    await sami.get("/api/payments").expect(403)
    await sami.post(`/api/orders/${orderId(125)}/advance`).expect(403)
    const { body } = await sami.get(`/api/orders/${orderId(125)}`).expect(200)
    expect(body.order.items[0]).not.toHaveProperty("unitCost")

    await admin.patch(`/api/access/roles/${cashier.id}`).send({ name: "Till", permissions: { "orders.view": "own" } }).expect(200)
    expect((await sami.get("/api/orders").expect(200)).body.orders).toEqual([])
    expect((await log(admin)).slice(0, 2).map(({ action, target, oldValue, newValue }) => [action, target, oldValue, newValue])).toEqual([
      ["Changed permission", "Till: orders.view", "All records", "Own records only"],
      ["Renamed role", "Till", "Cashier", "Till"],
    ])
  })

  it("with no screens sends its people to the no-access page", async () => {
    const admin = await owner()
    const created = await admin.post("/api/access/roles").send({ name: "Empty" }).expect(201)
    const empty = (created.body as AccessRoles).roles.find((role) => role.name === "Empty")!
    await admin.post("/api/access/users").send({ ...NEW, role: empty.id }).expect(201)
    const sami = await signInWith("sami@giftcity.qa", NEW.password)
    expect((await sami.get("/api/auth/me").expect(200)).body.user.grants).toEqual({})
    expect((await sami.get("/api/orders").expect(200)).body.orders).toEqual([])
  })

  it("for customers cannot be given anything of the company's", async () => {
    const admin = await owner()
    for (const permissions of [{ "cost.view": "all" }, { "users.manage": "all" }, { "payments.record": "own" }]) {
      await admin.patch("/api/access/roles/customer").send({ permissions }).expect(400)
    }
    await admin.patch("/api/access/roles/customer").send({ permissions: { "orders.view": "all" } }).expect(200)
    // Even a stored grant that should not exist gives a customer nothing more.
    sql.prepare("INSERT INTO role_permissions VALUES ('giftcity', 'customer', 'cost.view', 'all')").run()
    const faisal = await signIn("faisal@abctrading.qa")
    const { body, text } = await faisal.get(`/api/orders/${orderId(125)}`).expect(200)
    expect(text).not.toContain("unitCost")
    expect(body.order.activity).toEqual([])
    await faisal.get(`/api/orders/${orderId(122)}`).expect(404)
  })

  it.each([
    [{ permissions: { "orders.launch": "all" } }, "cannot include"],
    [{ permissions: { "qc.sign": "own" } }, "cannot be limited"],
    [{ permissions: { "artwork.approve": "all" } }, "customer roles only"],
    [{ name: "Admin" }, "already has that name"],
  ])("refuses %o", async (change, message) => {
    const response = await (await owner()).patch("/api/access/roles/accountant").send(change)
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.body.error).toContain(message)
  })
})

describe("managing users without managing roles", () => {
  async function clerk() {
    const admin = await owner()
    await admin.patch("/api/access/roles/accountant").send({ permissions: { "users.manage": "all" } }).expect(200)
    return signIn("mariam@giftcity.qa")
  }

  it("cannot take over or hand out more access than one's own", async () => {
    const mariam = await clerk()
    for (const attempt of [
      mariam.post("/api/access/users/u-ceo/reset-password").send({ password: "taken-over-123" }),
      mariam.patch("/api/access/users/u-ceo").send({ active: false }),
      mariam.patch("/api/access/users/u-acc").send({ role: "ceo" }),
      mariam.post("/api/access/users").send({ ...NEW, role: "admin" }),
    ]) {
      expect((await attempt.expect(403)).body.error).toBe("You can only manage people whose access is within your own.")
    }
    await mariam.post("/api/access/users").send(NEW).expect(201)
    await mariam.get("/api/access/roles").expect(403)
    await login("layla@giftcity.qa").expect(200)
  })
})

describe("one company's access never touches another's", () => {
  it("cannot read, change, or reset the other company's users and roles", async () => {
    const pearl = await pearlOwner()
    const before = sql.prepare("SELECT * FROM users WHERE tenant_id = 'giftcity'").all()
    expect((await users(pearl)).users.every((user) => user.id.startsWith("u-pearl-"))).toBe(true)
    await pearl.patch("/api/access/users/u-acc").send({ active: false }).expect(404)
    await pearl.post("/api/access/users/u-acc/reset-password").send({ password: "not-yours-123" }).expect(404)
    await pearl.patch("/api/access/users/u-pearl-acc").send({ role: "role-from-elsewhere" }).expect(404)
    await pearl.post("/api/access/users").send({ ...NEW, role: "customer", customerId: "c-kat" }).expect(400)
    expect(sql.prepare("SELECT * FROM users WHERE tenant_id = 'giftcity'").all()).toEqual(before)
  })

  it("keeps a permission change inside the company that made it", async () => {
    const pearl = await pearlOwner()
    await pearl.patch("/api/access/roles/accountant").send({ name: "Bookkeeper", permissions: { "payments.void": false } }).expect(200)
    const ours = await owner()
    expect((await roles(ours)).roles.find((role) => role.id === "accountant")).toMatchObject({ name: "Accountant", grants: { "payments.void": "all" } })
    const mariam = await signIn("mariam@giftcity.qa")
    await mariam.post(`/api/orders/${orderId(125)}/payments/PAY-${orderId(125)}/void`).send({ reason: "Test" }).expect(200)
    const lina = await signIn("lina@pearlprints.example")
    await lina.post(`/api/orders/${orderId(1)}/payments/PAY-${orderId(1)}/void`).send({ reason: "Test" }).expect(403)
    expect(await log(ours)).toEqual([])
    expect(await log(pearl)).toHaveLength(2)
  })

  it("keeps the log through a restore, and records the restore", async () => {
    const admin = await owner()
    await admin.patch("/api/access/users/u-acc").send({ title: "Senior Accountant" }).expect(200)
    await admin.post("/api/db/reset").expect(200)
    expect((await log(admin)).map((entry) => entry.action)).toEqual(["Restored sample data", "Changed job title"])
  })
})

describe("permissions added by a later release", () => {
  it("are offered once, without undoing a company's choices", async () => {
    const data = tenantData("giftcity")
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'reports.view'").run()
    sql.prepare("DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key = 'reports.view'").run()
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND role_id = 'accountant' AND permission = 'payments.void'").run()
    await addNewPermissions(data)
    const held = (key: string) => (sql.prepare("SELECT role_id FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = ? ORDER BY role_id").all(key) as { role_id: string }[]).map((row) => row.role_id)
    expect(held("reports.view")).toEqual(["accountant", "admin", "ceo", "sales_manager"])
    expect(held("payments.void")).toEqual(["admin", "ceo"])
  })
})

describe("the platform level", () => {
  async function platform() {
    const { saveAdmin } = await import("../server/data/platform.ts")
    const bcrypt = (await import("bcrypt")).default
    await saveAdmin("Root", "root@platform.example", bcrypt.hashSync("platform-secret", 10))
    const agent = request.agent(app)
    await agent.post("/api/platform/login").send({ email: "root@platform.example", password: "platform-secret" }).expect(200)
    return agent
  }

  it("has no way into a company's records", async () => {
    const root = await platform()
    for (const url of ["/api/orders", `/api/orders/${orderId(125)}`, "/api/payments", "/api/settings", "/api/access/users", "/api/auth/me"]) {
      await root.get(url).expect(401)
    }
    await root.post("/api/db/reset").expect(401)
  })

  it("is closed to company users, even owners", async () => {
    const admin = await owner()
    await admin.get("/api/platform/tenants").expect(401)
    await admin.patch("/api/platform/tenants/pearl").send({ status: "suspended" }).expect(401)
    await request(app).post("/api/platform/login").send({ email: "layla@giftcity.qa", password: DEMO_PASSWORD }).expect(401)
  })

  it("creates a company whose owner can sign in and sees nothing of others", async () => {
    const root = await platform()
    const body = { name: "Dune Gifts", slug: `dune-${Date.now()}`, currency: "AED", owner: { name: "Rana", email: `rana-${Date.now()}@dune.example`, password: "owner-secret-1" } }
    const created = await root.post("/api/platform/tenants").send(body).expect(201)
    expect(Object.keys(created.body.tenant).sort()).toEqual(["createdAt", "id", "isSample", "name", "plan", "slug", "status"])
    await root.post("/api/platform/tenants").send(body).expect(409)

    const rana = await signInWith(body.owner.email, body.owner.password)
    expect((await rana.get("/api/auth/me").expect(200)).body.company).toMatchObject({ name: "Dune Gifts", currency: "AED", isSample: false })
    expect((await rana.get("/api/orders").expect(200)).body.orders).toEqual([])
    expect((await users(rana)).users).toHaveLength(1)
    await rana.get(`/api/orders/${orderId(125)}`).expect(404)
    await rana.post("/api/db/reset").expect(403)

    const id = created.body.tenant.id as string
    await root.patch(`/api/platform/tenants/${id}`).send({ name: "Dune", plan: "pro", status: "suspended" }).expect(200)
    await rana.get("/api/orders").expect(401)
    await root.patch(`/api/platform/tenants/${id}`).send({ status: "active" }).expect(200)
    await login(body.owner.email, body.owner.password).expect(200)
  })
})

async function signInWith(email: string, password: string) {
  const agent = request.agent(app)
  await agent.post("/api/auth/login").send({ email, password }).expect(200)
  return agent
}
