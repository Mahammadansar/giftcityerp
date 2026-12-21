// How a day's status is shown, in the office screen and in the attendance app.
import type { AttendanceRow } from "./api.ts"

const STATUS: Record<AttendanceRow["status"], [tone: string, label: string]> = {
  in: ["info", "In"],
  done: ["good", "Present"],
  missed: ["warn", "Missed check out"],
  absent: ["bad", "Absent"],
  off: ["neutral", "Day off"],
  waiting: ["neutral", "Not in yet"],
  none: ["neutral", "Not counted"],
}

export function statusOf(row: Pick<AttendanceRow, "status" | "holiday">) {
  const [tone, label] = STATUS[row.status]
  return { tone, label: row.status === "off" && row.holiday ? row.holiday : label }
}
