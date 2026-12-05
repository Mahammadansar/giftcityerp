// The search and filters on the Access page's Users list and activity log.
import { describe, expect, it } from "vitest"
import type { AuditEntry, ManagedUser } from "../src/shared/api.ts"
import { activityMatches, NO_USER_FILTERS, userFiltered, userMatches, whatsappStatus } from "../src/shared/filters.ts"

const user = (overrides: Partial<ManagedUser> = {}) =>
  ({ id: "u", name: "Nora Al-Kuwari", email: "nora@giftcity.qa", role: "sales_manager", roleName: "Sales manager", title: "", customerId: null, active: true, manageable: true, canDisable: true, phone: "", whatsappConsent: null, whatsappWithdrawn: false, ...overrides }) as ManagedUser

describe("the Users list's WhatsApp column", () => {
  it("says Agreed, Turned off, Not agreed or No number, and nothing for a customer login", () => {
    expect(whatsappStatus(user({ phone: "+97455512345", whatsappConsent: { at: "2026-01-01", by: "Admin" } }), "staff")).toBe("Agreed")
    expect(whatsappStatus(user({ phone: "+97455512345", whatsappWithdrawn: true }), "staff")).toBe("Turned off")
    expect(whatsappStatus(user({ phone: "", whatsappWithdrawn: true }), "staff")).toBe("Turned off")
    expect(whatsappStatus(user({ phone: "+97455512345" }), "staff")).toBe("Not agreed")
    expect(whatsappStatus(user(), "staff")).toBe("No number")
    expect(whatsappStatus(user({ phone: "+97455512345" }), "customer")).toBe("")
  })

  it("never shows any part of the number", () => {
    for (const withdrawn of [true, false]) for (const consent of [null, { at: "", by: "" }]) {
      expect(whatsappStatus(user({ phone: "+974 5551 2345", whatsappConsent: consent, whatsappWithdrawn: withdrawn }), "staff")).not.toMatch(/\d/)
    }
  })
})

describe("the Users list's filters", () => {
  it("search name or email, ignoring capitals", () => {
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, q: "  NORA " })).toBe(true)
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, q: "giftcity.qa" })).toBe(true)
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, q: "hamad" })).toBe(false)
  })

  it("filter by status, role, and staff or customer login", () => {
    const off = user({ active: false })
    expect(userMatches(off, "staff", { ...NO_USER_FILTERS, status: "active" })).toBe(false)
    expect(userMatches(off, "staff", { ...NO_USER_FILTERS, status: "disabled" })).toBe(true)
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, status: "disabled" })).toBe(false)
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, role: "accountant" })).toBe(false)
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, role: "sales_manager" })).toBe(true)
    expect(userMatches(user(), "staff", { ...NO_USER_FILTERS, kind: "customer" })).toBe(false)
    expect(userMatches(user(), "customer", { ...NO_USER_FILTERS, kind: "customer" })).toBe(true)
  })

  it("show everyone with no filter set", () => {
    expect(userFiltered(NO_USER_FILTERS)).toBe(false)
    expect(userFiltered({ ...NO_USER_FILTERS, q: "x" })).toBe(true)
    expect(userMatches(user({ active: false }), "customer", NO_USER_FILTERS)).toBe(true)
  })
})

describe("the activity log's filters", () => {
  const entry: AuditEntry = { id: "a", at: "2026-12-01T10:00:00Z", actor: "Hamad Al-Sulaiti", action: "Changed role", target: "Sales manager", oldValue: "Off", newValue: "All records" }

  it("search who, the change and what it was on", () => {
    expect(activityMatches(entry, { q: "hamad", actor: "" })).toBe(true)
    expect(activityMatches(entry, { q: "changed ROLE", actor: "" })).toBe(true)
    expect(activityMatches(entry, { q: "sales manager", actor: "" })).toBe(true)
    expect(activityMatches(entry, { q: "", actor: "" })).toBe(true)
    expect(activityMatches(entry, { q: "nora", actor: "" })).toBe(false)
  })

  it("filter by who made the change", () => {
    expect(activityMatches(entry, { q: "", actor: "Hamad Al-Sulaiti" })).toBe(true)
    expect(activityMatches(entry, { q: "", actor: "Nora Al-Kuwari" })).toBe(false)
  })
})
