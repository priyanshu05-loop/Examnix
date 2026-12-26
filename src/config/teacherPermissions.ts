// What a teacher may do in the teacher portal. Shared by the server (which enforces it) and the app.
// A teacher with nothing saved can do everything, so existing teachers keep working as before.

export const TEACHER_PERMISSIONS = [
  { key: "attendance", label: "Take attendance", hint: "Mark and view attendance for their own classes" },
  { key: "tests", label: "Create tests", hint: "Publish and archive tests. Old results stay visible" },
  { key: "bank", label: "Question bank & paper maker", hint: "Use the question bank and the Boarddeck paper generator" },
  { key: "notes", label: "Upload notes", hint: "Upload, edit and publish study notes" },
  { key: "students", label: "See students", hint: "List of students in their classes, without phone numbers or fees" },
  { key: "pay", label: "See own pay", hint: "Their own lectures, salary and pay slips" },
] as const

export type TeacherPermission = (typeof TEACHER_PERMISSIONS)[number]["key"]
export type TeacherPermissions = Record<TeacherPermission, boolean>

/** Fills in anything not saved yet with "allowed". Only an explicit false switches something off. */
export function readTeacherPermissions(value: unknown): TeacherPermissions {
  const saved = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
  return Object.fromEntries(TEACHER_PERMISSIONS.map(({ key }) => [key, saved[key] !== false])) as TeacherPermissions
}
