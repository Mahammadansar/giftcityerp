// Small pieces shared by the check in page and the office's Attendance screen.
import { Pill } from "../../components/ui.tsx"
import type { AttendanceRow } from "../../shared/api.ts"

const STATUS: Record<AttendanceRow["status"], [tone: string, label: string]> = {
  in: ["info", "In"],
  done: ["good", "Present"],
  missed: ["warn", "Missed check out"],
  absent: ["bad", "Absent"],
  off: ["neutral", "Day off"],
  waiting: ["neutral", "Not in yet"],
  none: ["neutral", "Not counted"],
}

export function StatusPill({ row }: { row: Pick<AttendanceRow, "status" | "holiday"> }) {
  const [tone, label] = STATUS[row.status]
  return <Pill tone={tone}>{row.status === "off" && row.holiday ? row.holiday : label}</Pill>
}
