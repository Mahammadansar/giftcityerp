// How every route changes a company's books.
import type { Response } from "express"
import type { Mutation } from "../src/mutations.ts"
import type { Db } from "../src/types.ts"
import { currentData, currentUser } from "./auth.ts"
import { loadBooks, saveChanges } from "./data/books.ts"
import { fail } from "./validate.ts"

/** Runs one rule from mutations.ts. A refusal becomes an error carrying the rule's own message. */
export function apply(mutation: Mutation) {
  if ("error" in mutation) fail(mutation.error)
  return mutation.db
}

/**
 * Loads, changes, and saves in one transaction, so a failed step saves nothing and two requests
 * cannot take the same number. answer reads the books as saved.
 */
export function changeBooks<T>(res: Response, work: (db: Db) => Db, answer: (saved: Db) => T | Promise<T>) {
  const data = currentData(res)
  return data.transaction(async () => {
    const before = await loadBooks(data)
    await saveChanges(data, before, work(before), currentUser(res).id)
    return answer(await loadBooks(data))
  })
}
