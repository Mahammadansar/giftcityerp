// How the dashboard writes months and days.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "2026-12" as "Dec". */
export const shortMonth = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? month
/** "2026-12-18" as "18 Dec". */
export const shortDay = (date: string) => `${Number(date.slice(8, 10))} ${shortMonth(date)}`
