import { platformApiUrl } from "@/lib/platformApi"

export type Lecture = {
  slotId: string; date: string; weekly: boolean; startTime: string; endTime: string
  standard: string; batch: string; subject: string; room: string | null
  status: "ON" | "CANCELLED"; note: string | null
  teacherProfileId: string | null; teacherName: string | null; originalTeacherName: string | null; substitute: boolean
  /** Teacher portal only. */
  mine?: boolean
  canTakeAttendance?: boolean
}
export type TimetableSlot = {
  id: string; weekday: number | null; date: string | null; startsOn: string | null; endsOn: string | null
  startTime: string; endTime: string; standard: string; batch: string; subject: string; teacherProfileId: string | null; room: string | null
}
export type Timetable = {
  today: string; canManage?: boolean; lectures: Lecture[]; slots?: TimetableSlot[]
  teachers?: { id: string; name: string; isActive: boolean }[]
}

/** The API base of the person looking: staff of an institute, or a signed-in student. */
export function portalPath(instituteId: string | null, page: "timetable" | "notices"): string {
  return instituteId ? `/institutes/${encodeURIComponent(instituteId)}/${page}` : `/student/${page}`
}

export async function portalGet<T>(path: string): Promise<T> {
  const response = await fetch(platformApiUrl(`/api/platform${path}`), { credentials: "same-origin" })
  const result = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Something went wrong (${response.status}). Please try again.`)
  return result
}
