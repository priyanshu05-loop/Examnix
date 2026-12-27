import { createHash } from "node:crypto"
import { get } from "@vercel/blob"
import { AttemptStatus, ExamStatus, StudyMaterialStatus } from "../generated/prisma/index.js"
import type { Prisma } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { getEnv } from "./core.js"
import {
  createStudentPortalSession,
  currentStudent,
  requireRunning,
  hashOpaqueToken,
  revokeStudentPortalSession,
  studentSessionCookie,
} from "./platformAuth.js"
import type { PlatformRequest } from "./platform.js"
import { studentAttendanceSummary } from "./attendance.js"
import { startStudentAttempt, studentExam } from "./centralExams.js"
import { studentFeeSummary } from "./fees.js"

type JsonRecord = Record<string, unknown>
type PortalResponse = {
  status: number
  headers?: Record<string, string>
  json?: unknown
  body?: Buffer
}
type PerformanceSummary = {
  name: string
  questionCount: number
  marksObtained: number
  maximumMarks: number
  percentage: number
  correctCount: number
  incorrectCount: number
  unattemptedCount: number
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function objectBody(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "A JSON object is required.")
  return value as JsonRecord
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") fail(400, `${label} is required.`)
  const text = value.trim()
  if (!text || text.length > maxLength) fail(400, `${label} must be between 1 and ${maxLength} characters.`)
  return text
}

function studentCode(value: unknown): string {
  const code = requiredText(value, "Student access code", 100).toUpperCase()
  if (!/^EX-[A-F\d]{32}$/.test(code)) fail(403, "The student access code is invalid, expired, revoked or inactive.")
  return code
}

function requestAddress(headers: PlatformRequest["headers"]): string {
  const forwarded = headers["x-forwarded-for"]
  const address = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0]
  return address?.trim() || "unknown"
}

/** Allows `max` tries in 15 minutes from one internet address, counted separately for each kind. */
export async function enforceRateLimit(headers: PlatformRequest["headers"], kind: string, max: number, message: string): Promise<void> {
  const now = new Date()
  const id = createHash("sha256").update(`${kind}:${requestAddress(headers)}`).digest("hex")
  const windowMs = 15 * 60 * 1000
  const existing = await prisma.studentLoginThrottle.findUnique({ where: { id } })
  if (existing?.blockedUntil && existing.blockedUntil > now) fail(429, message)
  if (!existing) {
    try {
      await prisma.studentLoginThrottle.create({
        data: { id, windowStartedAt: now, attempts: 1 },
      })
      return
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error
    }
  }

  const current = await prisma.studentLoginThrottle.findUnique({ where: { id } })
  if (!current) fail(503, "This is temporarily unavailable. Please try again.")
  if (now.getTime() - current.windowStartedAt.getTime() >= windowMs) {
    await prisma.studentLoginThrottle.update({
      where: { id },
      data: { windowStartedAt: now, attempts: 1, blockedUntil: null },
    })
    return
  }
  const updated = await prisma.studentLoginThrottle.update({
    where: { id },
    data: { attempts: { increment: 1 } },
  })
  if (updated.attempts > max) {
    await prisma.studentLoginThrottle.update({
      where: { id },
      data: { blockedUntil: new Date(now.getTime() + windowMs) },
    })
    fail(429, message)
  }
}

export async function enforceStudentCodeRateLimit(headers: PlatformRequest["headers"]): Promise<void> {
  await enforceRateLimit(headers, "student-code", 60, "Too many student code attempts. Please wait before trying again.")
}

export async function resetStudentCodeRateLimit(headers: PlatformRequest["headers"]): Promise<void> {
  const id = createHash("sha256").update(`student-code:${requestAddress(headers)}`).digest("hex")
  await prisma.studentLoginThrottle.updateMany({
    where: { id },
    data: { windowStartedAt: new Date(), attempts: 0, blockedUntil: null },
  })
}

async function authenticatedStudent(headers: PlatformRequest["headers"]) {
  const student = await currentStudent(headers)
  if (!student) fail(401, "Enter your student access code to continue.")
  return student
}

function publicStudent(student: Awaited<ReturnType<typeof currentStudent>>) {
  if (!student) return null
  return {
    id: student.id,
    name: student.name,
    standard: student.standard,
    batch: student.batch,
    academicYear: student.academicYear,
    subjects: student.subjects,
    rollNumber: student.rollNumber,
    accessCodeMasked: student.accessCodeLastFour ? `EX-••••${student.accessCodeLastFour}` : "EX-••••••••",
    institute: student.institute,
  }
}

type Student = NonNullable<Awaited<ReturnType<typeof currentStudent>>>

/** Published tests for this student's class, batch and subjects. */
function examWhereForStudent(student: Student): Prisma.ExamWhereInput {
  return {
    instituteId: student.instituteId,
    status: ExamStatus.PUBLISHED,
    AND: [
      { OR: [{ standard: null }, { standard: { equals: student.standard, mode: "insensitive" } }] },
      { OR: [{ batch: null }, ...(student.batch ? [{ batch: { equals: student.batch, mode: "insensitive" as const } }] : [])] },
      ...(student.subjects.length
        ? [{ OR: student.subjects.map((value) => ({ subject: { equals: value, mode: "insensitive" as const } })) }]
        : []),
    ],
  }
}

/** Online tests this student can start or continue right now. */
async function liveExams(student: Student) {
  const now = new Date()
  const exams = (await prisma.exam.findMany({
    where: { ...examWhereForStudent(student), startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: { endsAt: "asc" },
    take: 50,
    select: { id: true, title: true, subject: true, startsAt: true, endsAt: true, durationMinutes: true, maxAttempts: true, mode: true, paperBlobPath: true },
  })).filter((exam) => exam.mode !== "PAPER" && exam.paperBlobPath)
  if (!exams.length) return []
  const attempts = await prisma.examAttempt.findMany({
    where: { studentProfileId: student.id, examId: { in: exams.map((exam) => exam.id) } },
    select: { examId: true, status: true, deadlineAt: true },
  })
  return exams.flatMap(({ mode: _mode, paperBlobPath: _paper, maxAttempts, ...exam }) => {
    const mine = attempts.filter((attempt) => attempt.examId === exam.id)
    const running = mine.some((attempt) => attempt.status === AttemptStatus.IN_PROGRESS && attempt.deadlineAt > now)
    return running || mine.length < maxAttempts ? [{ ...exam, running }] : []
  })
}

function materialWhereForStudent(student: NonNullable<Awaited<ReturnType<typeof currentStudent>>>) {
  const now = new Date()
  const where: Prisma.StudyMaterialWhereInput = {
    instituteId: student.instituteId,
    standard: { equals: student.standard, mode: "insensitive" },
    status: StudyMaterialStatus.PUBLISHED,
    AND: [
      {
        OR: [
          { batch: null },
          ...(student.batch ? [{ batch: { equals: student.batch, mode: "insensitive" as const } }] : []),
        ],
      },
      {
        OR: [
          { scheduledAt: null },
          { scheduledAt: { lte: now } },
        ],
      },
      ...(student.academicYear
        ? [{ OR: [{ academicYear: null }, { academicYear: { equals: student.academicYear, mode: "insensitive" as const } }] }]
        : []),
      ...(student.subjects.length
        ? [{ OR: student.subjects.map((value) => ({ subject: { equals: value, mode: "insensitive" as const } })) }]
        : []),
    ],
  }
  return where
}

function resultPerformance(
  paper: Awaited<ReturnType<typeof readStudentPaper>>,
  resultDetails: unknown,
  fallbackSubject: string,
): { subjectPerformance: PerformanceSummary[]; sectionPerformance: PerformanceSummary[] } {
  const detailByQuestionId = new Map<string, { attempted: boolean; correct: boolean; marksAwarded: number }>()
  if (Array.isArray(resultDetails)) {
    for (const value of resultDetails) {
      if (!value || typeof value !== "object") continue
      const item = value as Record<string, unknown>
      if (typeof item.questionId === "string" &&
          typeof item.attempted === "boolean" &&
          typeof item.correct === "boolean" &&
          typeof item.marksAwarded === "number") {
        detailByQuestionId.set(item.questionId, {
          attempted: item.attempted,
          correct: item.correct,
          marksAwarded: item.marksAwarded,
        })
      }
    }
  }

  const sectionByQuestionId = new Map<string, { name: string; subject: string | null }>()
  for (const section of paper.sections) {
    for (const questionId of section.questionIds || []) {
      sectionByQuestionId.set(questionId, { name: section.name, subject: section.subject || null })
    }
  }
  const subjectGroups = new Map<string, PerformanceSummary>()
  const sectionGroups = new Map<string, PerformanceSummary>()
  const add = (
    groups: Map<string, PerformanceSummary>,
    name: string,
    question: (typeof paper.questions)[number],
    detail: { attempted: boolean; correct: boolean; marksAwarded: number },
  ) => {
    const summary = groups.get(name) || {
      name,
      questionCount: 0,
      marksObtained: 0,
      maximumMarks: 0,
      percentage: 0,
      correctCount: 0,
      incorrectCount: 0,
      unattemptedCount: 0,
    }
    summary.questionCount++
    summary.marksObtained += detail.marksAwarded
    summary.maximumMarks += question.marks
    if (!detail.attempted) summary.unattemptedCount++
    else if (detail.correct) summary.correctCount++
    else summary.incorrectCount++
    summary.percentage = summary.maximumMarks
      ? Math.round(summary.marksObtained / summary.maximumMarks * 10000) / 100
      : 0
    groups.set(name, summary)
  }

  for (const question of paper.questions) {
    const detail = detailByQuestionId.get(question.id)
    if (!detail) continue
    const section = sectionByQuestionId.get(question.id)
    add(subjectGroups, question.subject || section?.subject || fallbackSubject, question, detail)
    const sectionName = question.section || section?.name
    if (sectionName) add(sectionGroups, sectionName, question, detail)
  }
  return {
    subjectPerformance: [...subjectGroups.values()],
    sectionPerformance: [...sectionGroups.values()],
  }
}

async function readStudentPaper(blobPath: string) {
  const token = getEnv("BLOB_READ_WRITE_TOKEN").trim()
  if (!token || /^https?:\/\//i.test(token)) fail(503, "Private exam storage is not configured.")
  try {
    const blob = await get(blobPath, { token, access: "private" })
    if (!blob || blob.statusCode !== 200) fail(404, "The published exam paper could not be found.")
    const value: unknown = await new Response(blob.stream).json()
    if (!value || typeof value !== "object") fail(502, "The published exam paper could not be loaded.")
    const paper = value as { questions?: unknown; sections?: unknown }
    if (!Array.isArray(paper.questions) || !paper.questions.every((question) =>
      !!question && typeof question === "object" &&
      typeof (question as Record<string, unknown>).id === "string" &&
      typeof (question as Record<string, unknown>).marks === "number" &&
      ((question as Record<string, unknown>).subject == null || typeof (question as Record<string, unknown>).subject === "string") &&
      ((question as Record<string, unknown>).section == null || typeof (question as Record<string, unknown>).section === "string")) ||
      (paper.sections != null && !Array.isArray(paper.sections))) {
      fail(502, "The published exam paper could not be loaded.")
    }
    const sections = Array.isArray(paper.sections) ? paper.sections : []
    if (!sections.every((section) =>
        !!section && typeof section === "object" && typeof (section as Record<string, unknown>).name === "string")) {
      fail(502, "The published exam paper could not be loaded.")
    }
    return {
      questions: paper.questions as { id: string; subject: string | null; section: string | null; marks: number }[],
      sections: sections as { name: string; subject?: string | null; questionIds?: string[] }[],
    }
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error
    console.error("Could not read the student result paper from private storage.", error)
    fail(502, "Could not load the published exam paper.")
  }
}

async function studentNotes(
  student: NonNullable<Awaited<ReturnType<typeof currentStudent>>>,
  params: URLSearchParams,
  limit: number,
) {
  const where = materialWhereForStudent(student)
  const and: Prisma.StudyMaterialWhereInput[] = [...(where.AND as Prisma.StudyMaterialWhereInput[])]
  const subject = params.get("subject")?.trim()
  const category = params.get("category")?.trim()
  const search = params.get("search")?.trim().slice(0, 100)
  const year = params.get("year")?.trim()
  const cursor = params.get("cursor")
  if (subject) and.push({ subject: { equals: subject, mode: "insensitive" } })
  if (category) and.push({ category })
  if (year) {
    if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2200) fail(400, "Invalid PYQ year filter.")
    and.push({ pyqYear: Number(year) })
  }
  if (search) and.push({
    OR: [
      { title: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
      { subject: { contains: search, mode: "insensitive" } },
      { chapter: { contains: search, mode: "insensitive" } },
      { tags: { has: search } },
    ],
  })
  where.AND = and
  if (cursor && !/^[a-f\d]{24}$/i.test(cursor)) fail(400, "Invalid study material cursor.")

  const items = await prisma.studyMaterial.findMany({
    where,
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      title: true,
      description: true,
      subject: true,
      standard: true,
      batch: true,
      category: true,
      academicYear: true,
      pyqYear: true,
      chapter: true,
      tags: true,
      fileSize: true,
      allowDownload: true,
      publishedAt: true,
      createdAt: true,
      teacher: { select: { name: true } },
    },
  })
  const hasMore = items.length > limit
  const notes = items.slice(0, limit).map((item) => ({
    ...item,
    fileType: "application/pdf",
    fileUrl: `/student/notes/${encodeURIComponent(item.id)}/file`,
  }))
  return { notes, nextCursor: hasMore ? notes[notes.length - 1]?.id ?? null : null }
}

async function downloadStudentNote(
  student: NonNullable<Awaited<ReturnType<typeof currentStudent>>>,
  noteId: string,
  download: boolean,
): Promise<PortalResponse> {
  if (!/^[a-f\d]{24}$/i.test(noteId)) fail(404, "Study material not found.")
  const note = await prisma.studyMaterial.findFirst({
    where: { id: noteId, ...materialWhereForStudent(student) },
    select: { id: true, title: true, storageKey: true, fileSize: true, allowDownload: true },
  })
  if (!note) fail(404, "Study material not found.")
  if (download && !note.allowDownload) fail(403, "Downloading this study material is not permitted.")
  try {
    const blob = await get(note.storageKey, {
      token: getEnv("BLOB_READ_WRITE_TOKEN"),
      access: "private",
    })
    if (!blob || blob.statusCode !== 200) fail(404, "Study material file not found.")
    const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer())
    const safeTitle = note.title.replace(/[^a-z\d_-]+/gi, "-").replace(/^-|-$/g, "").slice(0, 80) || "study-material"
    return {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/pdf",
        "Content-Length": String(bytes.length),
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeTitle}.pdf"`,
        "X-Content-Type-Options": "nosniff",
      },
      body: bytes,
    }
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error
    console.error("Could not retrieve a student study material.", error)
    fail(502, "Study material could not be loaded.")
  }
}

export async function dispatchStudentPortalRequest(
  request: PlatformRequest,
  path: string,
  bodyValue: unknown,
): Promise<PortalResponse | null> {
  const method = request.method.toUpperCase()
  const body = method === "GET" ? {} : objectBody(bodyValue)

  if (path === "/student/verify-code" && method === "POST") {
    await enforceStudentCodeRateLimit(request.headers)
    const code = studentCode(body.accessCode)
    const profile = await prisma.studentProfile.findUnique({
      where: { accessCodeHash: hashOpaqueToken(code) },
      select: {
        id: true,
        instituteId: true,
        accessCodeLastFour: true,
        accessCodeExpiresAt: true,
        accessCodeRevokedAt: true,
        isActive: true,
      },
    })
    const now = new Date()
    if (!profile || !profile.isActive || profile.accessCodeRevokedAt ||
        (profile.accessCodeExpiresAt && profile.accessCodeExpiresAt <= now)) {
      fail(403, "The student access code is invalid, expired, revoked or inactive.")
    }
    await requireRunning(profile.instituteId)
    await resetStudentCodeRateLimit(request.headers)
    await prisma.studentProfile.update({
      where: { id: profile.id },
      data: { lastAccessedAt: now },
    })
    const session = await createStudentPortalSession(profile.id)
    const student = await currentStudent({
      ...request.headers,
      cookie: studentSessionCookie(session.token, session.maxAge).split(";")[0],
    })
    if (!student) fail(500, "Could not establish a student session.")
    return {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": studentSessionCookie(session.token, session.maxAge),
      },
      json: { student: publicStudent(student) },
    }
  }

  if (path === "/student/logout" && method === "POST") {
    await revokeStudentPortalSession(request.headers)
    return {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": studentSessionCookie("", 0),
      },
      json: { ok: true },
    }
  }

  if (path === "/student/me" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { student: publicStudent(student) } }
  }

  if (path === "/student/attendance" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: await studentAttendanceSummary(student.instituteId, student.id) }
  }

  const testMatch = /^\/student\/exams\/([a-f\d]{24})(\/attempts)?$/.exec(path)
  if (testMatch && (testMatch[2] ? method === "POST" : method === "GET")) {
    const student = await authenticatedStudent(request.headers)
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: testMatch[2] ? await startStudentAttempt(testMatch[1], student, body) : await studentExam(testMatch[1], student),
    }
  }

  if (path === "/student/fees" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    if (student.institute.showFeesToStudents === false) fail(403, "Your institute has not turned on fees here. Please ask at the office.")
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { fees: await studentFeeSummary(student.instituteId, student.id) } }
  }

  if (path === "/student/dashboard" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const now = new Date()
    const attempts = await prisma.examAttempt.findMany({
      where: {
        studentProfileId: student.id,
        status: AttemptStatus.SUBMITTED,
        exam: { is: { instituteId: student.instituteId } },
      },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      take: 10,
      select: {
        id: true,
        submittedAt: true,
        marksObtained: true,
        maximumMarks: true,
        percentage: true,
        correctCount: true,
        incorrectCount: true,
        unattemptedCount: true,
        exam: { select: { id: true, title: true, subject: true, durationMinutes: true } },
      },
    })
    const allScores = await prisma.examAttempt.findMany({
      where: {
        studentProfileId: student.id,
        status: AttemptStatus.SUBMITTED,
        exam: { is: { instituteId: student.instituteId } },
      },
      select: { examId: true, percentage: true },
    })
    const upcomingExams = await prisma.exam.findMany({
      where: { ...examWhereForStudent(student), startsAt: { gt: now } },
      orderBy: { startsAt: "asc" },
      take: 5,
      select: { id: true, title: true, subject: true, startsAt: true, endsAt: true },
    })
    const notesResult = await studentNotes(student, new URL(request.url, "http://localhost").searchParams, 5)
    const scores = allScores.map((attempt) => attempt.percentage).filter((score): score is number => score !== null)
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: {
        student: publicStudent(student),
        totalTestsAttempted: new Set(allScores.map((attempt) => attempt.examId)).size,
        totalResults: allScores.length,
        averageScore: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length * 100) / 100 : 0,
        highestScore: scores.length ? Math.max(...scores) : 0,
        recentResults: attempts,
        liveExams: await liveExams(student),
        upcomingExams,
        recentNotes: notesResult.notes,
      },
    }
  }

  if (path === "/student/results" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const params = new URL(request.url, "http://localhost").searchParams
    const rawLimit = Number(params.get("limit") || 20)
    const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20
    const cursor = params.get("cursor")
    if (cursor && !/^[a-f\d]{24}$/i.test(cursor)) fail(400, "Invalid result cursor.")
    const attempts = await prisma.examAttempt.findMany({
      where: {
        studentProfileId: student.id,
        status: AttemptStatus.SUBMITTED,
        exam: { is: { instituteId: student.instituteId } },
      },
      orderBy: { submittedAt: "desc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        attemptNumber: true,
        submittedAt: true,
        marksObtained: true,
        maximumMarks: true,
        percentage: true,
        accuracy: true,
        correctCount: true,
        incorrectCount: true,
        unattemptedCount: true,
        exam: { select: { id: true, title: true, subject: true, durationMinutes: true } },
      },
    })
    const hasMore = attempts.length > limit
    const results = attempts.slice(0, limit)
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: { results, nextCursor: hasMore ? results[results.length - 1]?.id ?? null : null },
    }
  }

  const resultMatch = /^\/student\/results\/([a-f\d]{24})$/.exec(path)
  if (resultMatch && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const attempt = await prisma.examAttempt.findFirst({
      where: {
        id: resultMatch[1],
        studentProfileId: student.id,
        status: AttemptStatus.SUBMITTED,
        exam: { is: { instituteId: student.instituteId } },
      },
      select: {
        id: true,
        attemptNumber: true,
        startedAt: true,
        deadlineAt: true,
        submittedAt: true,
        marksObtained: true,
        maximumMarks: true,
        percentage: true,
        accuracy: true,
        correctCount: true,
        incorrectCount: true,
        unattemptedCount: true,
        resultDetails: true,
        timeSpent: true,
        exam: { select: { id: true, title: true, subject: true, durationMinutes: true, paperBlobPath: true } },
      },
    })
    if (!attempt) fail(404, "Published result not found.")
    const { paperBlobPath, ...exam } = attempt.exam
    let performance = { subjectPerformance: [] as PerformanceSummary[], sectionPerformance: [] as PerformanceSummary[] }
    let performanceUnavailable = !paperBlobPath
    if (paperBlobPath) {
      try {
        performance = resultPerformance(await readStudentPaper(paperBlobPath), attempt.resultDetails, exam.subject)
      } catch (error) {
        console.error("Could not calculate the student's result breakdown.", error)
        performanceUnavailable = true
      }
    }
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: { result: { ...attempt, exam, ...performance, performanceUnavailable } },
    }
  }

  if (path === "/student/test-history" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const params = new URL(request.url, "http://localhost").searchParams
    const subject = params.get("subject")?.trim()
    const title = params.get("title")?.trim().slice(0, 100)
    const from = params.get("from")
    const to = params.get("to")
    const rawLimit = Number(params.get("limit") || 50)
    const limit = Number.isInteger(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 50
    const cursor = params.get("cursor")
    if (cursor && !/^[a-f\d]{24}$/i.test(cursor)) fail(400, "Invalid test history cursor.")
    const fromDate = from ? new Date(from) : null
    const toDate = to ? new Date(to) : null
    if ((fromDate && !Number.isFinite(fromDate.getTime())) || (toDate && !Number.isFinite(toDate.getTime()))) {
      fail(400, "Test history date filters must be valid dates.")
    }
    if (fromDate && toDate && fromDate > toDate) fail(400, "The start date must be before the end date.")
    const attempts = await prisma.examAttempt.findMany({
      where: {
        studentProfileId: student.id,
        exam: {
          is: {
            instituteId: student.instituteId,
            ...(subject ? { subject: { contains: subject, mode: "insensitive" } } : {}),
            ...(title ? { title: { contains: title, mode: "insensitive" } } : {}),
          },
        },
        ...(from || to ? {
          startedAt: {
            ...(fromDate ? { gte: fromDate } : {}),
            ...(toDate ? { lte: toDate } : {}),
          },
        } : {}),
      },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        status: true,
        startedAt: true,
        submittedAt: true,
        marksObtained: true,
        maximumMarks: true,
        percentage: true,
        correctCount: true,
        exam: { select: { id: true, title: true, subject: true, standard: true, startsAt: true } },
      },
    })
    const hasMore = attempts.length > limit
    const page = attempts.slice(0, limit)
    const upcomingExams = await prisma.exam.findMany({
      where: { ...examWhereForStudent(student), startsAt: { gt: new Date() } },
      orderBy: { startsAt: "asc" },
      take: 100,
      select: { id: true, title: true, subject: true, startsAt: true, endsAt: true, standard: true, batch: true },
    })
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: {
        attempts: page,
        nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
        liveExams: await liveExams(student),
        upcomingExams,
      },
    }
  }

  if (path === "/student/notes" && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const params = new URL(request.url, "http://localhost").searchParams
    const rawLimit = Number(params.get("limit") || 20)
    const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: await studentNotes(student, params, limit),
    }
  }

  const noteFileMatch = /^\/student\/notes\/([a-f\d]{24})\/file$/.exec(path)
  if (noteFileMatch && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const download = new URL(request.url, "http://localhost").searchParams.get("download") === "1"
    return await downloadStudentNote(student, noteFileMatch[1], download)
  }

  const noteMatch = /^\/student\/notes\/([a-f\d]{24})$/.exec(path)
  if (noteMatch && method === "GET") {
    const student = await authenticatedStudent(request.headers)
    const note = await prisma.studyMaterial.findFirst({
      where: { id: noteMatch[1], ...materialWhereForStudent(student) },
      select: {
        id: true,
        title: true,
        description: true,
        subject: true,
        standard: true,
        batch: true,
        category: true,
        academicYear: true,
        pyqYear: true,
        chapter: true,
        tags: true,
        fileSize: true,
        allowDownload: true,
        publishedAt: true,
        createdAt: true,
        teacher: { select: { name: true } },
      },
    })
    if (!note) fail(404, "Study material not found.")
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: { note: { ...note, fileUrl: `/student/notes/${encodeURIComponent(note.id)}/file` } },
    }
  }

  return null
}
