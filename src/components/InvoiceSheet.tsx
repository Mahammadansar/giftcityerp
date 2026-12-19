// The printed invoice, laid out as in the client's invoice format (Gift_City_Invoice_Format.pdf): A4,
// maroon and gold, a ruled table, the total in words, and a signature line. It is shown only when printing.
import type { OrderMoney } from "../shared/api.ts"
import { amountInWords, printedDate, printedNumber } from "../invoice.ts"
import { useCompany } from "../store.tsx"

interface Line {
  name: string
  qty: number
  unitPrice: number
}

/** The table is ruled to this many rows, filled or blank. A longer invoice simply has more rows. */
const ROWS = 8

const figure = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function InvoiceSheet({
  number,
  date,
  reference,
  party,
  lines,
  money,
  vatRate,
}: {
  number: string
  date: string
  /** The quotation this came from, or "". */
  reference: string
  party: string
  lines: Line[]
  money: OrderMoney
  vatRate: number
}) {
  const { company } = useCompany()
  const quantity = lines.reduce((sum, line) => sum + line.qty, 0)
  const extra = [
    ...(money.discount > 0 ? [{ label: "Discount", value: `-${figure(money.discount)}` }] : []),
    ...(money.vat > 0 ? [{ label: `VAT ${vatRate}%`, value: figure(money.vat) }] : []),
  ]
  const totals = [{ label: "Total Qty", value: String(quantity) }, { label: "Sub Total", value: figure(money.gross) }, ...extra]
  return (
    <article className="invoice-sheet">
      <i className="inv-bar inv-bar-top" />
      <i className="inv-bar inv-bar-gold" />
      <i className="inv-bar inv-bar-bottom" />

      <header className="inv-head">
        {company.branding.logo ? <img className="inv-logo" src={company.branding.logo} alt="" /> : null}
        <h2 className="inv-title">INVOICE</h2>
        <p className="inv-arabic" lang="ar" dir="rtl">فاتورة</p>
        <p className="inv-company">{company.legalName}</p>
        <p className="inv-address">{company.address}</p>
        <p className="inv-meta inv-meta-no"><span>No. </span><strong>{printedNumber(number)}</strong></p>
        <p className="inv-meta inv-meta-date"><span>Date </span><strong>{printedDate(date)}</strong></p>
        {reference ? <p className="inv-meta inv-meta-ref"><span>Ref </span><strong>{printedNumber(reference)}</strong></p> : null}
        <i className="inv-rule" />
        <p className="inv-billed-label">Billed to</p>
        <p className="inv-billed">{party}</p>
      </header>

      <div className="inv-body">
        <table className="inv-table">
          <colgroup>
            <col style={{ width: 40 }} /><col /><col style={{ width: 80 }} /><col style={{ width: 90 }} /><col style={{ width: 110 }} />
          </colgroup>
          <thead>
            <tr>
              <th>No</th>
              <th className="inv-left">Description</th>
              <th>Qty</th>
              <th className="inv-right">Rate</th>
              <th className="inv-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                <td>{index + 1}</td>
                <td className="inv-desc">{line.name}</td>
                <td>{line.qty}</td>
                <td className="inv-right">{figure(line.unitPrice)}</td>
                <td className="inv-right inv-amount">{figure(Math.round(line.qty * line.unitPrice * 100) / 100)}</td>
              </tr>
            ))}
            {Array.from({ length: Math.max(0, ROWS - lines.length) }, (_, index) => (
              <tr key={`blank-${index}`} className="inv-blank"><td /><td /><td /><td /><td /></tr>
            ))}
          </tbody>
        </table>

        <div className="inv-summary">
          <div className="inv-words">
            <p className="inv-label">Amount in words</p>
            <p className="inv-words-text">{amountInWords(money.total, company.currency)}</p>
          </div>
          <div className="inv-totals">
            <div className="inv-rows">
              {totals.map((row) => (
                <p key={row.label} className="inv-row"><span>{row.label}</span><strong>{row.value}</strong></p>
              ))}
            </div>
            <p className="inv-total-box"><span>Total</span><strong>{company.currency} {figure(money.total)}</strong></p>
          </div>
        </div>

        <div className="inv-sign">
          <p className="inv-sign-for">For {company.legalName}</p>
          <p className="inv-sign-label">Authorised Signatory</p>
        </div>
      </div>

      <footer className="inv-foot">
        <span>{company.phone}</span>
        <span>{company.email}</span>
        <span>{company.registrationNo}</span>
      </footer>
    </article>
  )
}
