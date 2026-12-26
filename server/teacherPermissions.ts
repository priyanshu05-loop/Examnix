import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import {
  readTeacherPermissions, TEACHER_PERMISSIONS, type TeacherPermission, type TeacherPermissions,
} from "../src/config/teacherPermissions.js"

type Person = { id: string; email: string }

/** What the owner/admin allows this teacher to do. */
export async function teacherPermissions(user: Person, instituteId: string): Promise<TeacherPermissions> {
  const profiles = await prisma.teacherProfile.findMany({
    where: { instituteId, OR: [{ userId: user.id }, { email: user.email }] },
    select: { userId: true, permissions: true },
  })
  const profile = profiles.find((item) => item.userId === user.id) ?? profiles[0]
  return readTeacherPermissions(profile?.permissions)
}

/** Stops a teacher whose owner/admin switched this off. Owners, admins and viewers are not affected. */
export async function requireTeacherPermission(
  user: Person,
  membership: { role: MembershipRole; instituteId: string },
  permission: TeacherPermission,
): Promise<void> {
  if (membership.role !== MembershipRole.CONDUCTOR) return
  if ((await teacherPermissions(user, membership.instituteId))[permission]) return
  const label = TEACHER_PERMISSIONS.find((item) => item.key === permission)!.label
  throw Object.assign(new Error(`"${label}" is switched off for your account. Ask your institute owner or admin to turn it on.`), { status: 403 })
}

/** Reads the switches sent by the teacher control page. */
export function permissionsFromBody(value: unknown): TeacherPermissions {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Object.assign(new Error("Permissions must be on/off switches."), { status: 400 })
  }
  for (const setting of Object.values(value)) {
    if (typeof setting !== "boolean") throw Object.assign(new Error("Each permission must be on or off."), { status: 400 })
  }
  return readTeacherPermissions(value)
}
