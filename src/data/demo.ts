import type { DemoUser } from "../types.ts"

/** Password every seeded account gets. Only the server hashes it. */
export const DEMO_PASSWORD = "giftcity"

export const DEMO_USERS: DemoUser[] = [
  { id: "u-ceo", name: "Layla Al-Thani", email: "layla@giftcity.qa", role: "ceo", title: "CEO / Owner" },
  { id: "u-admin", name: "Yousef Al-Emadi", email: "yousef@giftcity.qa", role: "admin", title: "Administrator" },
  { id: "u-sales", name: "Nora Al-Kuwari", email: "nora@giftcity.qa", role: "sales_manager", title: "Sales Manager" },
  { id: "u-exec", name: "Hamad Al-Sulaiti", email: "hamad@giftcity.qa", role: "sales_executive", title: "Sales Executive" },
  { id: "u-acc", name: "Mariam Hassan", email: "mariam@giftcity.qa", role: "accountant", title: "Accountant" },
  { id: "u-pm", name: "Khalid Al-Mannai", email: "khalid@giftcity.qa", role: "production_manager", title: "Production Manager" },
  { id: "u-des", name: "Aisha Khan", email: "aisha@giftcity.qa", role: "designer", title: "Designer" },
  { id: "u-floor", name: "Ravi Menon", email: "ravi@giftcity.qa", role: "production_staff", title: "Production Staff" },
  { id: "u-del", name: "Saoud Al-Kaabi", email: "saoud@giftcity.qa", role: "delivery", title: "Delivery Staff" },
  { id: "u-store", name: "Noor Al-Sayed", email: "noor@giftcity.qa", role: "store_manager", title: "Store Manager" },
  { id: "u-faisal", name: "Faisal Rahman", email: "faisal@abctrading.qa", role: "customer", title: "ABC Trading Company", customerId: "c-abc" },
  { id: "u-sara", name: "Sara Al-Thani", email: "sara@katara.net", role: "customer", title: "Katara Hospitality", customerId: "c-kat" },
]

/** The second sample company, kept apart so tests can tell the two apart. */
export const PEARL_USERS: DemoUser[] = [
  { id: "u-pearl-owner", name: "Dana Rahimi", email: "dana@pearlprints.example", role: "ceo", title: "Owner" },
  { id: "u-pearl-sales", name: "Omar Haddad", email: "omar@pearlprints.example", role: "sales_executive", title: "Sales Executive" },
  { id: "u-pearl-acc", name: "Lina Aziz", email: "lina@pearlprints.example", role: "accountant", title: "Accountant" },
  { id: "u-pearl-buyer", name: "Nadia Karim", email: "nadia@harborfoods.example", role: "customer", title: "Harbor Foods", customerId: "c-abc" },
]
