// The charge lines as they are typed on the order and quotation forms.
import type { Charge } from "./types.ts"

/** A charge as it is typed, so a half-written number does not jump around. */
export interface ChargeDraft {
  key: string
  description: string
  qty: string
  rate: string
}

const FIRST = "Printing charges"
let count = 0

/** The first charge on a form is suggested as printing. After that, it starts empty. */
export const newCharge = (existing: ChargeDraft[]): ChargeDraft => ({ key: `charge-${++count}`, description: existing.length ? "" : FIRST, qty: "1", rate: "" })

export const draftOf = (charge: Charge): ChargeDraft => ({ key: `charge-${++count}`, description: charge.description, qty: String(charge.qty), rate: String(charge.rate) })

export const chargesOf = (drafts: ChargeDraft[]): Charge[] => drafts.map((row) => ({ description: row.description, qty: Number(row.qty), rate: Number(row.rate) }))
