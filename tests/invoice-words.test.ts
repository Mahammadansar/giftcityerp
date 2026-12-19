// The numbers and wording on the printed invoice.
import { describe, expect, it } from "vitest"
import { amountInWords, numberToWords, printedDate, printedNumber } from "../src/invoice.ts"

describe("numbers in words", () => {
  it.each([
    [0, "Zero"],
    [1, "One"],
    [13, "Thirteen"],
    [40, "Forty"],
    [45, "Forty Five"],
    [100, "One Hundred"],
    [840, "Eight Hundred Forty"],
    [1000, "One Thousand"],
    [1234, "One Thousand Two Hundred Thirty Four"],
    [20_005, "Twenty Thousand Five"],
    [100_000, "One Hundred Thousand"],
    [1_000_000, "One Million"],
    [1_250_300, "One Million Two Hundred Fifty Thousand Three Hundred"],
    [1_000_000_000, "One Billion"],
  ])("%i is %s", (value, words) => expect(numberToWords(value)).toBe(words))

  it("refuses a fraction or a negative number", () => {
    expect(() => numberToWords(1.5)).toThrow(RangeError)
    expect(() => numberToWords(-1)).toThrow(RangeError)
  })
})

describe("the amount in words", () => {
  it("reads like the client's invoice", () => {
    expect(amountInWords(840, "QAR")).toBe("Qatari Riyals Eight Hundred Forty Only")
  })
  it("adds the hundredths in the currency's own word", () => {
    expect(amountInWords(840.5, "QAR")).toBe("Qatari Riyals Eight Hundred Forty and Fifty Dirhams Only")
    expect(amountInWords(12.01, "QAR")).toBe("Qatari Riyals Twelve and One Dirham Only")
    expect(amountInWords(5.25, "USD")).toBe("US Dollars Five and Twenty Five Cents Only")
  })
  it("writes a currency with no known name for its hundredths as a fraction", () => {
    expect(amountInWords(7.05, "CHF")).toBe("Swiss Francs Seven and 05/100 Only")
  })
  it("uses the singular for exactly one", () => {
    expect(amountInWords(1, "QAR")).toBe("Qatari Riyal One Only")
  })
  it("is not thrown off by a total that is a few thousandths away from whole", () => {
    expect(amountInWords(0.1 + 0.2, "QAR")).toBe("Qatari Riyals Zero and Thirty Dirhams Only")
    expect(amountInWords(839.9999999, "QAR")).toBe("Qatari Riyals Eight Hundred Forty Only")
  })
})

describe("the printed number and date", () => {
  it("shortens the year of a document number to two digits, and leaves the rest", () => {
    expect(printedNumber("INV-2026-00125")).toBe("INV-26-00125")
    expect(printedNumber("QT-2026-01396")).toBe("QT-26-01396")
    expect(printedNumber("INV-26-00001")).toBe("INV-26-00001")
    expect(printedNumber("")).toBe("")
  })
  it("writes a date as two-digit day, short month, year", () => {
    expect(printedDate("2026-12-09")).toBe("09 Dec 2026")
    expect(printedDate("2026-09-01")).toBe("01 Sep 2026")
    expect(printedDate("2026-12-09T10:00:00Z")).toBe("09 Dec 2026")
    expect(printedDate("not a date")).toBe("not a date")
  })
})
