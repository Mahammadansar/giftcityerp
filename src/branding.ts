// Puts a company's name, colours, and logo on the page, and takes them off again at sign-out.
import { useEffect } from "react"
import type { Branding, CompanyView } from "./shared/settings.ts"

const PRODUCT = "Order Desk"

/** The stylesheet's variables that each brand colour replaces. */
const VARIABLES: [string, keyof Branding][] = [
  ["--forest", "primary"],
  ["--forest-deep", "primaryDark"],
  ["--gold", "accent"],
  ["--gold-bright", "accentLight"],
  ["--cream", "background"],
]

export function useBranding(company: CompanyView | null) {
  const name = company?.name
  const branding = company?.branding
  useEffect(() => {
    if (!name || !branding) return
    const root = document.documentElement.style
    for (const [variable, key] of VARIABLES) root.setProperty(variable, branding[key])

    document.title = name
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    const before = { theme: theme?.content ?? "", icon: icon?.getAttribute("href") ?? "", type: icon?.getAttribute("type") ?? "" }
    if (theme) theme.content = branding.primary
    if (icon && branding.logo) {
      icon.href = branding.logo
      icon.removeAttribute("type")
    }

    return () => {
      for (const [variable] of VARIABLES) root.removeProperty(variable)
      document.title = PRODUCT
      if (theme) theme.content = before.theme
      if (icon) {
        icon.setAttribute("href", before.icon)
        if (before.type) icon.setAttribute("type", before.type)
      }
    }
  }, [name, branding])
}
