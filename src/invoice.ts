// Wording and numbers on the printed invoice: "INV-26-00001", "09 Dec 2026", and the total in words.

const ONES = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
]
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]
const SCALES = [
  [1_000_000_000, "Billion"],
  [1_000_000, "Million"],
  [1_000, "Thousand"],
] as const

function underThousand(n: number): string {
  const words: string[] = []
  if (n >= 100) words.push(ONES[Math.floor(n / 100)]!, "Hundred")
  const rest = n % 100
  if (rest >= 20) words.push(TENS[Math.floor(rest / 10)]!, ...(rest % 10 ? [ONES[rest % 10]!] : []))
  else if (rest > 0) words.push(ONES[rest]!)
  return words.join(" ")
}

/** A whole number in words, as on the client's invoice: "Eight Hundred Forty", with no "and" and no hyphens. */
export function numberToWords(n: number): string {
  if (!Number.isInteger(n) || n < 0) throw new RangeError("Only whole numbers from zero up can be written in words.")
  if (n === 0) return ONES[0]!
  const words: string[] = []
  let left = n
  for (const [size, name] of SCALES) {
    if (left >= size) {
      words.push(underThousand(Math.floor(left / size)), name)
      left %= size
    }
  }
  if (left > 0) words.push(underThousand(left))
  return words.join(" ")
}

/** [one, many] for the hundredth part of a currency. Others are written as a fraction, such as 50/100. */
const MINOR: Record<string, [string, string]> = {
  QAR: ["Dirham", "Dirhams"],
  AED: ["Fils", "Fils"],
  SAR: ["Halala", "Halalas"],
  USD: ["Cent", "Cents"],
  EUR: ["Cent", "Cents"],
  GBP: ["Penny", "Pence"],
  INR: ["Paisa", "Paise"],
  EGP: ["Piastre", "Piastres"],
}

/** "Qatari Riyals Eight Hundred Forty Only", or with the hundredths: "… Forty and Fifty Dirhams Only". */
export function amountInWords(amount: number, currency: string): string {
  const hundredths = Math.round(amount * 100)
  const whole = Math.floor(hundredths / 100)
  const part = hundredths % 100
  const name = new Intl.DisplayNames(["en"], { type: "currency" }).of(currency) ?? currency
  const major = whole === 1 || /s$/i.test(name) ? name : `${name}s`
  const minor = MINOR[currency]
  const tail = part ? ` and ${minor ? `${numberToWords(part)} ${minor[part === 1 ? 0 : 1]}` : `${String(part).padStart(2, "0")}/100`}` : ""
  return `${major} ${numberToWords(whole)}${tail} Only`
}

/** The year in a document number is printed as two digits: INV-2026-00125 becomes INV-26-00125. */
export const printedNumber = (id: string) => id.replace(/-(\d{4})-/, (_, year: string) => `-${year.slice(2)}-`)

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "2026-12-09" as "09 Dec 2026". */
export function printedDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split("-")
  const name = MONTHS[Number(month) - 1]
  return name && day && year ? `${day} ${name} ${year}` : iso
}
