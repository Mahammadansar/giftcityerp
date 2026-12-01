/** What the repositories need from a database. Queries use ? placeholders; an adapter may rewrite them. */
export type Value = string | number | null
export type Row = Record<string, any>

export interface Driver {
  all(query: string, params?: Value[]): Promise<Row[]>
  /** Resolves to the number of rows changed. */
  run(query: string, params?: Value[]): Promise<number>
  /** Runs the work as one unit: all of it is saved, or none. Nested calls join the outer one. */
  transaction<T>(work: () => Promise<T>): Promise<T>
}
