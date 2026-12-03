// Who may link WhatsApp and manage notices, and who may see staff phone numbers.
import { beforeAll, describe, expect, it } from "vitest"
import { addNewPermissions } from "../server/data/roles.ts"
import { tenantData } from "../server/data/tenant.ts"
import { canOpen } from "../src/shared/navigation.ts"
import { templateGrants } from "../src/shared/permissions.ts"
import type { User } from "../src/types.ts"
import { seed, signInAs, sql } from "./server.ts"

const me = async (agent: Awaited<ReturnType<typeof signInAs>>) => (await agent.get("/api/auth/me").expect(200)).body.user as User

describe("the whatsapp.manage permission", () => {
  beforeAll(seed)

  it("starts with the owner and admin only", () => {
    expect(templateGrants("ceo")["whatsapp.manage"]).toBe("all")
    expect(templateGrants("admin")["whatsapp.manage"]).toBe("all")
    for (const role of ["sales_manager", "sales_executive", "accountant", "production_manager", "designer", "production_staff", "delivery", "store_manager", "customer"]) {
      expect(templateGrants(role)["whatsapp.manage"]).toBeUndefined()
    }
  })

  it("is offered once to a company made before it existed", async () => {
    sql.prepare("DELETE FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'whatsapp.manage'").run()
    sql.prepare("DELETE FROM permissions WHERE tenant_id = 'giftcity' AND key = 'whatsapp.manage'").run()
    await addNewPermissions(tenantData("giftcity"))
    const holders = sql.prepare("SELECT role_id FROM role_permissions WHERE tenant_id = 'giftcity' AND permission = 'whatsapp.manage' ORDER BY role_id").all()
    expect(holders).toEqual([{ role_id: "admin" }, { role_id: "ceo" }])
  })

  it("opens Access on its own", async () => {
    const owner = await signInAs("ceo")
    await owner.patch("/api/access/roles/accountant").send({ permissions: { "whatsapp.manage": "all" } }).expect(200)
    expect(canOpen(await me(await signInAs("accountant")), "/office/access")).toBe(true)
    await seed()
  })
})
