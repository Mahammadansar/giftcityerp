// The charge lines on the order and quotation forms: a description, a quantity and a rate, with the amount shown.
// The server works out and checks every amount; the figure here is only a preview.
import { chargeAmount } from "../domain.ts"
import { newCharge, type ChargeDraft } from "../charges.ts"
import { useCompany } from "../store.tsx"
import { Field } from "./ui.tsx"

export function ChargeLines({ value, onChange }: { value: ChargeDraft[]; onChange: (next: ChargeDraft[]) => void }) {
  const { cash } = useCompany()
  const change = (key: string, part: Partial<ChargeDraft>) => onChange(value.map((row) => (row.key === key ? { ...row, ...part } : row)))
  return (
    <fieldset className="stack">
      <legend>Charges, such as printing</legend>
      {value.map((row) => (
        <div key={row.key} className="fields three">
          <Field label="Charge"><input value={row.description} maxLength={200} onChange={(event) => change(row.key, { description: event.target.value })} /></Field>
          <Field label="Qty"><input type="number" min={1} step={1} value={row.qty} onChange={(event) => change(row.key, { qty: event.target.value })} /></Field>
          <Field label="Rate"><input type="number" min={0} step="0.01" value={row.rate} onChange={(event) => change(row.key, { rate: event.target.value })} /></Field>
          <p className="muted line-note">Amount {cash(chargeAmount({ qty: Number(row.qty) || 0, rate: Number(row.rate) || 0 }))}</p>
          <button type="button" className="btn small danger" onClick={() => onChange(value.filter((other) => other.key !== row.key))}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => onChange([...value, newCharge(value)])}>Add charge</button>
    </fieldset>
  )
}
