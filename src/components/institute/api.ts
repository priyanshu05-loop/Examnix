import { platformApiUrl } from "@/lib/platformApi"
import type { TeacherPermissions } from "@/config/teacherPermissions"

export type ClassEntry = { id?: string; standard: string; subject: string; batch: string | null }

export type DirectoryStudent = {
  id: string
  name: string
  standard: string
  batch: string | null
  rollNumber: string | null
  email: string | null
  externalId: string | null
  academicYear: string | null
  subjects: string[]
  isActive: boolean
  phone: string | null
  dateOfBirth: string | null
  gender: "MALE" | "FEMALE" | "OTHER" | null
  address: string | null
  schoolName: string | null
  parentName: string | null
  parentPhone: string | null
  parentEmail: string | null
  admissionDate: string | null
  hasPhoto: boolean
  photoVersion: number | null
  accessCodeMasked: string | null
  accessCodeExpiresAt: string | null
  lastAccessedAt: string | null
  createdAt: string
}

export type TeacherRow = {
  id: string
  userId: string | null
  name: string
  email: string
  phone: string | null
  qualification: string | null
  subjects: string[]
  joiningDate: string | null
  payType: "MONTHLY" | "PER_LECTURE" | "PER_HOUR" | null
  payRate: number | null
  permissions: TeacherPermissions
  isActive: boolean
  status: "JOINED" | "INVITED" | "INACTIVE"
  inviteExpired: boolean
  classes: ClassEntry[]
  pendingClasses: ClassEntry[]
}

/** Calls an /api/platform route for one institute. Throws an Error with the server's friendly message. */
export async function instituteApi<T>(instituteId: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(platformApiUrl(`/api/platform/institutes/${encodeURIComponent(instituteId)}${path}`), {
    method: init?.method || "GET",
    credentials: "same-origin",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const result = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Something went wrong (${response.status}). Please try again.`)
  return result
}

/** Downloads an Excel report (exam, subject, batch, student or full history). */
export async function downloadReport(instituteId: string, params: Record<string, string>): Promise<void> {
  const query = new URLSearchParams(params)
  const response = await fetch(platformApiUrl(`/api/platform/institutes/${encodeURIComponent(instituteId)}/exports?${query}`), { credentials: "same-origin" })
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(result.error || `Could not download the report (${response.status}).`)
  }
  const filename = /filename="([^"]+)"/i.exec(response.headers.get("Content-Disposition") || "")?.[1] || "examnix-report.xlsx"
  saveBlob(await response.blob(), filename)
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Today in India as YYYY-MM-DD. */
export function indiaToday(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** 2026-12-26 → "Sat, 26 Dec" */
export function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

/** "16:30" → "4:30 pm" */
export function clock(time: string): string {
  const [hours, minutes] = time.split(":").map(Number)
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`
}

export function dateTime(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—"
}

export function photoUrl(instituteId: string, studentId: string, version: number | null): string {
  const url = platformApiUrl(`/api/platform/institutes/${encodeURIComponent(instituteId)}/students/${encodeURIComponent(studentId)}/photo`)
  return `${url}&v=${version ?? 0}`
}

export function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?"
}

export function rupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`
}

export function shortDate(value: string | null): string {
  if (!value) return "—"
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

/** YYYY-MM-DD for <input type="date"> from a stored ISO date. */
export function dateInput(value: string | null): string {
  return value ? value.slice(0, 10) : ""
}

/** wa.me link; assumes Indian numbers when no country code is given. */
export function whatsappLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, "")
  const full = digits.length === 10 ? `91${digits}` : digits
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`
}

/** Shrinks a chosen photo to a small square JPEG so it stays light to store and load. */
export function resizePhoto(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Please choose a photo (JPG or PNG)."))
      return
    }
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      const side = Math.min(image.width, image.height)
      const canvas = document.createElement("canvas")
      canvas.width = size
      canvas.height = size
      const context = canvas.getContext("2d")
      if (!context) {
        reject(new Error("Could not read this photo."))
        return
      }
      context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL("image/jpeg", 0.82))
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("Could not read this photo. Try a JPG or PNG."))
    }
    image.src = url
  })
}
