// Checks a company's logo and colours before they are stored and shown to its people.
import type { Branding } from "../src/shared/settings.ts"
import { fail, object, text } from "./validate.ts"

const MAX_LOGO_BYTES = 200 * 1024

/** The first bytes of each accepted format. SVG is left out because it can carry scripts. */
const FORMATS: Record<string, (bytes: Buffer) => boolean> = {
  png: (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpeg: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  webp: (bytes) => bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP",
}

function logo(value: unknown) {
  // The request limit caps the text; the real size rule is on the decoded image below.
  const data = text(value, "Logo", 1_000_000)
  if (!data) return ""
  const [, format, encoded] = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data) ?? []
  const bytes = encoded ? Buffer.from(encoded, "base64") : null
  if (!format || !bytes || !FORMATS[format]!(bytes)) fail("The logo must be a PNG, JPEG, or WebP image.")
  if (bytes.length > MAX_LOGO_BYTES) fail("The logo must be 200 KB or smaller.")
  return data
}

/** Relative luminance and contrast as defined by WCAG. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

const INK = "#1c241e"
const WHITE = "#ffffff"

/** Each colour must stay readable where the screens use it. */
const COLOURS: { key: Exclude<keyof Branding, "logo" | "invoiceColor" | "invoiceAccent">; against: string; ratio: number; advice: string }[] = [
  { key: "primary", against: WHITE, ratio: 4.5, advice: "darker, so white text can be read on it" },
  { key: "primaryDark", against: WHITE, ratio: 4.5, advice: "darker, so white text can be read on it" },
  { key: "accent", against: WHITE, ratio: 3, advice: "darker, so it shows on white" },
  { key: "accentLight", against: INK, ratio: 4.5, advice: "lighter, so it shows on dark colours" },
  { key: "background", against: INK, ratio: 4.5, advice: "lighter, so dark text can be read on it" },
]

/** The invoice's two colours are for paper, so they only have to be a colour, or "" to follow the screens' colours. */
const INVOICE_COLOURS = ["invoiceColor", "invoiceAccent"] as const

export function readBranding(value: unknown, current: Branding): Branding {
  const sent = object(value, "The branding", ["logo", ...COLOURS.map((colour) => colour.key), ...INVOICE_COLOURS])
  const next = { ...current }
  if (sent.logo !== undefined) next.logo = logo(sent.logo)
  for (const { key, against, ratio, advice } of COLOURS) {
    if (sent[key] === undefined) continue
    const colour = text(sent[key], key, 7).toLowerCase()
    if (!/^#[0-9a-f]{6}$/.test(colour)) fail(`${key} must be a colour written like #17352b.`)
    if (contrast(colour, against) < ratio) fail(`${key} needs to be ${advice}.`)
    next[key] = colour
  }
  for (const key of INVOICE_COLOURS) {
    if (sent[key] === undefined) continue
    const colour = text(sent[key], key, 7).toLowerCase()
    if (colour && !/^#[0-9a-f]{6}$/.test(colour)) fail(`${key} must be a colour written like #5a1420, or empty.`)
    next[key] = colour
  }
  return next
}
