// The one way to reach a tenant's records. A handle is bound to one tenant when the session is read,
// and every statement it builds carries that tenant, so a route cannot leave the filter out.
import type { Row, Value } from "./driver.ts"
import { driver } from "./sqlite.ts"

export const TENANT_TABLES = [
  "notifications", "notification_rules", "whatsapp_auth", "whatsapp_links",
  "audit_log", "counters", "activities", "tasks", "stock_reservations", "stock_moves", "material_requests", "expenses", "deliveries", "payments", "order_items", "order_charges", "orders",
  "quotation_items", "quotation_charges", "quotations", "purchase_lines", "purchases", "product_materials", "products", "stock_items", "suppliers",
  "attendance_events", "attendance_records", "passkeys", "attendance_people", "attendance_offices", "attendance_rules",
  "users", "customers", "role_permissions", "permissions", "roles", "tenant_settings", "sessions",
] as const

export type TenantTable = (typeof TENANT_TABLES)[number]
export type Fields = Record<string, Value>

/** Table and column names come from code. This stops anything else reaching the query text. */
function name(value: string) {
  if (!/^[a-z_]+$/.test(value)) throw new Error(`Not a column name: ${value}`)
  return value
}

function table(value: TenantTable) {
  if (!TENANT_TABLES.includes(value)) throw new Error(`Not a tenant table: ${value}`)
  return value
}

const versions = new Map<string, number>()

/**
 * A number that rises whenever anything is written for this tenant. Something worked out from the
 * records can be kept for a short while, and is thrown away as soon as this number has moved.
 */
export const dataVersion = (tenantId: string) => versions.get(tenantId) ?? 0

export function tenantData(tenantId: string) {
  if (!tenantId) throw new Error("A tenant handle needs a tenant.")
  const touch = () => void versions.set(tenantId, dataVersion(tenantId) + 1)
  /** Runs a write, and counts it whether it worked or not. */
  const written = async <T>(write: () => Promise<T>) => {
    try {
      return await write()
    } finally {
      touch()
    }
  }

  function filter(where: Fields) {
    const columns = Object.keys(where).filter((column) => column !== "tenant_id")
    return {
      text: ["tenant_id = ?", ...columns.map((column) => `${name(column)} = ?`)].join(" AND "),
      params: [tenantId, ...columns.map((column) => where[column]!)],
    }
  }

  /** The handle's tenant always wins over any tenant_id in the row. */
  function insertion(into: TenantTable, row: Fields) {
    const owned: Fields = { ...row, tenant_id: tenantId }
    const columns = Object.keys(owned).map(name)
    return {
      text: `INSERT INTO ${table(into)} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
      params: columns.map((column) => owned[column]!),
      columns,
    }
  }

  return {
    tenantId,

    /** order entries look like "date desc". */
    find(from: TenantTable, where: Fields = {}, order: string[] = []): Promise<Row[]> {
      const match = filter(where)
      const sorted = order.map((entry) => {
        const [column = "", direction = "asc"] = entry.split(" ")
        return `${name(column)} ${direction === "desc" ? "DESC" : "ASC"}`
      })
      return driver.all(`SELECT * FROM ${table(from)} WHERE ${match.text}${sorted.length ? ` ORDER BY ${sorted.join(", ")}` : ""}`, match.params)
    },

    async one(from: TenantTable, where: Fields = {}): Promise<Row | undefined> {
      const match = filter(where)
      return (await driver.all(`SELECT * FROM ${table(from)} WHERE ${match.text}`, match.params))[0]
    },

    insert(into: TenantTable, row: Fields) {
      const statement = insertion(into, row)
      return written(() => driver.run(statement.text, statement.params))
    },

    /** Inserts a row, or replaces the other columns of this tenant's row with the same key. */
    upsert(into: TenantTable, row: Fields, keys: string[] = ["id"]) {
      const statement = insertion(into, row)
      const conflict = ["tenant_id", ...keys.map(name)]
      const updates = statement.columns.filter((column) => !conflict.includes(column)).map((column) => `${column} = excluded.${column}`)
      return written(() => driver.run(`${statement.text} ON CONFLICT (${conflict.join(",")}) DO UPDATE SET ${updates.join(",")}`, statement.params))
    },

    update(target: TenantTable, where: Fields, changes: Fields) {
      const columns = Object.keys(changes).filter((column) => column !== "tenant_id")
      const match = filter(where)
      return written(() => driver.run(`UPDATE ${table(target)} SET ${columns.map((column) => `${name(column)} = ?`).join(", ")} WHERE ${match.text}`, [...columns.map((column) => changes[column]!), ...match.params]))
    },

    remove(from: TenantTable, where: Fields = {}) {
      const match = filter(where)
      return written(() => driver.run(`DELETE FROM ${table(from)} WHERE ${match.text}`, match.params))
    },

    // Counted again when it ends, so nothing worked out from a half-written state is kept.
    transaction: <T>(work: () => Promise<T>) => written(() => driver.transaction(work)),
  }
}

export type TenantData = ReturnType<typeof tenantData>

let last = 0
/** A rising number that orders records written in the same instant. */
export function nextSeq() {
  last = Math.max(Date.now() * 1000, last + 1)
  return last
}
