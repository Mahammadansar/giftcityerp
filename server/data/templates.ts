// The starting point every new company gets. A company can change its own copy.

/** The eleven roles. The ids are what the sample accounts and the tests use. */
export const ROLE_TEMPLATE: { id: string; name: string; kind: "staff" | "customer" }[] = [
  { id: "ceo", name: "CEO / Owner", kind: "staff" },
  { id: "admin", name: "Admin", kind: "staff" },
  { id: "sales_manager", name: "Sales Manager", kind: "staff" },
  { id: "sales_executive", name: "Sales Executive", kind: "staff" },
  { id: "accountant", name: "Accountant", kind: "staff" },
  { id: "production_manager", name: "Production Manager", kind: "staff" },
  { id: "designer", name: "Designer", kind: "staff" },
  { id: "production_staff", name: "Production Staff", kind: "staff" },
  { id: "delivery", name: "Delivery Staff", kind: "staff" },
  { id: "store_manager", name: "Store Manager", kind: "staff" },
  { id: "customer", name: "Customer", kind: "customer" },
]
