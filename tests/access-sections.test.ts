// Which parts of the Access page each person gets. The server refuses the routes behind any part that
// is hidden; this checks the page offers only what will be accepted.
import { describe, expect, it } from "vitest"
import { accessSections, accessView, menuFor } from "../src/shared/navigation.ts"
import type { PermissionKey } from "../src/shared/permissions.ts"
import type { User } from "../src/types.ts"

const person = (...keys: PermissionKey[]) => ({ kind: "staff", role: "custom", grants: Object.fromEntries(["office.access", ...keys].map((key) => [key, "all"])) }) as Pick<User, "kind" | "grants" | "role">
const shape = (user: ReturnType<typeof person>) => accessSections(user).map((section) => [section.label, section.views])

describe("the Access page's sections", () => {
  it("groups Users and Roles under People, then the activity log, then WhatsApp", () => {
    expect(shape(person("users.manage", "roles.manage", "whatsapp.manage"))).toEqual([
      ["People", ["users", "roles"]],
      ["Activity log", ["activity"]],
      ["WhatsApp", ["whatsapp"]],
    ])
  })

  it.each([
    [["users.manage"], [["People", ["users"]], ["Activity log", ["activity"]]]],
    [["roles.manage"], [["People", ["roles"]], ["Activity log", ["activity"]]]],
    [["whatsapp.manage"], [["WhatsApp", ["whatsapp"]]]],
    [["users.manage", "whatsapp.manage"], [["People", ["users"]], ["Activity log", ["activity"]], ["WhatsApp", ["whatsapp"]]]],
    [[], []],
  ] as [PermissionKey[], unknown][])("with %j, shows %j", (keys, expected) => {
    expect(shape(person(...keys))).toEqual(expected)
  })

  it("opens the view an old ?tab= link names, when the person may open it", () => {
    const all = person("users.manage", "roles.manage", "whatsapp.manage")
    expect(["users", "roles", "activity", "whatsapp"].map((tab) => accessView(all, tab))).toEqual(["users", "roles", "activity", "whatsapp"])
  })

  it("falls back to the person's first view for a missing, unknown or closed tab", () => {
    expect(accessView(person("users.manage", "roles.manage"), null)).toBe("users")
    expect(accessView(person("roles.manage"), "users")).toBe("roles")
    expect(accessView(person("whatsapp.manage"), "activity")).toBe("whatsapp")
    expect(accessView(person("users.manage"), "nonsense")).toBe("users")
    expect(accessView(person(), "users")).toBeUndefined()
  })

  it("is in the menu exactly when there is a section to show", () => {
    const keys: PermissionKey[] = ["users.manage", "roles.manage", "whatsapp.manage"]
    for (let mask = 0; mask < 8; mask++) {
      const user = person(...keys.filter((_key, index) => mask & (1 << index)))
      expect(menuFor(user).some((entry) => entry.path === "/office/access"), String(mask)).toBe(accessSections(user).length > 0)
    }
  })
})
