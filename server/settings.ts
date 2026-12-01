// A company's own settings. The whole document is read and changed by people allowed to manage it.
import express, { Router } from "express"
import type { CompanySettings } from "../src/shared/settings.ts"
import { STAGES } from "../src/domain.ts"
import { currentData } from "./auth.ts"
import { readBranding } from "./branding.ts"
import { hasMoneyRecords, loadSettings, saveSettings } from "./data/settings.ts"
import { fail, money, object, percent, required, text, wholeNumber } from "./validate.ts"

const TEXT = { legalName: 200, tagline: 200, address: 500, phone: 50, email: 200, registrationNo: 100, invoiceNote: 500 } as const
const PREFIXES = ["orderPrefix", "invoicePrefix", "quotePrefix", "purchasePrefix"] as const
const LISTS = { areas: 0, teams: 1, paymentMethods: 1, manufacturingTechniques: 0 } as const
const FIELDS = ["name", "currency", "vatRate", "timezone", "quoteTeam", "catalog", "stages", "branding", ...Object.keys(TEXT), ...PREFIXES, ...Object.keys(LISTS)]

function array(value: unknown, label: string, min: number, max: number) {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(`${label} must be a list of ${min} to ${max} entries.`)
  return value as unknown[]
}

function names(value: unknown, label: string, min: number) {
  const entries = array(value, label, min, 100).map((entry) => required(entry, label, 100, `${label} cannot hold a blank entry.`))
  if (new Set(entries.map((entry) => entry.toLowerCase())).size !== entries.length) fail(`${label} cannot repeat an entry.`)
  return entries
}

/** Money is stored in hundredths, so only currencies with two decimal places fit. */
export function currencyCode(value: unknown) {
  const code = required(value, "Currency", 3).toUpperCase()
  if (!Intl.supportedValuesOf("currency").includes(code)) fail("Use a three-letter currency code, such as QAR.")
  if (new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits !== 2) {
    fail("Only currencies with two decimal places are supported for now.")
  }
  return code
}

function timeZone(value: unknown) {
  const zone = text(value, "Time zone", 100).trim()
  if (!zone) return ""
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
  } catch {
    fail("Use a time zone name such as Asia/Qatar, or leave it blank.")
  }
  return zone
}

/** The new settings: what was sent, over what is stored. */
export function readSettings(body: unknown, current: CompanySettings): CompanySettings {
  const sent = object(body, "The settings", FIELDS)
  if (!Object.keys(sent).length) fail("Send at least one change.")
  const next: CompanySettings = structuredClone(current)

  if (sent.name !== undefined) next.name = required(sent.name, "Company name", 100)
  for (const [key, max] of Object.entries(TEXT) as [keyof typeof TEXT, number][]) {
    if (sent[key] !== undefined) next[key] = text(sent[key], key, max).trim()
  }
  for (const key of PREFIXES) {
    if (sent[key] === undefined) continue
    const prefix = required(sent[key], key, 6)
    if (!/^[A-Z]{1,6}$/.test(prefix)) fail(`${key} must be one to six capital letters.`)
    next[key] = prefix
  }
  if (sent.currency !== undefined) next.currency = currencyCode(sent.currency)
  if (sent.vatRate !== undefined) next.vatRate = percent(sent.vatRate, "VAT rate")
  if (sent.timezone !== undefined) next.timezone = timeZone(sent.timezone)
  for (const [key, min] of Object.entries(LISTS) as [keyof typeof LISTS, number][]) {
    if (sent[key] !== undefined) next[key] = names(sent[key], key, min)
  }
  if (sent.quoteTeam !== undefined) next.quoteTeam = required(sent.quoteTeam, "Quotation team", 100)
  if (sent.catalog !== undefined) {
    next.catalog = array(sent.catalog, "catalog", 0, 500).map((value, index) => {
      const label = `Catalog product ${index + 1}`
      const item = object(value, label, ["name", "category", "qty", "unitPrice", "unitCost", "technique"])
      return {
        name: required(item.name, `${label} name`, 200),
        category: text(item.category ?? "", `${label} category`, 100),
        technique: text(item.technique ?? "", `${label} technique`, 100),
        qty: wholeNumber(item.qty, `${label} quantity`),
        unitPrice: money(item.unitPrice, `${label} unit price`),
        unitCost: money(item.unitCost, `${label} unit cost`),
      }
    })
  }
  if (sent.stages !== undefined) {
    for (const [stage, value] of Object.entries(object(sent.stages, "stages", STAGES))) {
      const key = stage as (typeof STAGES)[number]
      const words = object(value, `Stage ${stage}`, ["label", "action", "waitingOn"])
      next.stages[key] = {
        label: words.label === undefined ? next.stages[key].label : required(words.label, "Stage name", 40),
        action: words.action === undefined ? next.stages[key].action : required(words.action, "Stage button", 40),
        waitingOn: words.waitingOn === undefined ? next.stages[key].waitingOn : text(words.waitingOn, "Waiting on", 60).trim(),
      }
    }
  }
  if (sent.branding !== undefined) next.branding = readBranding(sent.branding, next.branding)
  return next
}

export const settingsRoutes = Router()
settingsRoutes.use(express.json({ limit: "1mb" }))

settingsRoutes.get("/", async (_req, res) => {
  res.json({ settings: await loadSettings(currentData(res)) })
})

settingsRoutes.patch("/", async (req, res) => {
  const data = currentData(res)
  const settings = await data.transaction(async () => {
    const current = await loadSettings(data)
    const next = readSettings(req.body, current)
    if (next.currency !== current.currency && (await hasMoneyRecords(data))) {
      fail("The currency cannot change after orders or payments have been recorded.")
    }
    await saveSettings(data, next)
    return next
  })
  res.json({ settings })
})
