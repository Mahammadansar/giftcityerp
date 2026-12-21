// Plain calculations for attendance: distance from an office, and times in the company's zone.

export interface Point {
  latitude: number
  longitude: number
}

/** Whole metres between two places (haversine). */
export function distanceMetres(a: Point, b: Point) {
  const rad = (degrees: number) => (degrees * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))))
}

/** The date and the clock time this instant has in the zone, as YYYY-MM-DD and HH:MM. */
export function localTime(instant: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  )
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** The instant at which the zone's clock shows this date and time. */
export function instantAt(date: string, time: string, timeZone: string) {
  const wanted = Date.parse(`${date}T${time}:00Z`)
  let instant = wanted
  // Twice, because the first correction can cross a change of clocks.
  for (let pass = 0; pass < 2; pass++) {
    const shown = localTime(new Date(instant), timeZone)
    instant += wanted - Date.parse(`${shown.date}T${shown.time}:00Z`)
  }
  return new Date(instant)
}

export const nextDate = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** 0 is Sunday. */
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

/** Minutes after the start time, or 0 while within the grace period. */
export function lateMinutes(time: string, start: string, grace: number) {
  const after = minutesOf(time) - minutesOf(start)
  return after > grace ? after : 0
}
