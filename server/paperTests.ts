import { randomBytes } from "node:crypto"
import { AttemptStatus, ExamStatus, MembershipRole } from "../generated/prisma/index.js"
import { canTake, classStudents, dayString, indiaToday, isManager, loadContext, options, parseDay, type Context } from "./attendance.js"
import { prisma } from "./db.js"
import { assertCanAdd } from "./plans.js"
import { hashOpaqueToken } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { familyKeys, parentKey, sendPush, studentKey } from "./push.js"

/* Marks of tests written on paper. They are saved as an Exam with mode "PAPER" and one submitted attempt per
   student, so results, ranks, parent reports and Excel files count them like online tests. */

type JsonRecord = Record<string, unknown>
type Mark = { studentId: string; marks: number }

export const PAPER = "PAPER"
const MAX_MARKS = 10_000

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

function text(value: unknown, label: string, max: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : ""
  if (required && !result) fail(400, `${label} is required.`)
  if (result.length > max) fail(400, `${label} must be at most ${max} characters.`)
  return result
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase()

/** Students who study this subject. A subject nobody lists (a full mock, for example) is for everyone. */
export function studentsOfSubject<T extends { subjects: string[] }>(students: T[], subject: string): T[] {
  if (!students.some((student) => student.subjects.some((value) => same(value, subject)))) return students
  return students.filter((student) => !student.subjects.length || student.subjects.some((value) => same(value, subject)))
}

// These fields are unique in the database, where two empty values would clash. Nobody ever gets this value.
const unusedHash = () => hashOpaqueToken(randomBytes(32).toString("base64url"))

function testDetails(body: JsonRecord) {
  const day = parseDay(body.date, "Test date")
  if (dayString(day) > indiaToday()) fail(400, "The test date can't be in the future.")
  const maximumMarks = body.maximumMarks
  if (typeof maximumMarks !== "number" || !Number.isFinite(maximumMarks) || maximumMarks <= 0 || maximumMarks > MAX_MARKS) {
    fail(400, `"Out of" marks must be more than 0 and at most ${MAX_MARKS}.`)
  }
  return { title: text(body.title, "Test name", 160), day, maximumMarks: round(maximumMarks) }
}

const round = (value: number) => Math.round(value * 100) / 100

function markList(value: unknown, maximumMarks: number, allowed: Set<string>): Mark[] {
  if (!Array.isArray(value) || !value.length) fail(400, "Enter marks for at least one student.")
  if (value.length > 1000) fail(400, "Too many students in one test.")
  const seen = new Set<string>()
  return value.map((item) => {
    const { studentId, marks } = (item && typeof item === "object" ? item : {}) as JsonRecord
    if (typeof studentId !== "string" || !allowed.has(studentId)) fail(400, "A student in this list is not in this class anymore. Reload and try again.")
    if (seen.has(studentId)) fail(400, "A student appears twice in this list.")
    seen.add(studentId)
    if (typeof marks !== "number" || !Number.isFinite(marks) || Math.abs(marks) > maximumMarks) {
      fail(400, `Marks must be between -${maximumMarks} and ${maximumMarks}.`)
    }
    return { studentId, marks: round(marks) }
  })
}

type Snapshot = { id: string; name: string; standard: string; batch: string | null; rollNumber: string | null; email: string | null }

function attemptRows(examId: string, day: Date, maximumMarks: number, marks: Mark[], students: Map<string, Snapshot>) {
  return marks.map(({ studentId, marks: marksObtained }) => {
    const student = students.get(studentId)!
    return {
      examId, studentProfileId: studentId, studentName: student.name, standard: student.standard,
      rollNumber: student.rollNumber || "", batch: student.batch, email: student.email,
      attemptNumber: 1, attemptSecretHash: unusedHash(), startRequestKey: `paper:${studentId}`,
      status: AttemptStatus.SUBMITTED, startedAt: day, deadlineAt: day, submittedAt: day, submissionReason: "paper",
      marksObtained, maximumMarks, percentage: Math.round((marksObtained / maximumMarks) * 10000) / 100,
    }
  })
}

async function snapshots(instituteId: string, ids: string[]): Promise<Map<string, Snapshot>> {
  const rows = await prisma.studentProfile.findMany({
    where: { instituteId, id: { in: ids } },
    select: { id: true, name: true, standard: true, batch: true, rollNumber: true, email: true },
  })
  return new Map(rows.map((row) => [row.id, row]))
}

function classFrom(context: Context, get: (key: string) => unknown) {
  const standard = text(get("standard"), "Class", 80)
  const batch = text(get("batch") ?? "", "Batch", 100, false)
  const subject = text(get("subject"), "Subject", 100)
  if (!canTake(context, standard, batch, subject)) fail(403, "You can only add marks for the classes and subjects assigned to you.")
  return { standard, batch, subject }
}

async function classList(context: Context, params: URLSearchParams) {
  const { standard, batch, subject } = classFrom(context, (key) => params.get(key))
  const students = studentsOfSubject(await classStudents(context.instituteId, standard, batch, null), subject)
  return { students: students.map(({ id, name, rollNumber, batch }) => ({ id, name, rollNumber, batch, marks: null })) }
}

async function createTest(context: Context, body: JsonRecord) {
  const { standard, batch, subject } = classFrom(context, (key) => body[key])
  const { title, day, maximumMarks } = testDetails(body)
  const roster = await classStudents(context.instituteId, standard, batch, null)
  const marks = markList(body.marks, maximumMarks, new Set(roster.map((student) => student.id)))
  // An ended plan can't add tests, but paper tests are not counted in the monthly limit.
  await assertCanAdd(context.instituteId, "exams", 0)
  const students = await snapshots(context.instituteId, marks.map((mark) => mark.studentId))
  return prisma.$transaction(async (tx) => {
    const exam = await tx.exam.create({
      data: {
        instituteId: context.instituteId, createdById: context.user.id, title, subject,
        conductorName: context.user.name, conductorEmail: context.user.email, instituteName: context.instituteName,
        standard, batch: batch || null, durationMinutes: 0, startsAt: day, endsAt: day,
        shareTokenHash: unusedHash(), status: ExamStatus.PUBLISHED, mode: PAPER, maximumMarks,
      },
    })
    await tx.examAttempt.createMany({ data: attemptRows(exam.id, day, maximumMarks, marks, students) })
    return { id: exam.id, saved: marks.length }
  })
}

/** Teachers reach only the tests they made. */
async function findExam(context: Context, examId: string, paperOnly: boolean) {
  const exam = await prisma.exam.findFirst({ where: { id: examId, instituteId: context.instituteId, ...(paperOnly ? { mode: PAPER } : {}) } })
  if (!exam) fail(404, "Test not found.")
  if (!isManager(context.role) && exam.createdById !== context.user.id) fail(403, "You can only do this for tests you added.")
  return exam
}
type ExamRow = Awaited<ReturnType<typeof findExam>>

const savedMarks = (examId: string) => prisma.examAttempt.findMany({
  where: { examId },
  select: { id: true, studentProfileId: true, studentName: true, rollNumber: true, batch: true, marksObtained: true, maximumMarks: true },
})

async function openTest(context: Context, exam: ExamRow) {
  const [roster, attempts] = await Promise.all([classStudents(context.instituteId, exam.standard || "", exam.batch || "", null), savedMarks(exam.id)])
  const markOf = new Map(attempts.map((attempt) => [attempt.studentProfileId, attempt.marksObtained]))
  const known = new Set(roster.map((student) => student.id))
  const current = new Set(studentsOfSubject(roster, exam.subject).map((student) => student.id))
  return {
    test: { id: exam.id, title: exam.title, subject: exam.subject, standard: exam.standard, batch: exam.batch || "", date: dayString(exam.startsAt), maximumMarks: exam.maximumMarks },
    students: [
      ...roster.filter((student) => current.has(student.id) || markOf.has(student.id))
        .map(({ id, name, rollNumber, batch }) => ({ id, name, rollNumber, batch, marks: markOf.get(id) ?? null })),
      // Left the class or the institute since the test: their marks stay.
      ...attempts.flatMap((attempt) => attempt.studentProfileId && !known.has(attempt.studentProfileId)
        ? [{ id: attempt.studentProfileId, name: attempt.studentName, rollNumber: attempt.rollNumber || null, batch: attempt.batch, marks: attempt.marksObtained, left: true }]
        : []),
    ],
  }
}

async function updateTest(context: Context, exam: ExamRow, body: JsonRecord) {
  const { title, day, maximumMarks } = testDetails(body)
  const [roster, attempts] = await Promise.all([classStudents(context.instituteId, exam.standard || "", exam.batch || "", null), savedMarks(exam.id)])
  const before = new Map(attempts.flatMap((attempt) => attempt.studentProfileId ? [[attempt.studentProfileId, attempt] as const] : []))
  const marks = markList(body.marks, maximumMarks, new Set([...roster.map((student) => student.id), ...before.keys()]))
  // A changed mark is written as a new row, so its result can be sent to the family again.
  const changed = marks.filter(({ studentId, marks: value }) => {
    const old = before.get(studentId)
    return !old || old.marksObtained !== value || old.maximumMarks !== maximumMarks
  })
  const unchanged = new Set(marks.filter((mark) => !changed.includes(mark)).map((mark) => mark.studentId))
  const replaced = [...before].filter(([studentId]) => !unchanged.has(studentId)).map(([, attempt]) => attempt.id)
  const students = await snapshots(context.instituteId, changed.map((mark) => mark.studentId))
  if (changed.some((mark) => !students.has(mark.studentId))) fail(400, "A student in this list was deleted. Reload and try again.")
  await prisma.$transaction(async (tx) => {
    if (replaced.length) await tx.examAttempt.deleteMany({ where: { examId: exam.id, id: { in: replaced } } })
    if (changed.length) await tx.examAttempt.createMany({ data: attemptRows(exam.id, day, maximumMarks, changed, students) })
    if (day.getTime() !== exam.startsAt.getTime()) {
      await tx.examAttempt.updateMany({ where: { examId: exam.id }, data: { startedAt: day, deadlineAt: day, submittedAt: day } })
    }
    await tx.exam.update({ where: { id: exam.id }, data: { title, startsAt: day, endsAt: day, maximumMarks } })
  })
  return { id: exam.id, saved: marks.length }
}

/** Tells students and parents that a result is ready, once per result. The marks are left out because a locked phone would show them. */
async function notifyResults(context: Context, exam: ExamRow) {
  const attempts = (await prisma.examAttempt.findMany({
    where: { examId: exam.id, status: AttemptStatus.SUBMITTED },
    select: { id: true, studentProfileId: true, resultPushedAt: true },
  })).filter((attempt) => attempt.studentProfileId && !attempt.resultPushedAt)
  const students = attempts.length
    ? await prisma.studentProfile.findMany({ where: { instituteId: context.instituteId, isActive: true, id: { in: [...new Set(attempts.map((attempt) => attempt.studentProfileId!))] } }, select: { id: true, name: true } })
    : []
  const { reached } = await sendPush(students.map((student) => ({
    to: familyKeys([student]), instituteId: context.instituteId, title: context.instituteName,
    body: `${student.name}'s result for ${exam.title} (${exam.subject}) is ready. Tap to see it.`,
    url: "?tab=results", tag: `result-${exam.id}-${student.id}`,
  })))
  const told = new Set(students.filter(({ id }) => reached.has(studentKey(id)) || reached.has(parentKey(id))).map((student) => student.id))
  const sent = attempts.filter((attempt) => told.has(attempt.studentProfileId!)).map((attempt) => attempt.id)
  if (sent.length) await prisma.examAttempt.updateMany({ where: { id: { in: sent } }, data: { resultPushedAt: new Date() } })
  return { told: told.size, notReached: students.length - told.size }
}

export async function dispatchPaperTestsRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const paper = /^\/institutes\/([a-f\d]{24})\/paper-tests(?:\/(options|students|[a-f\d]{24}))?$/.exec(path)
  const notify = /^\/institutes\/([a-f\d]{24})\/exams\/([a-f\d]{24})\/notify-results$/.exec(path)
  const instituteId = paper?.[1] ?? notify?.[1]
  if (!instituteId) return null
  const method = request.method.toUpperCase()
  const context = await loadContext(request, instituteId, "tests")
  if (context.role === MembershipRole.VIEWER) fail(403, "Your account can only view results.")

  if (notify) {
    if (method !== "POST") fail(405, "Method not allowed.")
    return ok(await notifyResults(context, await findExam(context, notify[2], false)))
  }
  const section = paper![2]
  if (!section && method === "POST") return ok(await createTest(context, body), 201)
  if (section === "options" && method === "GET") {
    const { canManage, today, classes } = await options(context)
    return ok({ canManage, today, classes })
  }
  if (section === "students" && method === "GET") return ok(await classList(context, new URL(request.url, "http://localhost").searchParams))
  if (section && section !== "options" && section !== "students") {
    const exam = await findExam(context, section, true)
    if (method === "GET") return ok(await openTest(context, exam))
    if (method === "PUT") return ok(await updateTest(context, exam, body))
    if (method === "DELETE") {
      await prisma.$transaction([prisma.examAttempt.deleteMany({ where: { examId: exam.id } }), prisma.exam.delete({ where: { id: exam.id } })])
      return ok({ ok: true })
    }
  }
  fail(405, "This paper test action is not supported.")
}
