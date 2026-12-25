import { platformApiUrl } from "@/lib/platformApi"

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
