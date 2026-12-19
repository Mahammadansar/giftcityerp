// Small charts drawn by hand as SVG, so they match the rest of the app and add nothing to download.
// Every chart prints its values next to what they measure, so nothing depends on colour, and carries
// the same numbers as a table that only screen readers see.
import type { ReactNode } from "react"

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

export interface Bar {
  label: string
  value: number
  /** How the value is written. Defaults to the number. */
  text?: string
  /** A second line under the label. */
  note?: string
}

/** A titled chart with its own empty state and a table of the same numbers for screen readers. */
export function Figure({ title, caption, empty, emptyText, table, children }: { title: string; caption?: ReactNode; empty: boolean; emptyText: string; table: { heads: string[]; rows: (string | number)[][] }; children: ReactNode }) {
  return (
    <figure className="chart card">
      <figcaption>
        <h3>{title}</h3>
        {caption ? <p className="muted">{caption}</p> : null}
      </figcaption>
      {empty ? (
        <p className="empty">{emptyText}</p>
      ) : (
        <>
          <div aria-hidden="true">{children}</div>
          <table className="sr-only">
            <caption>{title}</caption>
            <thead><tr>{table.heads.map((head) => <th key={head} scope="col">{head}</th>)}</tr></thead>
            <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, at) => (at === 0 ? <th key={at} scope="row">{cell}</th> : <td key={at}>{cell}</td>))}</tr>)}</tbody>
          </table>
        </>
      )}
    </figure>
  )
}

/** Horizontal bars, each with its label above and its value written at the end. */
export function Bars({ bars }: { bars: Bar[] }) {
  const largest = Math.max(1, ...bars.map((bar) => bar.value))
  return (
    <ul className="hbars">
      {bars.map((bar) => (
        <li key={bar.label}>
          <div className="hbar-head">
            <span>{bar.label}{bar.note ? <small className="muted"> · {bar.note}</small> : null}</span>
            <strong>{bar.text ?? bar.value}</strong>
          </div>
          <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="hbar-track" focusable="false">
            <rect width="100" height="6" rx="3" className="hbar-back" />
            {bar.value > 0 ? <rect width={Math.max(2, (bar.value / largest) * 100)} height="6" rx="3" className="hbar-fill" /> : null}
          </svg>
        </li>
      ))}
    </ul>
  )
}

/** Vertical columns, one per label, with each value written above its column. */
export function Columns({ points, label }: { points: { label: string; value: number }[]; label?: (value: number) => string }) {
  const width = 360
  const top = 16
  const floor = 148
  const largest = Math.max(1, ...points.map((point) => point.value))
  const band = width / points.length
  const text = label ?? ((value: number) => compact.format(value))
  return (
    <svg viewBox={`0 0 ${width} 168`} className="chart-svg" focusable="false">
      <line x1="0" x2={width} y1={floor} y2={floor} className="axis" />
      {points.map((point, index) => {
        const height = point.value > 0 ? Math.max(2, (point.value / largest) * (floor - top)) : 0
        const x = index * band + band / 2
        return (
          <g key={point.label + index}>
            {height ? <rect x={x - band * 0.3} y={floor - height} width={band * 0.6} height={height} rx="2" className={index === points.length - 1 ? "col-last" : "col"} /> : null}
            {point.value > 0 ? <text x={x} y={floor - height - 4} textAnchor="middle" className="chart-value">{text(point.value)}</text> : null}
            <text x={x} y="162" textAnchor="middle" className="chart-label">{point.label}</text>
          </g>
        )
      })}
    </svg>
  )
}

/** A line with the area under it. The highest day and the last day are written on it. */
export function Line({ points, label, startLabel, endLabel }: { points: { label: string; value: number }[]; label?: (value: number) => string; startLabel: string; endLabel: string }) {
  const width = 360
  const left = 12
  const right = 12
  const top = 20
  const floor = 128
  const largest = Math.max(1, ...points.map((point) => point.value))
  const step = (width - left - right) / Math.max(1, points.length - 1)
  const at = points.map((point, index) => [left + index * step, floor - (point.value / largest) * (floor - top)] as const)
  const text = label ?? ((value: number) => compact.format(value))
  const peak = points.reduce((best, point, index) => (point.value > points[best]!.value ? index : best), 0)
  const last = points.length - 1
  const line = at.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")
  return (
    <svg viewBox={`0 0 ${width} 150`} className="chart-svg" focusable="false">
      <line x1={left} x2={width - right} y1={floor} y2={floor} className="axis" />
      <polygon points={`${left},${floor} ${line} ${width - right},${floor}`} className="area" />
      <polyline points={line} className="trace" />
      {[peak, last].filter((value, index, all) => all.indexOf(value) === index).map((index) => (
        <g key={index}>
          <circle cx={at[index]![0]} cy={at[index]![1]} r="3" className="dot" />
          <text x={Math.min(width - 22, Math.max(22, at[index]![0]))} y={at[index]![1] - 7} textAnchor="middle" className="chart-value">{text(points[index]!.value)}</text>
        </g>
      ))}
      <text x={left} y="146" className="chart-label">{startLabel}</text>
      <text x={width - right} y="146" textAnchor="end" className="chart-label">{endLabel}</text>
    </svg>
  )
}
