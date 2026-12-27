import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { currentStudent, requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { canTake, dayString, indiaToday, isManager, parseDay } from "./attendance.js"
import { teacherPermissions } from "./teacherPermissions.js"
import { familyKeys, sendPush, staffKey } from "./push.js"

type JsonRecord = Record<string, unknown>

export type Slot = {
  id: string
  weekday: number | null // 0 = Sunday … 6 = Saturday; null for a one-day lecture
  date: string | null // YYYY-MM-DD for a one-day lecture
  startsOn: string | null
  endsOn: string | null
  startTime: string
  endTime: string
  standard: string
  batch: string // "" = whole class
  subject: string
  teacherProfileId: string | null
  room: string | null
}
export type Change = { slotId: string; date: string; status: string; teacherProfileId: string | null; note: string | null }
export type Lecture = Omit<Slot, "id" | "date" | "weekday" | "startsOn" | "endsOn"> & {
  slotId: string
  date: string
  weekly: boolean
  status: "ON" | "CANCELLED"
  originalTeacherProfileId: string | null
  note: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_RANGE_DAYS = 62

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

function text(value: unknown, label: string, max: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""
  if (required && !result) fail(400, `${label} is required.`)
  if (result.length > max) fail(400, `${label} must be at most ${max} characters.`)
  return result
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase()

// ── Pure timetable maths ─────────────────────────────────────────────────────

function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay()
}

export function slotRunsOn(slot: Slot, day: string): boolean {
  if (slot.weekday === null) return slot.date === day
  return slot.weekday === weekdayOf(day) && (!slot.startsOn || slot.startsOn <= day) && (!slot.endsOn || slot.endsOn >= day)
}

/** Every lecture between two days (both included), with that day's cancellation or substitute applied. */
export function expandSlots(slots: Slot[], changes: Change[], from: string, to: string): Lecture[] {
  const changeFor = new Map(changes.map((change) => [`${change.slotId}:${change.date}`, change]))
  const lectures: Lecture[] = []
  for (let time = Date.parse(`${from}T00:00:00Z`); time <= Date.parse(`${to}T00:00:00Z`); time += DAY_MS) {
    const day = new Date(time).toISOString().slice(0, 10)
    for (const slot of slots) {
      if (!slotRunsOn(slot, day)) continue
      const change = changeFor.get(`${slot.id}:${day}`)
      lectures.push({
        slotId: slot.id, date: day, weekly: slot.weekday !== null,
        startTime: slot.startTime, endTime: slot.endTime, standard: slot.standard, batch: slot.batch,
        subject: slot.subject, room: slot.room,
        status: change?.status === "CANCELLED" ? "CANCELLED" : "ON",
        teacherProfileId: change?.status === "SUBSTITUTE" ? change.teacherProfileId : slot.teacherProfileId,
        originalTeacherProfileId: slot.teacherProfileId,
        note: change?.note ?? null,
      })
    }
  }
  return lectures.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.standard.localeCompare(b.standard, undefined, { numeric: true }))
}

function timesOverlap(a: { startTime: string; endTime: string }, b: { startTime: string; endTime: string }): boolean {
  return a.startTime < b.endTime && b.startTime < a.endTime
}

function daysOverlap(a: Slot, b: Slot): boolean {
  if (a.weekday === null) return a.date !== null && slotRunsOn(b, a.date)
  if (b.weekday === null) return b.date !== null && slotRunsOn(a, b.date)
  if (a.weekday !== b.weekday) return false
  return (!a.endsOn || !b.startsOn || a.endsOn >= b.startsOn) && (!b.endsOn || !a.startsOn || b.endsOn >= a.startsOn)
}

function sameStudents(a: { standard: string; batch: string }, b: { standard: string; batch: string }): boolean {
  return same(a.standard, b.standard) && (!a.batch || !b.batch || same(a.batch, b.batch))
}

/** Other lectures at the same time with the same teacher or the same students. */
type Clash = { slot: Slot; reason: "TEACHER" | "CLASS" }
export function findClashes(candidate: Slot, slots: Slot[]): Clash[] {
  return slots.flatMap((slot): Clash[] => {
    if (slot.id === candidate.id || !timesOverlap(slot, candidate) || !daysOverlap(slot, candidate)) return []
    if (candidate.teacherProfileId && slot.teacherProfileId === candidate.teacherProfileId) return [{ slot, reason: "TEACHER" }]
    return sameStudents(slot, candidate) ? [{ slot, reason: "CLASS" }] : []
  })
}

export function lectureForStudent(lecture: { standard: string; batch: string; subject: string }, student: { standard: string; batch: string | null; subjects: string[] }): boolean {
  return same(lecture.standard, student.standard) && (!lecture.batch || same(lecture.batch, student.batch)) &&
    (!student.subjects.length || student.subjects.some((subject) => same(subject, lecture.subject)))
}

// ── Loading ──────────────────────────────────────────────────────────────────

const optionalDay = (value: Date | null) => value ? dayString(value) : null

async function loadSlots(instituteId: string): Promise<Slot[]> {
  const rows = await prisma.timetableSlot.findMany({ where: { instituteId } })
  return rows.map((row) => ({
    id: row.id, weekday: row.weekday ?? null, date: optionalDay(row.date), startsOn: optionalDay(row.startsOn), endsOn: optionalDay(row.endsOn),
    startTime: row.startTime, endTime: row.endTime, standard: row.standard, batch: row.batch, subject: row.subject,
    teacherProfileId: row.teacherProfileId, room: row.room,
  }))
}

export async function loadLectures(instituteId: string, from: string, to: string): Promise<Lecture[]> {
  const [slots, changes] = await Promise.all([
    loadSlots(instituteId),
    prisma.timetableChange.findMany({ where: { instituteId, date: { gte: parseDay(from), lte: parseDay(to) } } }),
  ])
  return expandSlots(slots, changes.map((change) => ({ ...change, date: dayString(change.date) })), from, to)
}

async function teacherNames(instituteId: string) {
  const teachers = await prisma.teacherProfile.findMany({
    where: { instituteId }, select: { id: true, userId: true, name: true, isActive: true }, orderBy: { name: "asc" },
  })
  return { teachers, nameOf: new Map(teachers.map((teacher) => [teacher.id, teacher.name])) }
}

function withNames(lecture: Lecture, nameOf: Map<string, string>) {
  const substitute = lecture.teacherProfileId !== lecture.originalTeacherProfileId
  return {
    ...lecture,
    teacherName: lecture.teacherProfileId ? nameOf.get(lecture.teacherProfileId) ?? null : null,
    originalTeacherName: substitute && lecture.originalTeacherProfileId ? nameOf.get(lecture.originalTeacherProfileId) ?? null : null,
    substitute,
  }
}

function range(params: URLSearchParams): { from: string; to: string } {
  const from = params.get("from") ? dayString(parseDay(params.get("from"), "From date")) : indiaToday()
  const to = params.get("to") ? dayString(parseDay(params.get("to"), "To date")) : from
  if (to < from) fail(400, "The end date must be after the start date.")
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS > MAX_RANGE_DAYS) fail(400, "Please choose at most two months.")
  return { from, to }
}

// ── Saving ───────────────────────────────────────────────────────────────────

function time(value: unknown, label: string): string {
  const raw = text(value, label, 5)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) fail(400, `${label} must look like 16:30.`)
  return raw
}

async function teacherId(instituteId: string, value: unknown, required: boolean): Promise<string | null> {
  const id = text(value, "Teacher", 24, required)
  if (!id) return null
  const teacher = /^[a-f\d]{24}$/i.test(id) ? await prisma.teacherProfile.findFirst({ where: { id, instituteId }, select: { id: true } }) : null
  if (!teacher) fail(400, "Choose a teacher from your institute.")
  return teacher.id
}

async function slotData(instituteId: string, body: JsonRecord) {
  const weekly = body.repeat !== "ONCE"
  let weekday: number | null = null
  let date: string | null = null
  let startsOn: string | null = null
  let endsOn: string | null = null
  if (weekly) {
    weekday = Number(body.weekday)
    if (body.weekday === null || body.weekday === "" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) fail(400, "Choose a day of the week.")
    startsOn = body.startsOn ? dayString(parseDay(body.startsOn, "Start date")) : indiaToday()
    endsOn = body.endsOn ? dayString(parseDay(body.endsOn, "End date")) : null
    if (endsOn && endsOn < startsOn) fail(400, "The end date must be after the start date.")
  } else {
    date = dayString(parseDay(body.date, "Date"))
  }
  const startTime = time(body.startTime, "Start time")
  const endTime = time(body.endTime, "End time")
  if (endTime <= startTime) fail(400, "The lecture must end after it starts.")
  return {
    weekday, date, startsOn, endsOn, startTime, endTime,
    standard: text(body.standard, "Class", 80),
    batch: text(body.batch, "Batch", 100, false),
    subject: text(body.subject, "Subject", 100),
    teacherProfileId: await teacherId(instituteId, body.teacherProfileId, false),
    room: text(body.room, "Room", 40, false) || null,
  }
}

function clashText(clash: Clash, nameOf: Map<string, string>): string {
  const { slot } = clash
  const who = clash.reason === "TEACHER" ? `${nameOf.get(slot.teacherProfileId || "") || "This teacher"} already teaches` : "These students already have"
  return `${who} ${slot.subject}, Class ${slot.standard}${slot.batch ? ` ${slot.batch}` : ""}, ${slot.startTime}–${slot.endTime}`
}

async function saveSlot(instituteId: string, slotId: string | null, body: JsonRecord): Promise<PlatformResponse> {
  if (slotId && !(await prisma.timetableSlot.findFirst({ where: { id: slotId, instituteId }, select: { id: true } }))) fail(404, "Lecture not found.")
  const data = await slotData(instituteId, body)
  if (body.force !== true) {
    const clashes = findClashes({ id: slotId || "", ...data }, await loadSlots(instituteId))
    if (clashes.length) {
      const { nameOf } = await teacherNames(instituteId)
      return ok({ saved: false, clashes: clashes.slice(0, 5).map((clash) => clashText(clash, nameOf)) })
    }
  }
  const asDate = (day: string | null) => day ? parseDay(day) : null
  const row = { ...data, date: asDate(data.date), startsOn: asDate(data.startsOn), endsOn: asDate(data.endsOn) }
  if (slotId) await prisma.timetableSlot.update({ where: { id: slotId }, data: row })
  else await prisma.timetableSlot.create({ data: { instituteId, ...row } })
  return ok({ saved: true, clashes: [] }, slotId ? 200 : 201)
}

/** Stops a weekly lecture from today. Past weeks stay in the timetable; a lecture that never ran is removed. */
async function removeSlot(instituteId: string, slotId: string) {
  const slot = await prisma.timetableSlot.findFirst({ where: { id: slotId, instituteId } })
  if (!slot) fail(404, "Lecture not found.")
  const today = indiaToday()
  if (slot.weekday !== null && slot.startsOn && dayString(slot.startsOn) < today) {
    await prisma.timetableSlot.update({ where: { id: slotId }, data: { endsOn: new Date(parseDay(today).getTime() - DAY_MS) } })
    await prisma.timetableChange.deleteMany({ where: { slotId, date: { gte: parseDay(today) } } })
  } else {
    await prisma.timetableChange.deleteMany({ where: { slotId } })
    await prisma.timetableSlot.delete({ where: { id: slotId } })
  }
  return { ok: true }
}

/** Tells the class, their parents and the teachers about a cancelled, changed or restored lecture. */
async function pushChange(institute: { id: string; name: string }, slot: Slot, day: string, status: string, note: string | null, before: string | null, substitute: string | null): Promise<number> {
  if (day < indiaToday()) return 0
  try {
    const [students, teachers] = await Promise.all([
      prisma.studentProfile.findMany({ where: { instituteId: institute.id, isActive: true }, select: { id: true, standard: true, batch: true, subjects: true } }),
      prisma.teacherProfile.findMany({ where: { instituteId: institute.id, isActive: true, id: { in: [slot.teacherProfileId, before, substitute].filter((id): id is string => Boolean(id)) } }, select: { id: true, userId: true, name: true } }),
    ])
    const members = new Set((await prisma.membership.findMany({ where: { instituteId: institute.id, status: "ACTIVE", userId: { in: teachers.flatMap((teacher) => teacher.userId || []) } }, select: { userId: true } })).map((member) => member.userId))
    const keys = (ids: (string | null)[]) => teachers.filter((teacher) => ids.includes(teacher.id) && teacher.userId && members.has(teacher.userId)).map((teacher) => staffKey(teacher.userId!))
    const when = `${new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}, ${new Date(`1970-01-01T${slot.startTime}:00Z`).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })}`
    const lecture = `${slot.subject}, Class ${slot.standard}${slot.batch ? ` ${slot.batch}` : ""}, ${when}`
    const newTeacher = teachers.find((teacher) => teacher.id === substitute)?.name
    const text = status === "CANCELLED" ? "is cancelled." : status === "ON" ? "will run as usual." : `will be taken by ${newTeacher || "another teacher"}.`
    const message = { instituteId: institute.id, title: institute.name, url: "?tab=timetable", tag: `lecture-${slot.id}-${day}` }
    const body = `${lecture} ${text}${note ? ` ${note}` : ""}`
    const { devices } = await sendPush([
      { ...message, body, to: familyKeys(students.filter((student) => lectureForStudent(slot, student))) },
      { ...message, body, url: "/teacher?tab=timetable", to: keys([slot.teacherProfileId, before].filter((id) => id !== substitute)) },
      { ...message, body: `You will take ${lecture}.${note ? ` ${note}` : ""}`, url: "/teacher?tab=timetable", to: substitute ? keys([substitute]) : [] },
    ])
    return devices
  } catch (error) {
    // The timetable is already saved; only the phone notification failed.
    console.error("Could not send the lecture change to phones.", error)
    return 0
  }
}

async function saveChange(institute: { id: string; name: string }, slotId: string, body: JsonRecord): Promise<PlatformResponse> {
  const instituteId = institute.id
  const slot = (await loadSlots(instituteId)).find((item) => item.id === slotId)
  if (!slot) fail(404, "Lecture not found.")
  const day = dayString(parseDay(body.date))
  if (!slotRunsOn(slot, day)) fail(400, "This lecture does not run on that day.")
  const status = text(body.status, "Change", 12).toUpperCase()
  const date = parseDay(day)
  const before = (await prisma.timetableChange.findFirst({ where: { slotId, instituteId, date }, select: { teacherProfileId: true } }))?.teacherProfileId ?? null
  if (status === "ON") {
    const removed = await prisma.timetableChange.deleteMany({ where: { slotId, instituteId, date } })
    const devices = body.notify === true && removed.count ? await pushChange(institute, slot, day, status, null, before, null) : null
    return ok({ saved: true, clashes: [], devices })
  }
  if (status !== "CANCELLED" && status !== "SUBSTITUTE") fail(400, "Choose cancel or another teacher.")
  const substitute = status === "SUBSTITUTE" ? await teacherId(instituteId, body.teacherProfileId, true) : null
  if (substitute && body.force !== true) {
    const busy = (await loadLectures(instituteId, day, day)).filter((lecture) =>
      lecture.slotId !== slotId && lecture.status === "ON" && lecture.teacherProfileId === substitute && timesOverlap(lecture, slot))
    if (busy.length) return ok({ saved: false, clashes: busy.map((lecture) => `This teacher already teaches ${lecture.subject}, Class ${lecture.standard}, ${lecture.startTime}–${lecture.endTime}`) })
  }
  const data = { status, teacherProfileId: substitute, note: text(body.note, "Note", 200, false) || null }
  await prisma.timetableChange.upsert({
    where: { slotId_date: { slotId, date } },
    create: { instituteId, slotId, date, ...data },
    update: data,
  })
  const devices = body.notify === true ? await pushChange(institute, slot, day, status, data.note, before, substitute) : null
  return ok({ saved: true, clashes: [], devices })
}

// ── Router ───────────────────────────────────────────────────────────────────

export async function dispatchTimetableRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  const params = new URL(request.url, "http://localhost").searchParams

  if (path === "/student/timetable") {
    if (method !== "GET") fail(405, "Method not allowed.")
    const student = await currentStudent(request.headers)
    if (!student) fail(401, "Enter your student access code to continue.")
    const { from, to } = range(params)
    const [lectures, { nameOf }] = await Promise.all([loadLectures(student.instituteId, from, to), teacherNames(student.instituteId)])
    return ok({ today: indiaToday(), lectures: lectures.filter((lecture) => lectureForStudent(lecture, student)).map((lecture) => withNames(lecture, nameOf)) })
  }

  const route = /^\/institutes\/([a-f\d]{24})\/timetable(?:\/([a-f\d]{24})(\/change)?)?$/.exec(path)
  if (!route) return null
  const [, instituteId, slotId, change] = route
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, [
    MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
  ])
  const canManage = isManager(membership.role)

  if (method === "GET" && !slotId) {
    const { from, to } = range(params)
    const [all, { teachers, nameOf }] = await Promise.all([loadLectures(instituteId, from, to), teacherNames(instituteId)])
    if (membership.role !== MembershipRole.CONDUCTOR) {
      return ok({
        today: indiaToday(), canManage,
        slots: canManage ? await loadSlots(instituteId) : [],
        lectures: all.map((lecture) => withNames(lecture, nameOf)),
        teachers: canManage ? teachers.map(({ id, name, isActive }) => ({ id, name, isActive })) : [],
      })
    }
    const mine = new Set(teachers.filter((teacher) => teacher.userId === user.id).map((teacher) => teacher.id))
    const [assignments, permissions] = await Promise.all([
      prisma.teacherAssignment.findMany({ where: { instituteId, userId: user.id }, select: { standard: true, subject: true, batch: true } }),
      teacherPermissions(user, instituteId),
    ])
    return ok({
      today: indiaToday(), canManage: false, teachers: [],
      lectures: all
        .filter((lecture) => mine.has(lecture.teacherProfileId || "") || mine.has(lecture.originalTeacherProfileId || ""))
        .map((lecture) => ({
          ...withNames(lecture, nameOf),
          mine: mine.has(lecture.teacherProfileId || ""),
          canTakeAttendance: permissions.attendance && canTake({ role: membership.role, assignments }, lecture.standard, lecture.batch, lecture.subject),
        })),
    })
  }

  if (!canManage) fail(403, "Only the owner or an admin can change the timetable.")
  if (method === "POST" && !slotId) return await saveSlot(instituteId, null, body)
  if (slotId && change && method === "PUT") return await saveChange(membership.institute, slotId, body)
  if (slotId && !change && method === "PATCH") return await saveSlot(instituteId, slotId, body)
  if (slotId && !change && method === "DELETE") return ok(await removeSlot(instituteId, slotId))
  fail(405, "Method not allowed.")
}
