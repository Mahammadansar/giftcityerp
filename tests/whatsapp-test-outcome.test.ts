import { describe, expect, it } from "vitest"
import { testOutcome } from "../src/shared/filters.ts"

describe("the words for the last test message", () => {
  it("says nothing before any test", () => {
    expect(testOutcome({ mock: false, last: null })).toBeNull()
  })

  it("says waiting, and why when it is being tried again", () => {
    expect(testOutcome({ mock: false, last: { at: "t", status: "waiting", error: "" } })).toMatchObject({ tone: "info", text: expect.stringMatching(/^Waiting to be sent\./) })
    expect(testOutcome({ mock: false, last: { at: "t", status: "waiting", error: "The connection dropped." } })!.text).toContain("Trying again after: The connection dropped.")
  })

  it("says sent, and in test mode that nothing really left the server", () => {
    expect(testOutcome({ mock: false, last: { at: "t", status: "sent", error: "" } })).toEqual({ tone: "good", text: "Sent." })
    expect(testOutcome({ mock: true, last: { at: "t", status: "sent", error: "" } })!.text).toBe("Sent. This is test mode, so nothing really left the server.")
  })

  it("says failed with the plain reason", () => {
    expect(testOutcome({ mock: false, last: { at: "t", status: "failed", error: "This number is not on WhatsApp." } })).toEqual({ tone: "bad", text: "Failed: This number is not on WhatsApp." })
    expect(testOutcome({ mock: false, last: { at: "t", status: "failed", error: "" } })!.text).toBe("Failed: The message could not be sent.")
  })
})
