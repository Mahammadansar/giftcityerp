// How every route changes a company's books.
import type { Response } from "express"
import type { Mutation } from "../src/mutations.ts"
import type { Db } from "../src/types.ts"
import { currentData, currentUser } from "./auth.ts"
import { loadBooks, saveChanges } from "./data/books.ts"
import { fail } from "./validate.ts"
import { queueStageNotices } from "./whatsapp/queue.ts"
import { whatsappSender } from "./whatsapp/sender.ts"

/** Runs one rule from mutations.ts. A refusal becomes an error carrying the rule's own message. */
export function apply(mutation: Mutation) {
  if ("error" in mutation) fail(mutation.error)
  return mutation.db
}

/**
 * Loads, changes, and saves in one transaction, so a failed step saves nothing and two requests
 * cannot take the same number. answer reads the books as saved.
 *
 * Every change to the books passes through here, so this is where a stage change queues its WhatsApp
 * notices, in the same transaction. Queuing never throws and never waits on WhatsApp. Once saved, the
 * sender is woken to send them in the background.
 */
export async function changeBooks<T>(res: Response, work: (db: Db) => Db, answer: (saved: Db) => T | Promise<T>) {
  const data = currentData(res)
  const result = await data.transaction(async () => {
    const before = await loadBooks(data)
    const after = work(before)
    await saveChanges(data, before, after, currentUser(res).id)
    await queueStageNotices(data, before, after)
    return answer(await loadBooks(data))
  })
  whatsappSender()?.wake(data.tenantId)
  return result
}
