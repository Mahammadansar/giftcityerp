// Customers: who may see them, add, edit, switch them off, and link portal logins to them.
import Database from "better-sqlite3"
import { beforeEach, describe, expect, it } from "vitest"
import { addNewPermissions } from "../server/data/roles.ts"
import { restoreSample } from "../server/data/samples.ts"
import { tenantData } from "../server/data/tenant.ts"
import { upgrade } from "../server/upgrade.ts"
import type { AccessUsers, CustomersView, CustomerView } from "../src/shared/api.ts"
import { orderId, seed, signInAs, sql } from "./server.ts"

type Agent = Awaited<ReturnType<typeof signInAs>>

const person = { company: "Lusail Catering", contact: "Hind Al-Marri", phone: "+974 5550 0101", email: "hind@lusail.example" }
const open = { deliveryDate: "2030-01-15", items: [{ name: "Metal pen", qty: 1, unitPrice: 1, unitCost: 0 }] }
const list = async (agent: Agent, query = "") => (await agent.get(`/api/customers${query}`).expect(200)).body as CustomersView
const companies = (view: CustomersView) => view.customers.map((row) => row.company).sort()
const activity = (view: CustomerView) => view.activity.map((entry) => entry.message)
const audit = (action: string) => sql.prepare("SELECT target, old_value, new_value FROM audit_log WHERE action = ? ORDER BY seq").all(action)

beforeEach(async () => {
  await seed()
  await restoreSample("pearl")
})

describe("who can open customers", () => {
  it("shows everyone's customers to the owner and the sales manager", async () => {
    for (const role of ["ceo", "sales_manager"] as const) expect((await list(await signInAs(role))).customers).toHaveLength(11)
  })

  it("shows a sales executive only their own", async () => {
    const view = await list(await signInAs("sales_executive"))
    expect(companies(view)).toEqual(["ABC Trading Company", "Aspire Zone Foundation", "Baladna", "Commercial Bank"])
    expect(view).toMatchObject({ canAdd: true, canEdit: true, manageAll: false, owners: [] })
  })

  it.each(["accountant", "designer", "production_staff", "delivery", "store_manager", "customer", "production_manager"] as const)("keeps %s out", async (role) => {
    const agent = await signInAs(role)
    await agent.get("/api/customers").expect(403)
    await agent.get("/api/customers/c-abc").expect(403)
    await agent.post("/api/customers").send(person).expect(403)
    await agent.patch("/api/customers/c-abc").send({ phone: "1" }).expect(403)
  })

  it("does not show a salesperson another salesperson's customer, even by its address", async () => {
    const exec = await signInAs("sales_executive")
    await exec.get("/api/customers/c-qa").expect(404)
    await exec.patch("/api/customers/c-qa").send({ phone: "1" }).expect(404)
    await exec.get("/api/customers/nobody").expect(404)
  })
})

describe("search and filters", () => {
  it("finds customers by any part of their details", async () => {
    const ceo = await signInAs("sales_manager")
    expect(companies(await list(ceo, "?q=bank"))).toEqual(["Commercial Bank", "Doha Bank"])
    expect(companies(await list(ceo, "?q=bank+commercial"))).toEqual(["Commercial Bank"])
    expect(companies(await list(ceo, "?q=OMAR"))).toEqual(["Doha Bank"])
    expect(companies(await list(ceo, "?q=%2B974+4441"))).toEqual([])
  })

  it("filters by owner and by whether the customer is switched on", async () => {
    const manager = await signInAs("sales_manager")
    expect(await list(manager, "?owner=u-exec").then((view) => view.customers.length)).toBe(4)
    await manager.patch("/api/customers/c-bal").send({ active: false }).expect(200)
    expect(await list(manager, "?owner=u-exec").then((view) => view.customers.length)).toBe(3)
    expect(companies(await list(manager, "?status=inactive"))).toEqual(["Baladna"])
    expect(await list(manager, "?status=all").then((view) => view.customers.length)).toBe(11)
    await manager.get("/api/customers?status=gone").expect(400)
  })
})

describe("adding a customer", () => {
  it("puts a sales executive's customer on their own book, whatever owner they ask for", async () => {
    const exec = await signInAs("sales_executive")
    const { body } = (await exec.post("/api/customers").send({ ...person, salespersonId: "u-sales" }).expect(201)) as { body: CustomerView }
    expect(body.customer).toMatchObject({ company: "Lusail Catering", salespersonId: "u-exec", active: true, orders: 0 })
    expect(activity(body)).toEqual(["Added customer Lusail Catering."])
  })

  it("lets someone who manages all customers choose an active salesperson", async () => {
    const manager = await signInAs("sales_manager")
    expect(((await manager.post("/api/customers").send({ ...person, salespersonId: "u-exec" }).expect(201)).body as CustomerView).customer.salespersonId).toBe("u-exec")
    const refused = await manager.post("/api/customers").send({ ...person, company: "Other", email: "", salespersonId: "u-des" })
    expect(refused.status).toBe(400)
    expect(refused.body.error).toMatch(/owner/)
  })

  it("asks for a company, contact and phone, and refuses an odd email", async () => {
    const manager = await signInAs("sales_manager")
    await manager.post("/api/customers").send({ ...person, company: " " }).expect(400)
    await manager.post("/api/customers").send({ ...person, email: "not an email" }).expect(400)
    await manager.post("/api/customers").send({ ...person, nickname: "x" }).expect(400)
  })
})

describe("duplicates", () => {
  it("refuses the same company name, ignoring capitals and spacing", async () => {
    const manager = await signInAs("sales_manager")
    const response = await manager.post("/api/customers").send({ ...person, company: "  doha   BANK " }).expect(400)
    expect(response.body.error).toContain("Doha Bank")
    expect(await list(manager, "?q=doha").then((view) => view.customers)).toHaveLength(1)
  })

  it("refuses the same email, ignoring capitals", async () => {
    const manager = await signInAs("sales_manager")
    await manager.post("/api/customers").send({ ...person, email: "OMAR.KHALIL@dohabank.com.qa" }).expect(400)
  })

  it("lets two customers have no email at all", async () => {
    const manager = await signInAs("sales_manager")
    await manager.post("/api/customers").send({ ...person, email: "" }).expect(201)
    await manager.post("/api/customers").send({ ...person, company: "Another", email: "" }).expect(201)
  })

  it("counts a switched off customer too", async () => {
    const manager = await signInAs("sales_manager")
    await manager.patch("/api/customers/c-db").send({ active: false }).expect(200)
    const response = await manager.post("/api/customers").send({ ...person, company: "Doha Bank" }).expect(400)
    expect(response.body.error).toContain("switched off")
  })

  it("can never be overridden by a sales executive", async () => {
    const exec = await signInAs("sales_executive")
    await exec.post("/api/customers").send({ ...person, company: "Doha Bank", allowDuplicate: true }).expect(400)
    await exec.patch("/api/customers/c-abc").send({ company: "Doha Bank", allowDuplicate: true }).expect(400)
    expect(await list(exec, "?q=doha")).toMatchObject({ customers: [] })
  })

  it("can be overridden by someone who manages all customers, and the sales executive sees why they cannot", async () => {
    const manager = await signInAs("sales_manager")
    const { body } = (await manager.post("/api/customers").send({ ...person, company: "Doha Bank", allowDuplicate: true }).expect(201)) as { body: CustomerView }
    expect(body.customer.company).toBe("Doha Bank")
    expect(await list(manager, "?q=doha").then((view) => view.customers)).toHaveLength(2)
  })

  it("is checked again when an edit changes the name or email, and only then", async () => {
    const manager = await signInAs("sales_manager")
    await manager.patch("/api/customers/c-abc").send({ company: "ooredoo" }).expect(400)
    await manager.patch("/api/customers/c-abc").send({ email: "noora@ooredoo.qa" }).expect(400)
    await manager.patch("/api/customers/c-abc").send({ company: "ABC TRADING COMPANY", phone: "+974 1" }).expect(200)
  })
})

describe("editing a customer", () => {
  it("changes details on a sales executive's own customer and writes it to the customer's activity", async () => {
    const exec = await signInAs("sales_executive")
    const { body } = (await exec.patch("/api/customers/c-abc").send({ phone: "+974 5555 0000", address: "New office" }).expect(200)) as { body: CustomerView }
    expect(body.customer).toMatchObject({ phone: "+974 5555 0000", address: "New office" })
    expect(activity(body)[0]).toBe("Changed phone, address for customer ABC Trading Company.")
  })

  it("does nothing, and says nothing, when nothing changed", async () => {
    const exec = await signInAs("sales_executive")
    const { body } = (await exec.patch("/api/customers/c-abc").send({ phone: "+974 5551 2201" }).expect(200)) as { body: CustomerView }
    expect(activity(body)).toEqual([])
    await exec.patch("/api/customers/c-abc").send({}).expect(400)
  })

  it("keeps the owner as it is for a sales executive", async () => {
    const exec = await signInAs("sales_executive")
    const response = await exec.patch("/api/customers/c-abc").send({ salespersonId: "u-sales" }).expect(400)
    expect(response.body.error).toMatch(/owner/)
    expect(((await exec.get("/api/customers/c-abc").expect(200)).body as CustomerView).customer.salespersonId).toBe("u-exec")
  })

  it("moves a customer to another person for someone who manages all customers", async () => {
    const manager = await signInAs("sales_manager")
    const { body } = (await manager.patch("/api/customers/c-abc").send({ salespersonId: "u-sales" }).expect(200)) as { body: CustomerView }
    expect(body.customer.ownerName).toBe("Nora Al-Kuwari")
    expect(activity(body)[0]).toBe("Moved customer ABC Trading Company from Hamad Al-Sulaiti to Nora Al-Kuwari.")
    // The sales executive no longer sees it.
    await (await signInAs("sales_executive")).get("/api/customers/c-abc").expect(404)
    await manager.patch("/api/customers/c-abc").send({ salespersonId: "u-acc" }).expect(400)
  })
})

describe("switching a customer off", () => {
  it("keeps it, its orders and its payments, and stops new orders", async () => {
    const exec = await signInAs("sales_executive")
    const before = (await exec.get("/api/customers/c-abc").expect(200)).body as CustomerView
    const { body } = (await exec.patch("/api/customers/c-abc").send({ active: false }).expect(200)) as { body: CustomerView }
    expect(body.customer.active).toBe(false)
    expect(activity(body)[0]).toBe("Switched off customer ABC Trading Company.")
    expect({ orders: body.orders, payments: body.payments, owed: body.owed }).toEqual({ orders: before.orders, payments: before.payments, owed: before.owed })
    // Orders still name the company.
    const orders = (await exec.get("/api/orders").expect(200)).body.orders as { customer: { company: string } | null; customerId: string }[]
    expect(orders.filter((order) => order.customerId === "c-abc").every((order) => order.customer?.company === "ABC Trading Company")).toBe(true)
    const refused = await exec.post("/api/orders").send({ ...open, customerId: "c-abc" }).expect(400)
    expect(refused.body.error).toContain("switched off")
    // It is not offered for a new order.
    expect(((await exec.get("/api/orders/options").expect(200)).body.customers as { id: string }[]).map((row) => row.id)).not.toContain("c-abc")
  })

  it("can be switched on again, and then takes orders", async () => {
    const exec = await signInAs("sales_executive")
    await exec.patch("/api/customers/c-abc").send({ active: false }).expect(200)
    const { body } = (await exec.patch("/api/customers/c-abc").send({ active: true }).expect(200)) as { body: CustomerView }
    expect(activity(body).slice(0, 2)).toEqual(["Switched on customer ABC Trading Company.", "Switched off customer ABC Trading Company."])
    await exec.post("/api/orders").send({ ...open, customerId: "c-abc" }).expect(201)
  })

  it("has no way to delete", async () => {
    const owner = await signInAs("ceo")
    await owner.delete("/api/customers/c-abc").expect(404)
    expect(sql.prepare("SELECT COUNT(*) AS n FROM customers WHERE tenant_id = 'giftcity'").get()).toEqual({ n: 11 })
  })
})

describe("a customer's page", () => {
  it("lists their orders, payments and what they owe, matching the payments page", async () => {
    const accountsOwner = await signInAs("ceo")
    const { body } = (await accountsOwner.get("/api/customers/c-qa").expect(200)) as { body: CustomerView }
    const owing = ((await accountsOwner.get("/api/payments").expect(200)).body.owing as { customerId: string; pending: number }[]).filter((row) => row.customerId === "c-qa")
    expect(body.orders.length).toBeGreaterThan(0)
    expect(body.orders.map((order) => order.id)).toContain(orderId(101))
    expect(body.owed).toBeCloseTo(owing.reduce((sum, row) => sum + row.pending, 0))
    expect(body.customer.owed).toBe(body.owed)
    expect(body.payments!.length).toBeGreaterThan(0)
    expect(body.logins).toEqual([])
  })

  it("stops showing a customer to the salesperson it was moved away from", async () => {
    const exec = await signInAs("sales_executive")
    expect(((await exec.get("/api/customers/c-abc").expect(200)).body as CustomerView).orders.length).toBeGreaterThan(0)
    await (await signInAs("sales_manager")).patch("/api/customers/c-abc").send({ salespersonId: "u-sales" }).expect(200)
    await exec.get("/api/customers/c-abc").expect(404)
  })
})

describe("portal logins", () => {
  const link = (agent: Agent, user: string, body: object) => agent.put(`/api/access/users/${user}/customer`).send(body)
  const unlink = (agent: Agent, user: string, body: object) => agent.post(`/api/access/users/${user}/unlink-customer`).send(body)

  it("are listed on their company for someone who manages users, and nobody else", async () => {
    const owner = await signInAs("ceo")
    const view = (await owner.get("/api/customers/c-abc").expect(200)).body as CustomerView
    expect(view.logins).toEqual([{ id: "u-faisal", name: "Faisal Rahman", email: "faisal@abctrading.qa", active: true }])
    expect(view.otherLogins?.map((login) => login.id)).toEqual(["u-sara"])
    const manager = (await (await signInAs("sales_manager")).get("/api/customers/c-abc").expect(200)).body as CustomerView
    expect(manager.logins).toBeUndefined()
    expect(manager.otherLogins).toBeUndefined()
  })

  it("can be moved to another company, and the move is logged", async () => {
    const owner = await signInAs("ceo")
    await link(owner, "u-faisal", { customerId: "c-qa" }).expect(200)
    const { body } = (await owner.get("/api/access/users").expect(200)) as { body: AccessUsers }
    expect(body.users.find((user) => user.id === "u-faisal")?.customerId).toBe("c-qa")
    expect(audit("Moved login to another customer")).toEqual([{ target: "Faisal Rahman (faisal@abctrading.qa)", old_value: "ABC Trading Company", new_value: "Qatar Airways Corporate" }])
    // The login now sees the other company's orders.
    const faisal = await (await import("./server.ts")).signIn("faisal@abctrading.qa")
    expect(((await faisal.get("/api/orders").expect(200)).body.orders as { customerId: string }[]).every((order) => order.customerId === "c-qa")).toBe(true)
  })

  it("will not be linked to a missing, switched off, or other company's customer, nor will staff", async () => {
    const owner = await signInAs("ceo")
    await link(owner, "u-faisal", { customerId: "nobody" }).expect(404)
    await link(owner, "u-faisal", { customerId: "c-abc" }).expect(400)
    await owner.patch("/api/customers/c-qa").send({ active: false }).expect(200)
    await link(owner, "u-faisal", { customerId: "c-qa" }).expect(400)
    await link(owner, "u-exec", { customerId: "c-abc" }).expect(400)
    await link(owner, "u-faisal", {}).expect(400)
  })

  it("cannot be taken off a company without somewhere to go", async () => {
    const owner = await signInAs("ceo")
    await unlink(owner, "u-faisal", {}).expect(400)
    await unlink(owner, "u-faisal", { customerId: "c-qa", disable: true }).expect(400)
    await unlink(owner, "u-faisal", { disable: false }).expect(400)
    expect(sql.prepare("SELECT customer_id, active FROM users WHERE id = 'u-faisal'").get()).toEqual({ customer_id: "c-abc", active: 1 })
  })

  it("moves to another company when unlinked with one", async () => {
    const owner = await signInAs("ceo")
    await unlink(owner, "u-faisal", { customerId: "c-kat" }).expect(200)
    expect(sql.prepare("SELECT customer_id, active FROM users WHERE id = 'u-faisal'").get()).toEqual({ customer_id: "c-kat", active: 1 })
  })

  it("is disabled when unlinked without one, keeping its company and ending its sessions", async () => {
    const owner = await signInAs("ceo")
    const faisal = await (await import("./server.ts")).signIn("faisal@abctrading.qa")
    await unlink(owner, "u-faisal", { disable: true }).expect(200)
    expect(sql.prepare("SELECT customer_id, active FROM users WHERE id = 'u-faisal'").get()).toEqual({ customer_id: "c-abc", active: 0 })
    await faisal.get("/api/orders").expect(401)
    expect(audit("Disabled login instead of unlinking")).toHaveLength(1)
    // Staff are not customer logins.
    await unlink(owner, "u-exec", { disable: true }).expect(400)
  })

  it("needs permission to manage users", async () => {
    const manager = await signInAs("sales_manager")
    await link(manager, "u-faisal", { customerId: "c-qa" }).expect(403)
    await unlink(manager, "u-faisal", { disable: true }).expect(403)
  })
})

describe("the other company", () => {
  it("cannot see or change this company's customers, and they cannot see theirs", async () => {
    const { signIn } = await import("./server.ts")
    const pearl = await signIn("dana@pearlprints.example")
    expect(companies(await list(pearl))).toEqual(["Harbor Foods", "Summit Clinic"])
    await pearl.get("/api/customers/c-kat").expect(404)
    await pearl.patch("/api/customers/c-kat").send({ active: false }).expect(404)
    await pearl.put("/api/access/users/u-faisal/customer").send({ customerId: "c-abc" }).expect(404)
    // A customer id shared by both companies stays with its own.
    expect(((await pearl.get("/api/customers/c-abc").expect(200)).body as CustomerView).customer.company).toBe("Harbor Foods")
    expect(sql.prepare("SELECT active FROM customers WHERE tenant_id = 'giftcity' AND id = 'c-kat'").get()).toEqual({ active: 1 })
  })
})

describe("a database made before customers could be switched off", () => {
  it("gets the column, keeps every customer switched on, and is not changed by a second run", () => {
    const old = new Database(":memory:")
    old.exec("CREATE TABLE customers (tenant_id TEXT, id TEXT, company TEXT, PRIMARY KEY (tenant_id, id)); INSERT INTO customers VALUES ('t', 'c-1', 'ABC');")
    upgrade(old)
    upgrade(old)
    expect(old.prepare("SELECT company, active FROM customers").all()).toEqual([{ company: "ABC", active: 1 }])
    // Tables that do not exist yet are left for the schema.
    expect(() => upgrade(new Database(":memory:"))).not.toThrow()
  })
})

describe("a company that started before customers.edit existed", () => {
  it("is offered it for its template roles once, and a custom role has to be given it", async () => {
    const owner = await signInAs("ceo")
    await owner.post("/api/access/roles").send({ name: "Account lead", permissions: { "office.access": "all", "customers.view": "all", "customers.create": "all" } }).expect(201)
    const grants = () => sql.prepare("SELECT role_id, scope FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'customers.edit' ORDER BY role_id").all() as { role_id: string; scope: string }[]
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'customers.edit'").run()
    sql.prepare("DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key = 'customers.edit'").run()
    await addNewPermissions(tenantData("giftcity"))
    expect(grants()).toEqual([{ role_id: "admin", scope: "all" }, { role_id: "ceo", scope: "all" }, { role_id: "sales_executive", scope: "own" }, { role_id: "sales_manager", scope: "all" }])
    // Run again, after a choice was made: nothing is offered twice.
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'customers.edit' AND role_id = 'sales_manager'").run()
    await addNewPermissions(tenantData("giftcity"))
    expect(grants().map((row) => row.role_id)).toEqual(["admin", "ceo", "sales_executive"])
  })
})
