import { randomBytes } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"
import { MembershipRole, Prisma } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { assertCanAdd } from "./plans.js"
import { hashOpaqueToken, normalizeEmail, requireMembership, requireUser, WITH_USER } from "./platformAuth.js"
import { permissionsFromBody, requireTeacherPermission } from "./teacherPermissions.js"
import { readTeacherPermissions } from "../src/config/teacherPermissions.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

type JsonRecord = Record<string, unknown>
type ClassAssignment = { standard: string; subject: string; batch: string | null }
export type InviteMember = (input: {
  instituteId: string
  userId: string
  body: JsonRecord
  headers: IncomingHttpHeaders
}) => Promise<unknown>

export const PAY_TYPES = ["MONTHLY", "PER_LECTURE", "PER_HOUR"] as const
const GENDERS = ["MALE", "FEMALE", "OTHER"] as const
const MAX_PHOTO_BYTES = 200 * 1024
const MAX_IMPORT_ROWS = 300
const ACCESS_CODE_DAYS = 365

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

// ── Field parsing ────────────────────────────────────────────────────────────

function requiredText(value: unknown, label: string, max: number): string {
  const result = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : ""
  if (!result) fail(400, `${label} is required.`)
  if (result.length > max) fail(400, `${label} must be at most ${max} characters.`)
  return result
}

function optionalText(value: unknown, label: string, max: number): string | null {
  if (value === undefined || value === null) return null
  const result = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : ""
  if (!result) return null
  if (result.length > max) fail(400, `${label} must be at most ${max} characters.`)
  return result
}

export function optionalEmail(value: unknown, label: string): string | null {
  const email = optionalText(value, label, 254)
  if (!email) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, `${label} is not a valid email address.`)
  return email.toLowerCase()
}

export function optionalPhone(value: unknown, label: string): string | null {
  const raw = optionalText(value, label, 30)
  if (!raw) return null
  const cleaned = raw.replace(/[\s()-]/g, "")
  if (!/^\+?\d{7,15}$/.test(cleaned)) fail(400, `${label} must be a phone number with 7 to 15 digits.`)
  return cleaned
}

/** Accepts YYYY-MM-DD, full ISO dates, or Indian DD/MM/YYYY. */
export function optionalDate(value: unknown, label: string): Date | null {
  const raw = optionalText(value, label, 40)
  if (!raw) return null
  let date: Date | null = null
  const indian = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw)
  if (indian) {
    date = new Date(Date.UTC(Number(indian[3]), Number(indian[2]) - 1, Number(indian[1])))
    if (date.getUTCDate() !== Number(indian[1])) date = null
  } else if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    date = new Date(raw.length === 10 ? `${raw}T00:00:00Z` : raw)
  }
  if (!date || Number.isNaN(date.getTime())) fail(400, `${label} must be a date like 2010-05-21 or 21/05/2010.`)
  const year = date.getUTCFullYear()
  if (year < 1900 || year > 2100) fail(400, `${label} is out of range.`)
  return date
}

function optionalGender(value: unknown): string | null {
  const raw = optionalText(value, "Gender", 20)
  if (!raw) return null
  const upper = raw.toUpperCase()
  const mapped = upper === "M" || upper === "BOY" ? "MALE" : upper === "F" || upper === "GIRL" ? "FEMALE" : upper
  if (!GENDERS.includes(mapped as typeof GENDERS[number])) fail(400, "Gender must be Male, Female or Other.")
  return mapped
}

function subjectList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : []
  const subjects = [...new Set(items.map((item) => String(item).trim()).filter(Boolean))]
  if (subjects.length > 30 || subjects.some((subject) => subject.length > 100)) fail(400, "Use at most 30 subjects of up to 100 characters each.")
  return subjects
}

const has = (body: JsonRecord, key: string) => Object.prototype.hasOwnProperty.call(body, key)

/** Student fields an owner/admin can set. With partial=true only the keys present in body are returned. */
function studentData(body: JsonRecord, partial: boolean) {
  const data: Prisma.StudentProfileUncheckedUpdateInput & Record<string, unknown> = {}
  const set = (key: string, read: () => unknown) => {
    if (!partial || has(body, key)) data[key] = read()
  }
  set("name", () => requiredText(body.name, "Student name", 100))
  set("standard", () => requiredText(body.standard, "Standard", 80))
  set("rollNumber", () => partial ? optionalText(body.rollNumber, "Roll number", 80) : requiredText(body.rollNumber, "Roll number", 80))
  set("batch", () => optionalText(body.batch, "Batch", 100))
  set("academicYear", () => optionalText(body.academicYear, "Academic year", 30))
  set("subjects", () => subjectList(body.subjects))
  set("email", () => optionalEmail(body.email, "Student email"))
  set("externalId", () => optionalText(body.externalId, "Student ID", 100))
  set("phone", () => optionalPhone(body.phone, "Student phone"))
  set("dateOfBirth", () => optionalDate(body.dateOfBirth, "Date of birth"))
  set("gender", () => optionalGender(body.gender))
  set("address", () => optionalText(body.address, "Address", 500))
  set("schoolName", () => optionalText(body.schoolName, "School / college", 150))
  set("parentName", () => optionalText(body.parentName, "Parent name", 100))
  set("parentPhone", () => optionalPhone(body.parentPhone, "Parent phone"))
  set("parentEmail", () => optionalEmail(body.parentEmail, "Parent email"))
  set("admissionDate", () => optionalDate(body.admissionDate, "Admission date"))
  return data
}

function newAccessCode() {
  const accessCode = `EX-${randomBytes(16).toString("hex").toUpperCase()}`
  return {
    accessCode,
    accessCodeExpiresAt: new Date(Date.now() + ACCESS_CODE_DAYS * 24 * 60 * 60 * 1000),
  }
}

const studentDirectorySelect = {
  id: true, name: true, standard: true, batch: true, rollNumber: true, email: true, externalId: true,
  academicYear: true, subjects: true, isActive: true, phone: true, dateOfBirth: true, gender: true,
  address: true, schoolName: true, parentName: true, parentPhone: true, parentEmail: true,
  admissionDate: true, photoUpdatedAt: true, accessCodeLastFour: true, accessCodeExpiresAt: true, lastAccessedAt: true, createdAt: true,
} satisfies Prisma.StudentProfileSelect

type DirectoryRow = Prisma.StudentProfileGetPayload<{ select: typeof studentDirectorySelect }>

function directoryStudent(student: DirectoryRow) {
  const { accessCodeLastFour, photoUpdatedAt, ...rest } = student
  return {
    ...rest,
    hasPhoto: Boolean(photoUpdatedAt),
    photoVersion: photoUpdatedAt ? photoUpdatedAt.getTime() : null,
    accessCodeMasked: accessCodeLastFour ? `EX-••••${accessCodeLastFour}` : null,
  }
}

/** Creates a student with a fresh access code. Used by the single "add student" form and by imports. */
export async function createStudentRecord(instituteId: string, body: JsonRecord) {
  const data = studentData(body, false)
  const { accessCode, accessCodeExpiresAt } = newAccessCode()
  const student = await prisma.studentProfile.create({
    data: {
      ...(data as Prisma.StudentProfileUncheckedCreateInput),
      instituteId,
      accessCodeHash: hashOpaqueToken(accessCode),
      accessCodeLastFour: accessCode.slice(-4),
      accessCodeExpiresAt,
      accessCodeRevokedAt: null,
    },
    select: studentDirectorySelect,
  })
  return { student: directoryStudent(student), accessCode, accessCodeExpiresAt }
}

// ── Teachers ─────────────────────────────────────────────────────────────────

function classList(value: unknown): ClassAssignment[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 40) fail(400, "Add at most 40 classes for one teacher.")
  const seen = new Set<string>()
  const result: ClassAssignment[] = []
  for (const item of value) {
    const record = item && typeof item === "object" ? item as JsonRecord : {}
    const entry = {
      standard: requiredText(record.standard, "Class / standard", 80),
      subject: requiredText(record.subject, "Subject", 100),
      batch: optionalText(record.batch, "Batch", 100),
    }
    const key = `${entry.standard}|${entry.subject}|${entry.batch || ""}`.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(entry)
    }
  }
  return result
}

function teacherData(body: JsonRecord, partial: boolean) {
  const data: Record<string, unknown> = {}
  const set = (key: string, read: () => unknown) => {
    if (!partial || has(body, key)) data[key] = read()
  }
  set("name", () => requiredText(body.name, "Teacher name", 100))
  set("phone", () => optionalPhone(body.phone, "Teacher phone"))
  set("qualification", () => optionalText(body.qualification, "Qualification", 150))
  set("subjects", () => subjectList(body.subjects))
  set("joiningDate", () => optionalDate(body.joiningDate, "Joining date"))
  set("payType", () => {
    const value = optionalText(body.payType, "Pay type", 20)?.toUpperCase() ?? null
    if (value && !PAY_TYPES.includes(value as typeof PAY_TYPES[number])) fail(400, "Pay type must be monthly, per lecture or per hour.")
    return value
  })
  set("payRate", () => {
    if (body.payRate === undefined || body.payRate === null || body.payRate === "") return null
    const rate = Number(body.payRate)
    if (!Number.isFinite(rate) || rate < 0 || rate > 10_000_000) fail(400, "Pay amount must be a number in rupees.")
    return Math.round(rate)
  })
  return data
}

async function assignClasses(instituteId: string, userId: string, classes: ClassAssignment[]) {
  for (const entry of classes) {
    const assignmentKey = `${instituteId}:${userId}:${entry.standard.toLowerCase()}:${entry.subject.toLowerCase()}:${(entry.batch || "").toLowerCase()}`
    await prisma.teacherAssignment.upsert({
      where: { assignmentKey },
      create: { assignmentKey, instituteId, userId, ...entry },
      update: {},
    })
  }
}

/** Called when someone accepts an invitation: links their teacher profile and creates the classes chosen earlier. */
export async function linkTeacherProfileOnJoin(instituteId: string, userId: string, email: string, role: MembershipRole) {
  if (role !== MembershipRole.CONDUCTOR) return
  const profile = await prisma.teacherProfile.findUnique({
    where: { instituteId_email: { instituteId, email } },
  })
  if (!profile) return
  const pending = Array.isArray(profile.pendingAssignments) ? classList(profile.pendingAssignments) : []
  await assignClasses(instituteId, userId, pending)
  await prisma.teacherProfile.update({
    where: { id: profile.id },
    data: { userId, isActive: true, pendingAssignments: null },
  })
}

export async function teacherDirectory(instituteId: string) {
  const conductors = await prisma.membership.findMany({
    where: { instituteId, role: MembershipRole.CONDUCTOR, ...WITH_USER },
    select: { id: true, status: true, user: { select: { id: true, name: true, email: true } } },
  })
  // Teachers who joined before profiles existed get a profile automatically.
  for (const member of conductors) {
    await prisma.teacherProfile.upsert({
      where: { instituteId_email: { instituteId, email: member.user.email } },
      create: { instituteId, userId: member.user.id, email: member.user.email, name: member.user.name, isActive: member.status === "ACTIVE" },
      update: {},
    })
  }
  const [profiles, assignments, invitations] = await Promise.all([
    prisma.teacherProfile.findMany({ where: { instituteId }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.teacherAssignment.findMany({
      where: { instituteId },
      orderBy: [{ standard: "asc" }, { subject: "asc" }],
      select: { id: true, userId: true, standard: true, subject: true, batch: true },
    }),
    prisma.invitation.findMany({
      where: { instituteId, OR: [{ acceptedAt: null }, { acceptedAt: { isSet: false } }], role: MembershipRole.CONDUCTOR },
      select: { email: true, expiresAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ])
  const membershipByUser = new Map(conductors.map((member) => [member.user.id, member]))
  return profiles.map((profile) => {
    const membership = profile.userId ? membershipByUser.get(profile.userId) : undefined
    const invitation = invitations.find((invite) => invite.email === profile.email)
    const joined = Boolean(profile.userId && membership)
    return {
      id: profile.id,
      userId: profile.userId,
      name: profile.name,
      email: profile.email,
      phone: profile.phone,
      appSentAt: profile.appSentAt,
      qualification: profile.qualification,
      subjects: profile.subjects,
      joiningDate: profile.joiningDate,
      payType: profile.payType,
      payRate: profile.payRate,
      permissions: readTeacherPermissions(profile.permissions),
      isActive: profile.isActive && (!membership || membership.status === "ACTIVE"),
      status: !profile.isActive || membership?.status === "REVOKED" ? "INACTIVE" : joined ? "JOINED" : "INVITED",
      inviteExpired: !joined && (!invitation || invitation.expiresAt <= new Date()),
      classes: profile.userId ? assignments.filter((assignment) => assignment.userId === profile.userId) : [],
      pendingClasses: Array.isArray(profile.pendingAssignments) ? profile.pendingAssignments : [],
    }
  })
}

async function addTeacher(instituteId: string, actorId: string, body: JsonRecord, headers: IncomingHttpHeaders, invite: InviteMember) {
  const email = normalizeEmail(requiredText(body.email, "Teacher email", 254))
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Teacher email is not a valid email address.")
  const data = teacherData(body, false)
  const classes = classList(body.classes)
  const existingUser = await prisma.user.findUnique({ where: { email }, select: { id: true } })
  const membership = existingUser
    ? await prisma.membership.findUnique({ where: { instituteId_userId: { instituteId, userId: existingUser.id } } })
    : null

  if (membership?.status === "ACTIVE" && membership.role !== MembershipRole.CONDUCTOR) {
    fail(409, `This person is already in your institute as ${membership.role.toLowerCase()}. Change their role in Team access instead.`)
  }
  if (membership?.status === "ACTIVE" && existingUser) {
    // Already a teacher here: just save details and classes.
    await prisma.teacherProfile.upsert({
      where: { instituteId_email: { instituteId, email } },
      create: { instituteId, email, userId: existingUser.id, ...data } as Prisma.TeacherProfileUncheckedCreateInput,
      update: { ...data, userId: existingUser.id, isActive: true },
    })
    await assignClasses(instituteId, existingUser.id, classes)
    return { invited: false }
  }

  // Send the invite first, so a failed email never leaves a half-added teacher.
  await invite({ instituteId, userId: actorId, body: { email, role: "CONDUCTOR" }, headers })
  const pendingAssignments = classes as unknown as Prisma.InputJsonValue
  await prisma.teacherProfile.upsert({
    where: { instituteId_email: { instituteId, email } },
    create: { instituteId, email, ...data, pendingAssignments } as Prisma.TeacherProfileUncheckedCreateInput,
    update: { ...data, isActive: true, pendingAssignments },
  })
  return { invited: true }
}

async function updateTeacher(instituteId: string, actorRole: MembershipRole, teacherId: string, body: JsonRecord) {
  const profile = await prisma.teacherProfile.findFirst({ where: { id: teacherId, instituteId } })
  if (!profile) fail(404, "Teacher not found.")
  const data: Record<string, unknown> = teacherData(body, true)
  if (has(body, "pendingClasses")) {
    if (profile.userId) fail(400, "This teacher has joined; change their classes from the class list.")
    data.pendingAssignments = classList(body.pendingClasses) as unknown as Prisma.InputJsonValue
  }
  if (has(body, "permissions")) data.permissions = permissionsFromBody(body.permissions)
  if (has(body, "isActive")) {
    if (typeof body.isActive !== "boolean") fail(400, "Status must be active or inactive.")
    data.isActive = body.isActive
    if (profile.userId) {
      const membership = await prisma.membership.findUnique({
        where: { instituteId_userId: { instituteId, userId: profile.userId } },
      })
      if (membership && membership.role === MembershipRole.CONDUCTOR) {
        await prisma.membership.update({ where: { id: membership.id }, data: { status: body.isActive ? "ACTIVE" : "REVOKED" } })
      } else if (membership && membership.role !== MembershipRole.CONDUCTOR && actorRole !== MembershipRole.OWNER) {
        fail(403, "Only the owner can change access for admins.")
      }
    }
  }
  if (!Object.keys(data).length) fail(400, "Nothing to update.")
  await prisma.teacherProfile.update({ where: { id: profile.id }, data })
  if (data.isActive === false) {
    // Join links already sent must not bring them back.
    await prisma.invitation.updateMany({ where: { instituteId, email: profile.email, role: MembershipRole.CONDUCTOR, expiresAt: { gt: new Date() } }, data: { expiresAt: new Date() } })
  }
}

/** Is this student in one of the teacher's classes (class, batch and subject)? */
export function teachesStudent(
  assignments: { standard: string; subject: string; batch: string | null }[],
  student: { standard: string; batch: string | null; subjects: string[] },
): boolean {
  const key = (value: string | null) => (value || "").trim().toLowerCase()
  return assignments.some((item) => key(item.standard) === key(student.standard) &&
    (!item.batch || key(item.batch) === key(student.batch)) &&
    (!student.subjects.length || student.subjects.some((subject) => key(subject) === key(item.subject))))
}

// ── Router ───────────────────────────────────────────────────────────────────

export async function dispatchPeopleRequest(
  request: PlatformRequest,
  path: string,
  body: JsonRecord,
  invite: InviteMember,
): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  const MANAGERS = [MembershipRole.OWNER, MembershipRole.ADMIN]

  const directory = /^\/institutes\/([a-f\d]{24})\/students\/directory$/.exec(path)
  if (directory && method === "GET") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, directory[1], MANAGERS)
    const students = await prisma.studentProfile.findMany({
      where: { instituteId: directory[1] },
      orderBy: [{ standard: "asc" }, { batch: "asc" }, { name: "asc" }],
      select: studentDirectorySelect,
    })
    return ok({ students: students.map(directoryStudent) })
  }

  // A teacher's own students: names only, no phone numbers, parents or fees.
  const myStudents = /^\/institutes\/([a-f\d]{24})\/my-students$/.exec(path)
  if (myStudents) {
    if (method !== "GET") fail(405, "Method not allowed.")
    const user = await requireUser(request.headers)
    const instituteId = myStudents[1]
    const membership = await requireMembership(user.id, instituteId, [MembershipRole.CONDUCTOR])
    await requireTeacherPermission(user, membership, "students")
    const [assignments, students] = await Promise.all([
      prisma.teacherAssignment.findMany({ where: { instituteId, userId: user.id }, select: { standard: true, subject: true, batch: true } }),
      prisma.studentProfile.findMany({
        where: { instituteId, isActive: true },
        select: { id: true, name: true, standard: true, batch: true, rollNumber: true, subjects: true, photoUpdatedAt: true },
        orderBy: [{ standard: "asc" }, { batch: "asc" }, { name: "asc" }],
      }),
    ])
    return ok({
      students: students
        .filter((student) => teachesStudent(assignments, student))
        .map(({ photoUpdatedAt, ...student }) => ({ ...student, hasPhoto: Boolean(photoUpdatedAt), photoVersion: photoUpdatedAt?.getTime() ?? null })),
    })
  }

  const importRoute = /^\/institutes\/([a-f\d]{24})\/students\/import$/.exec(path)
  if (importRoute && method === "POST") {
    const user = await requireUser(request.headers)
    const instituteId = importRoute[1]
    await requireMembership(user.id, instituteId, MANAGERS)
    const rows = Array.isArray(body.rows) ? body.rows : null
    if (!rows || !rows.length) fail(400, "The file has no student rows.")
    if (rows.length > MAX_IMPORT_ROWS) fail(400, `Import at most ${MAX_IMPORT_ROWS} students at a time.`)
    const existing = await prisma.studentProfile.findMany({
      where: { instituteId },
      select: { standard: true, rollNumber: true },
    })
    const taken = new Set(existing.map((row) => `${row.standard}|${row.rollNumber || ""}`.toLowerCase()))
    const valid: { row: number; data: JsonRecord }[] = []
    const errors: { row: number; message: string }[] = []
    const skipped: { row: number; message: string }[] = []
    rows.forEach((value, index) => {
      const row = index + 2 // spreadsheet row number (row 1 is the header)
      const data = value && typeof value === "object" ? value as JsonRecord : {}
      try {
        studentData(data, false)
        const key = `${String(data.standard ?? "").trim()}|${String(data.rollNumber ?? "").trim()}`.toLowerCase()
        if (taken.has(key)) {
          skipped.push({ row, message: "A student with this class and roll number already exists." })
          return
        }
        taken.add(key)
        valid.push({ row, data })
      } catch (error) {
        errors.push({ row, message: error instanceof Error ? error.message : "Invalid row." })
      }
    })
    if (valid.length) await assertCanAdd(instituteId, "students", valid.length)
    const created: { row: number; studentId: string; name: string; standard: string; rollNumber: string | null; batch: string | null; accessCode: string; accessCodeExpiresAt: Date }[] = []
    for (const item of valid) {
      try {
        const result = await createStudentRecord(instituteId, item.data)
        created.push({
          row: item.row,
          studentId: result.student.id,
          name: result.student.name,
          standard: result.student.standard,
          rollNumber: result.student.rollNumber,
          batch: result.student.batch,
          accessCode: result.accessCode,
          accessCodeExpiresAt: result.accessCodeExpiresAt,
        })
      } catch (error) {
        errors.push({ row: item.row, message: error instanceof Error ? error.message : "Could not save this row." })
      }
    }
    return ok({ created, skipped, errors }, created.length ? 201 : 200)
  }

  const profileRoute = /^\/institutes\/([a-f\d]{24})\/students\/([a-f\d]{24})\/profile$/.exec(path)
  if (profileRoute) {
    const user = await requireUser(request.headers)
    const [, instituteId, studentId] = profileRoute
    await requireMembership(user.id, instituteId, MANAGERS)
    if (method === "PATCH") {
      const data = studentData(body, true)
      if (!Object.keys(data).length) fail(400, "Nothing to update.")
      const updated = await prisma.studentProfile.updateMany({ where: { id: studentId, instituteId }, data })
      if (updated.count !== 1) fail(404, "Student not found.")
    } else if (method !== "GET") {
      fail(405, "Method not allowed.")
    }
    const student = await prisma.studentProfile.findFirst({ where: { id: studentId, instituteId }, select: studentDirectorySelect })
    if (!student) fail(404, "Student not found.")
    return ok({ student: directoryStudent(student) })
  }

  const photoRoute = /^\/institutes\/([a-f\d]{24})\/students\/([a-f\d]{24})\/photo$/.exec(path)
  if (photoRoute) {
    const user = await requireUser(request.headers)
    const [, instituteId, studentId] = photoRoute
    if (method === "GET") {
      await requireMembership(user.id, instituteId, [...MANAGERS, MembershipRole.CONDUCTOR, MembershipRole.VIEWER])
      const student = await prisma.studentProfile.findFirst({ where: { id: studentId, instituteId }, select: { photoData: true } })
      const match = student?.photoData ? /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(student.photoData) : null
      if (!match) fail(404, "No photo.")
      return {
        status: 200,
        headers: { "Content-Type": match[1], "Cache-Control": "private, max-age=86400" },
        body: Buffer.from(match[2], "base64"),
      }
    }
    await requireMembership(user.id, instituteId, MANAGERS)
    let photoData: string | null = null
    if (method === "PUT") {
      const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : ""
      const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
      if (!match) fail(400, "Upload a JPG, PNG or WebP photo.")
      if (Buffer.byteLength(match[1], "base64") > MAX_PHOTO_BYTES) fail(413, "The photo is too large. Please choose a smaller photo.")
      photoData = dataUrl
    } else if (method !== "DELETE") {
      fail(405, "Method not allowed.")
    }
    const updated = await prisma.studentProfile.updateMany({
      where: { id: studentId, instituteId },
      data: { photoData, photoUpdatedAt: photoData ? new Date() : null },
    })
    if (updated.count !== 1) fail(404, "Student not found.")
    return ok({ ok: true })
  }

  const teachers = /^\/institutes\/([a-f\d]{24})\/teachers$/.exec(path)
  if (teachers) {
    const user = await requireUser(request.headers)
    const instituteId = teachers[1]
    await requireMembership(user.id, instituteId, MANAGERS)
    if (method === "POST") {
      const result = await addTeacher(instituteId, user.id, body, request.headers, invite)
      return ok({ ...result, teachers: await teacherDirectory(instituteId) }, 201)
    }
    if (method === "GET") return ok({ teachers: await teacherDirectory(instituteId) })
    fail(405, "Method not allowed.")
  }

  const teacher = /^\/institutes\/([a-f\d]{24})\/teachers\/([a-f\d]{24})(\/invite)?$/.exec(path)
  if (teacher) {
    const user = await requireUser(request.headers)
    const [, instituteId, teacherId, inviteAction] = teacher
    const actor = await requireMembership(user.id, instituteId, MANAGERS)
    if (inviteAction && method === "POST") {
      const profile = await prisma.teacherProfile.findFirst({ where: { id: teacherId, instituteId } })
      if (!profile) fail(404, "Teacher not found.")
      if (profile.userId) fail(400, "This teacher has already joined.")
      await invite({ instituteId, userId: user.id, body: { email: profile.email, role: "CONDUCTOR" }, headers: request.headers })
      return ok({ teachers: await teacherDirectory(instituteId) })
    }
    if (!inviteAction && method === "PATCH") {
      await updateTeacher(instituteId, actor.role, teacherId, body)
      return ok({ teachers: await teacherDirectory(instituteId) })
    }
    fail(405, "Method not allowed.")
  }

  return null
}
