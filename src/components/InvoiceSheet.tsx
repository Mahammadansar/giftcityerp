// The printed invoice, laid out as in the client's invoice format (Gift_City_Invoice_Format.pdf): A4, two
// colours, a ruled table, the total in words, and a signature line. It is shown only when printing.
// Staff and customers get this same sheet, from the same server answer.
import type { CSSProperties } from "react"
import type { InvoiceView } from "../shared/api.ts"
import { amountInWords, printedDate } from "../invoice.ts"
import { useCompany } from "../store.tsx"

/** The table is ruled to this many rows, filled or blank. A longer invoice simply has more rows. */
const ROWS = 8

const figure = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function InvoiceSheet({ invoice }: { invoice: InvoiceView }) {
  const { company } = useCompany()
  const { branding } = company
  const { money } = invoice
  // A charge is a line on the invoice, but it is not goods, so Total Qty counts the products only.
  const quantity = invoice.lines.reduce((sum, line) => sum + line.qty, 0)
  const lines = [
    ...invoice.lines.map((line) => ({ name: line.name, qty: line.qty, rate: line.unitPrice, amount: Math.round(line.qty * line.unitPrice * 100) / 100 })),
    ...invoice.charges.map((charge) => ({ name: charge.description, qty: charge.qty, rate: charge.rate, amount: charge.amount })),
  ]
  const extra = [
    ...(money.discount > 0 ? [{ label: "Discount", value: `-${figure(money.discount)}` }] : []),
    ...(money.vat > 0 ? [{ label: `VAT ${invoice.vatRate}%`, value: figure(money.vat) }] : []),
  ]
  const totals = [{ label: "Total Qty", value: String(quantity) }, { label: "Sub Total", value: figure(money.gross) }, ...extra]
  // The company's own colours for paper, or else the ones its screens use.
  const colours = { "--maroon": branding.invoiceColor || branding.primary, "--gold": branding.invoiceAccent || branding.accent } as CSSProperties
  return (
    <article className="invoice-sheet" style={colours}>
      <i className="inv-bar inv-bar-top" />
      <i className="inv-bar inv-bar-gold" />
      <i className="inv-bar inv-bar-bottom" />
      <footer className="inv-foot">
        <span>{company.phone}</span>
        <span>{company.email}</span>
        <span>{company.registrationNo}</span>
      </footer>

      <header className="inv-head">
        {branding.logo ? <img className="inv-logo" src={branding.logo} alt="" /> : null}
        <h2 className="inv-title">INVOICE</h2>
        <p className="inv-arabic" lang="ar" dir="rtl">فاتورة</p>
        <p className="inv-company">{company.legalName}</p>
        <p className="inv-address">{company.address}</p>
        <p className="inv-meta inv-meta-no"><span>No. </span><strong>{invoice.number}</strong></p>
        <p className="inv-meta inv-meta-date"><span>Date </span><strong>{printedDate(invoice.date)}</strong></p>
        {invoice.reference ? <p className="inv-meta inv-meta-ref"><span>Ref </span><strong>{invoice.reference}</strong></p> : null}
        <i className="inv-rule" />
        <div className="inv-party">
          <p className="inv-billed-label">Billed to</p>
          <p className={`inv-billed${invoice.address ? " inv-billed-one" : ""}`}>{invoice.party}</p>
          {invoice.address ? <p className="inv-party-address">{invoice.address}</p> : null}
        </div>
      </header>

      <div className="inv-body">
        <table className="inv-table">
          <colgroup>
            <col style={{ width: 40 }} /><col /><col style={{ width: 80 }} /><col style={{ width: 90 }} /><col style={{ width: 110 }} />
          </colgroup>
          {/* The head and the foot of the table repeat on every page, which keeps the lines clear of the bars and the footer. */}
          <thead>
            <tr className="inv-gap"><th colSpan={5} /></tr>
            <tr className="inv-cols">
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
                <td className="inv-right">{figure(line.rate)}</td>
                <td className="inv-right inv-amount">{figure(line.amount)}</td>
              </tr>
            ))}
            {Array.from({ length: Math.max(0, ROWS - lines.length) }, (_, index) => (
              <tr key={`blank-${index}`} className="inv-blank"><td /><td /><td /><td /><td /></tr>
            ))}
            <tr className="inv-end">
              <td colSpan={5}>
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
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="inv-room"><td colSpan={5} /></tr>
          </tfoot>
        </table>
      </div>
    </article>
  )
}
