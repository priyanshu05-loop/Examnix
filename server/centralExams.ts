import { createHmac, randomBytes } from "node:crypto"
import { get, put } from "@vercel/blob"
import { AttemptStatus, ExamStatus, MembershipRole, Prisma } from "../generated/prisma/index.js"
import type { UniversalPaper, UniversalQuestion } from "../src/types/index.js"
import { captureExamQuestions } from "./questionBank.js"
import { getEnv } from "./core.js"
import { hashOpaqueToken, requireMembership, requireRunning, requireUser, type PlatformUser } from "./platformAuth.js"
import { requireTeacherPermission } from "./teacherPermissions.js"
import { familyKeys, forgetPushOwners, parentKey, sendPush, studentKey } from "./push.js"
import { studentsOfSubject } from "./paperTests.js"
import { prisma } from "./db.js"
import { assertCanAdd } from "./plans.js"
import { createStudentRecord } from "./people.js"
import { setStudentFeesActive } from "./fees.js"
import { enforceStudentCodeRateLimit, resetStudentCodeRateLimit } from "./studentPortal.js"
import type { PlatformRequest } from "./platform.js"

type JsonRecord = Record<string, unknown>

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function bodyObject(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "A JSON object is required.")
  return value as JsonRecord
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") fail(400, `${label} is required.`)
  const text = value.trim()
  if (!text || text.length > maxLength) fail(400, `${label} must be between 1 and ${maxLength} characters.`)
  return text
}

function optionalText(value: unknown, label: string, maxLength: number): string | null {
  if (value == null || value === "") return null
  if (typeof value !== "string" || value.trim().length > maxLength) fail(400, `${label} is too long.`)
  return value.trim() || null
}

function studentSubjects(value: unknown): string[] {
  if (value == null || value === "") return []
  const values = typeof value === "string" ? value.split(",") : value
  if (!Array.isArray(values) || values.length > 30 ||
      !values.every((subject) => typeof subject === "string" && subject.trim().length <= 100)) {
    fail(400, "Subjects must be a comma-separated list or a list of up to 30 short names.")
  }
  const unique = new Map<string, string>()
  for (const value of values) {
    if (typeof value !== "string") continue
    const subject = value
    const trimmed = subject.trim()
    if (trimmed) unique.set(trimmed.toLowerCase(), trimmed)
  }
  return [...unique.values()]
}

function numberValue(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    fail(400, `${label} must be a whole number between ${min} and ${max}.`)
  }
  return value
}

function parseDate(value: unknown, label: string): Date {
  if (typeof value !== "string" || !value.trim()) fail(400, `${label} is required.`)
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) fail(400, `${label} must be a valid date and time.`)
  return date
}

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function isQuestion(value: unknown): value is UniversalQuestion {
  if (!isRecord(value)) return false
  return typeof value.id === "string" && value.id.length > 0 &&
    typeof value.text === "string" && value.text.length > 0 &&
    typeof value.answer === "string" &&
    typeof value.number === "number" &&
    typeof value.marks === "number" && Number.isFinite(value.marks) && value.marks >= 0 &&
    typeof value.negativeMarks === "number" && Number.isFinite(value.negativeMarks) && value.negativeMarks >= 0 &&
    typeof value.type === "string"
}

function validatedPaper(value: unknown): UniversalPaper {
  if (!isRecord(value) || !isRecord(value.meta) || !Array.isArray(value.questions) || !value.questions.length || value.questions.length > 1000) {
    fail(400, "The published paper is invalid or has no questions.")
  }
  if (typeof value.meta.title !== "string" || !value.meta.title.trim() ||
      typeof value.meta.durationMinutes !== "number" || !Number.isFinite(value.meta.durationMinutes) || value.meta.durationMinutes < 1 ||
      !value.questions.every(isQuestion)) {
    fail(400, "The published paper is missing required question or exam fields.")
  }
  return value as unknown as UniversalPaper
}

function blobCredentials(): { token: string } {
  const token = getEnv("BLOB_READ_WRITE_TOKEN").trim()
  if (!token || /^https?:\/\//i.test(token)) fail(503, "Vercel Blob is not configured for centralized exams.")
  return { token }
}

async function readPaper(blobPath: string): Promise<UniversalPaper> {
  try {
    const blob = await get(blobPath, { ...blobCredentials(), access: "private" })
    if (!blob || blob.statusCode !== 200) fail(404, "The published exam paper could not be found.")
    const parsed: unknown = await new Response(blob.stream).json()
    return validatedPaper(parsed)
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error
    console.error("Could not read the centralized exam paper from Blob.", error)
    fail(502, "Could not load the published exam paper.")
  }
}

function publicPaper(paper: UniversalPaper): UniversalPaper {
  return {
    ...paper,
    questions: paper.questions.map((question) => {
      const { answer: _answer, answers: _answers, explanation: _explanation, ...studentQuestion } = question
      return { ...studentQuestion, answer: "", answers: null }
    }),
  }
}

function attemptBearer(headers: PlatformRequest["headers"]): string {
  const authorization = headers.authorization || ""
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) fail(401, "A valid attempt session is required.")
  const token = authorization.slice(7).trim()
  if (token.length < 32 || token.length > 200) fail(401, "A valid attempt session is required.")
  return token
}

function attemptToken(examId: string, startRequestKey: string): string {
  const secret = getEnv("AUTH_SECRET")
  if (secret.length < 32) fail(503, "AUTH_SECRET must contain at least 32 characters.")
  return createHmac("sha256", secret).update(`attempt:${examId}:${startRequestKey}`).digest("base64url")
}

function isAttempted(question: UniversalQuestion, answer: unknown): boolean {
  return question.type === "msq" ? Array.isArray(answer) && answer.length > 0 : answer != null && answer !== ""
}

function isCorrect(question: UniversalQuestion, answer: unknown): boolean {
  if (question.type === "msq") {
    if (!Array.isArray(answer) || !Array.isArray(question.answers)) return false
    const selected = answer.map(String).sort()
    const expected = question.answers.map(String).sort()
    return selected.length === expected.length && selected.every((item, index) => item === expected[index])
  }
  return isAttempted(question, answer) && String(answer).trim() === question.answer.trim()
}

function validatedAnswers(value: unknown, paper: UniversalPaper): Record<string, string | string[]> {
  if (!isRecord(value)) fail(400, "Answers must be supplied as a question-ID map.")
  const validIds = new Set(paper.questions.map((question) => question.id))
  const answers: Record<string, string | string[]> = {}
  for (const [questionId, answer] of Object.entries(value)) {
    if (!validIds.has(questionId)) fail(400, "An answer references a question that is not in this exam.")
    if (typeof answer === "string" && answer.length <= 4000) {
      answers[questionId] = answer
    } else if (Array.isArray(answer) && answer.length <= 30 && answer.every((item) => typeof item === "string" && item.length <= 200)) {
      answers[questionId] = answer as string[]
    } else {
      fail(400, "An answer has an invalid format or is too long.")
    }
  }
  return answers
}

function validatedTimeSpent(value: unknown, paper: UniversalPaper): Record<string, number> {
  if (!isRecord(value)) fail(400, "Time spent must be supplied as a question-ID map.")
  const validIds = new Set(paper.questions.map((question) => question.id))
  const result: Record<string, number> = {}
  for (const [questionId, seconds] of Object.entries(value)) {
    if (!validIds.has(questionId)) continue
    if (typeof seconds === "number" && Number.isFinite(seconds)) {
      result[questionId] = Math.max(0, Math.min(Math.floor(seconds), paper.meta.durationMinutes * 60))
    }
  }
  return result
}

function grade(paper: UniversalPaper, answers: Record<string, string | string[]>, timeSpent: Record<string, number>) {
  let correctCount = 0
  let incorrectCount = 0
  let unattemptedCount = 0
  let marksObtained = 0
  let maximumMarks = 0
  const details = paper.questions.map((question) => {
    const answer = answers[question.id]
    const attempted = isAttempted(question, answer)
    const correct = attempted && isCorrect(question, answer)
    const marksAwarded = correct ? question.marks : attempted ? -question.negativeMarks : 0
    maximumMarks += question.marks
    marksObtained += marksAwarded
    if (!attempted) unattemptedCount++
    else if (correct) correctCount++
    else incorrectCount++
    return {
      questionId: question.id,
      questionNumber: question.number,
      attempted,
      correct,
      marksAwarded,
      timeSpentSeconds: timeSpent[question.id] || 0,
    }
  })
  const attemptedCount = correctCount + incorrectCount
  return {
    marksObtained,
    maximumMarks,
    percentage: maximumMarks ? Math.round((marksObtained / maximumMarks) * 10000) / 100 : 0,
    accuracy: attemptedCount ? Math.round((correctCount / attemptedCount) * 10000) / 100 : 0,
    correctCount,
    incorrectCount,
    unattemptedCount,
    details,
  }
}

function objectId(value: string): boolean {
  return /^[a-f\d]{24}$/i.test(value)
}

/** Tells the class about a new online test. Returns how many devices got it. The exam is already saved, so nothing here may fail it. */
async function pushNewExam(exam: { id: string; instituteId: string; instituteName: string; title: string; subject: string; standard: string | null; batch: string | null }, startsAt: Date, endsAt: Date, url: string): Promise<number> {
  if (endsAt <= new Date()) return 0
  try {
    const students = await prisma.studentProfile.findMany({
      where: { instituteId: exam.instituteId, isActive: true, ...(exam.standard ? { standard: exam.standard } : {}), ...(exam.batch ? { batch: exam.batch } : {}) },
      select: { id: true, subjects: true },
    })
    const when = (date: Date) => date.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })
    const { devices } = await sendPush([{
      to: familyKeys(studentsOfSubject(students, exam.subject)), instituteId: exam.instituteId, title: exam.instituteName,
      body: `New test: ${exam.title} (${exam.subject}). ${startsAt <= new Date() ? `Open now, until ${when(endsAt)}.` : `Starts ${when(startsAt)}.`}`,
      url, tag: `exam-${exam.id}`,
    }])
    return devices
  } catch (error) {
    console.error("Could not send the new test to phones.", error)
    return 0
  }
}

export async function publishExam(input: {
  instituteId: string
  user: PlatformUser
  body: JsonRecord
}): Promise<JsonRecord> {
  const membership = await requireMembership(input.user.id, input.instituteId, [
    MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR,
  ])
  await requireTeacherPermission(input.user, membership, "tests")
  const title = requiredText(input.body.title, "Exam title", 160)
  const subject = requiredText(input.body.subject, "Subject", 100)
  const conductorEmail = requiredText(input.body.conductorEmail, "Conductor email", 254).toLowerCase()
  if (conductorEmail !== input.user.email) fail(403, "The conductor email must match the verified signed-in account.")
  const conductorName = input.user.name
  const durationMinutes = numberValue(input.body.durationMinutes, "Duration", 1, 600)
  const maxAttempts = numberValue(input.body.maxAttempts, "Maximum attempts", 1, 100)
  const startsAt = parseDate(input.body.startsAt, "Start date")
  const endsAt = parseDate(input.body.endsAt, "End date")
  if (endsAt <= startsAt) fail(400, "The exam end date must be after its start date.")
  const paper = validatedPaper(input.body.paper)
  await assertCanAdd(membership.instituteId, "exams")
  paper.meta.title = title
  paper.meta.durationMinutes = durationMinutes
  paper.meta.totalQuestions = paper.questions.length
  const token = randomBytes(32).toString("base64url")
  const exam = await prisma.exam.create({
    data: {
      instituteId: membership.instituteId,
      createdById: input.user.id,
      title,
      subject,
      conductorName,
      conductorEmail,
      instituteName: membership.institute.name,
      standard: optionalText(input.body.standard, "Standard", 80),
      batch: optionalText(input.body.batch, "Batch", 100),
      durationMinutes,
      startsAt,
      endsAt,
      maxAttempts,
      shareTokenHash: hashOpaqueToken(token),
      status: ExamStatus.DRAFT,
    },
  })
  const blobPath = `central-exams/${membership.instituteId}/${exam.id}/v1.json`
  try {
    const blob = await put(blobPath, JSON.stringify(paper), {
      ...blobCredentials(),
      access: "private",
      addRandomSuffix: false,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    })
    await prisma.exam.update({
      where: { id: exam.id },
      data: { paperBlobPath: blob.pathname, paperHash: hashOpaqueToken(JSON.stringify(paper)), status: ExamStatus.PUBLISHED },
    })
  } catch (error) {
    console.error("Could not publish the centralized exam paper.", error)
    await prisma.exam.update({ where: { id: exam.id }, data: { status: ExamStatus.DRAFT } })
    fail(502, "The exam was saved as a draft, but its paper could not be published.")
  }
  // Keep the gradable questions in the institute's own question bank (never blocks publishing).
  await captureExamQuestions({ instituteId: membership.instituteId, examId: exam.id, paper, subject, standard: exam.standard })
  const url = `/give-exam?exam=${encodeURIComponent(token)}`
  return {
    id: exam.id,
    title,
    subject,
    status: ExamStatus.PUBLISHED,
    startsAt,
    endsAt,
    url,
    devices: input.body.notify === true ? await pushNewExam(exam, startsAt, endsAt, `/give-exam?test=${exam.id}`) : null,
  }
}

const OPEN_EXAM_SELECT = {
  id: true, instituteId: true, title: true, subject: true, standard: true, batch: true, durationMinutes: true,
  startsAt: true, endsAt: true, maxAttempts: true, status: true, paperBlobPath: true,
} as const
type OpenExam = Prisma.ExamGetPayload<{ select: typeof OPEN_EXAM_SELECT }>
type ExamStudent = { id: string; instituteId: string; name: string; standard: string; batch: string | null; rollNumber: string | null }

function examInfo(exam: OpenExam) {
  return {
    id: exam.id, title: exam.title, subject: exam.subject, standard: exam.standard,
    batch: exam.batch, durationMinutes: exam.durationMinutes, startsAt: exam.startsAt,
    endsAt: exam.endsAt, maxAttempts: exam.maxAttempts, status: exam.status,
  }
}

async function examByToken(token: string): Promise<OpenExam> {
  if (token.length < 32 || token.length > 200) fail(404, "This exam link is invalid or unavailable.")
  const exam = await prisma.exam.findUnique({ where: { shareTokenHash: hashOpaqueToken(token) }, select: OPEN_EXAM_SELECT })
  if (!exam || exam.status !== ExamStatus.PUBLISHED || !exam.paperBlobPath) fail(404, "This exam link is invalid or unavailable.")
  return exam
}

/** What anyone with the link may see. Never the questions: they are sent only when a checked student starts. */
export async function getPublicExam(token: string) {
  return { exam: examInfo(await examByToken(token)) }
}

function requireOpen(exam: OpenExam, now: Date): void {
  if (now < exam.startsAt) fail(403, "This exam has not started yet.")
  if (now > exam.endsAt) fail(410, "This exam has ended.")
}

const same = (left: string | null, right: string | null) => (left || "").trim().toLocaleLowerCase() === (right || "").trim().toLocaleLowerCase()

function requireEnrolled(exam: OpenExam, student: ExamStudent): void {
  if (exam.standard && !same(student.standard, exam.standard)) fail(403, "This student is not enrolled in the exam's standard.")
  if (exam.batch && !same(student.batch, exam.batch)) fail(403, "This student is not enrolled in the exam's batch.")
}

function requestKey(value: unknown): string {
  const key = requiredText(value, "Attempt request key", 100)
  if (!/^[\w-]{20,100}$/.test(key)) fail(400, "Attempt request key must be a secure random value.")
  return key
}

/** The student's unfinished attempt with time left, if there is one. */
function runningAttempt(examId: string, studentId: string) {
  return prisma.examAttempt.findFirst({
    where: { examId, studentProfileId: studentId, status: AttemptStatus.IN_PROGRESS, deadlineAt: { gt: new Date() } },
    orderBy: { startedAt: "desc" },
  })
}

/** Starts a test, or carries on with the unfinished one. The caller has already checked who the student is. */
async function beginAttempt(
  exam: OpenExam, student: ExamStudent, startRequestKey: string,
  details: () => { rollNumber: string; batch: string | null; email: string | null },
) {
  const now = new Date()
  requireOpen(exam, now)
  requireEnrolled(exam, student)
  // Read the paper first, so a storage problem never uses up an attempt.
  const paper = publicPaper(await readPaper(exam.paperBlobPath!))
  const reply = (attempt: { id: string; deadlineAt: Date; answers: Prisma.JsonValue; timeSpent: Prisma.JsonValue }, attemptSecret: string) => ({
    attemptId: attempt.id, attemptSecret, deadlineAt: attempt.deadlineAt, answers: attempt.answers, timeSpent: attempt.timeSpent, paper,
    student: { name: student.name, standard: student.standard, rollNumber: student.rollNumber || "", batch: student.batch || "" },
  })
  const repeated = await prisma.examAttempt.findUnique({ where: { examId_startRequestKey: { examId: exam.id, startRequestKey } } })
  if (repeated && repeated.studentProfileId !== student.id) fail(409, "This attempt request key is already in use.")
  const existing = repeated ?? await runningAttempt(exam.id, student.id)
  if (existing) {
    const secret = attemptToken(exam.id, existing.startRequestKey)
    if (existing.attemptSecretHash === hashOpaqueToken(secret)) return reply(existing, secret)
    if (repeated) fail(409, "This attempt request key is already in use.")
  }
  // A paused institute: tests already running can be finished, new ones can't start.
  await requireRunning(student.instituteId)
  const { rollNumber, batch, email } = details()
  const attemptSecret = attemptToken(exam.id, startRequestKey)
  try {
    const attempt = await prisma.$transaction(async (tx) => {
      const count = await tx.examAttempt.count({ where: { examId: exam.id, studentProfileId: student.id } })
      if (count >= exam.maxAttempts) fail(409, "You have used all allowed attempts for this exam.")
      return tx.examAttempt.create({
        data: {
          examId: exam.id,
          studentProfileId: student.id,
          studentName: student.name,
          standard: student.standard,
          rollNumber,
          batch,
          email,
          attemptNumber: count + 1,
          attemptSecretHash: hashOpaqueToken(attemptSecret),
          startRequestKey,
          deadlineAt: new Date(Math.min(now.getTime() + exam.durationMinutes * 60_000, exam.endsAt.getTime())),
        },
      })
    })
    return reply(attempt, attemptSecret)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      fail(409, "This test was just started somewhere else. Open it again to continue.")
    }
    throw error
  }
}

/** Exam link + student access code (no sign-in needed). */
export async function startAttempt(token: string, bodyValue: unknown, headers: PlatformRequest["headers"]) {
  const body = bodyObject(bodyValue)
  const exam = await examByToken(token)
  const now = new Date()
  requireOpen(exam, now)
  const studentCode = requiredText(body.studentCode, "Student access code", 100)
  await enforceStudentCodeRateLimit(headers)
  const profile = await prisma.studentProfile.findUnique({
    where: { accessCodeHash: hashOpaqueToken(studentCode) },
  })
  if (!profile || !profile.isActive || profile.accessCodeRevokedAt ||
      (profile.accessCodeExpiresAt && profile.accessCodeExpiresAt <= now) ||
      profile.instituteId !== exam.instituteId) {
    fail(403, "The student access code is invalid for this institute.")
  }
  await resetStudentCodeRateLimit(headers)
  return await beginAttempt(exam, profile, requestKey(body.startRequestKey), () => {
    const studentName = requiredText(body.name, "Full name", 100)
    const standard = requiredText(body.standard, "Standard", 80)
    const rollNumber = requiredText(body.rollNumber, "Roll number", 80)
    const batch = optionalText(body.batch, "Batch", 100)
    const email = optionalText(body.email, "Email", 254)?.toLowerCase() || null
    if (!same(studentName, profile.name) || !same(standard, profile.standard) || !same(rollNumber, profile.rollNumber)) {
      fail(403, "The registration details do not match the student profile for this access code.")
    }
    if (profile.batch && !same(batch, profile.batch)) fail(403, "The batch does not match the student profile for this access code.")
    return { rollNumber: profile.rollNumber || rollNumber, batch: profile.batch || batch, email: profile.email || email }
  })
}

/** A test of the signed-in student's own institute, class and batch. */
async function examForStudent(examId: string, student: ExamStudent): Promise<OpenExam> {
  const exam = await prisma.exam.findFirst({ where: { id: examId, instituteId: student.instituteId }, select: OPEN_EXAM_SELECT })
  if (!exam || exam.status !== ExamStatus.PUBLISHED || !exam.paperBlobPath) fail(404, "This test is not available.")
  requireEnrolled(exam, student)
  return exam
}

/** The page before the test, for a signed-in student: details and what they can still do, without questions. */
export async function studentExam(examId: string, student: ExamStudent) {
  const exam = await examForStudent(examId, student)
  const [used, running] = await Promise.all([
    prisma.examAttempt.count({ where: { examId: exam.id, studentProfileId: student.id } }),
    runningAttempt(exam.id, student.id),
  ])
  return { exam: examInfo(exam), attemptsLeft: Math.max(0, exam.maxAttempts - used), running: Boolean(running), now: new Date() }
}

/** "Start test" in the student portal: the student session replaces the name and code form. */
export async function startStudentAttempt(examId: string, student: ExamStudent, body: JsonRecord) {
  const exam = await examForStudent(examId, student)
  return await beginAttempt(exam, student, requestKey(body.startRequestKey), () => (
    { rollNumber: student.rollNumber || "", batch: student.batch, email: null }
  ))
}

export async function saveAttemptAnswers(attemptId: string, headers: PlatformRequest["headers"], bodyValue: unknown) {
  if (!objectId(attemptId)) fail(400, "Invalid attempt ID.")
  const tokenHash = hashOpaqueToken(attemptBearer(headers))
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, attemptSecretHash: tokenHash },
    include: { exam: { select: { paperBlobPath: true } } },
  })
  if (!attempt) fail(404, "Attempt not found.")
  if (attempt.status !== AttemptStatus.IN_PROGRESS) fail(409, "This attempt is no longer accepting answers.")
  if (attempt.deadlineAt <= new Date()) fail(410, "The attempt deadline has passed.")
  if (!attempt.exam.paperBlobPath) fail(500, "The published paper reference is missing.")
  const body = bodyObject(bodyValue)
  const paper = await readPaper(attempt.exam.paperBlobPath)
  const answers = validatedAnswers(body.answers, paper)
  const timeSpent = validatedTimeSpent(body.timeSpent, paper)
  const saved = await prisma.examAttempt.updateMany({
    where: { id: attempt.id, attemptSecretHash: tokenHash, status: AttemptStatus.IN_PROGRESS, deadlineAt: { gt: new Date() } },
    data: {
      answers: answers as Prisma.InputJsonObject,
      timeSpent: timeSpent as Prisma.InputJsonObject,
    },
  })
  if (saved.count !== 1) fail(409, "The attempt could not be saved because it has ended.")
  return { saved: true, savedAt: new Date() }
}

export async function submitAttempt(attemptId: string, headers: PlatformRequest["headers"], bodyValue: unknown) {
  if (!objectId(attemptId)) fail(400, "Invalid attempt ID.")
  const tokenHash = hashOpaqueToken(attemptBearer(headers))
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, attemptSecretHash: tokenHash },
    include: { exam: { select: { paperBlobPath: true, endsAt: true } } },
  })
  if (!attempt) fail(404, "Attempt not found.")
  if (attempt.status === AttemptStatus.SUBMITTED) return await attemptResult(attempt.id, tokenHash)
  if (!attempt.exam.paperBlobPath) fail(500, "The published paper reference is missing.")
  const paper = await readPaper(attempt.exam.paperBlobPath)
  const body = bodyObject(bodyValue)
  const now = new Date()
  const pastDeadline = attempt.deadlineAt <= now || attempt.exam.endsAt <= now
  const answers = pastDeadline
    ? validatedAnswers(attempt.answers, paper)
    : validatedAnswers(body.answers ?? attempt.answers, paper)
  const timeSpent = pastDeadline
    ? validatedTimeSpent(attempt.timeSpent, paper)
    : validatedTimeSpent(body.timeSpent ?? attempt.timeSpent, paper)
  const score = grade(paper, answers, timeSpent)
  const submissionIdempotencyKey = optionalText(body.idempotencyKey, "Idempotency key", 100)
  const submissionReason = pastDeadline ? "time_expired" : optionalText(body.reason, "Submission reason", 40) || "manual"
  const updated = await prisma.examAttempt.updateMany({
    where: { id: attempt.id, attemptSecretHash: tokenHash, status: AttemptStatus.IN_PROGRESS },
    data: {
      answers: answers as Prisma.InputJsonObject,
      timeSpent: timeSpent as Prisma.InputJsonObject,
      status: AttemptStatus.SUBMITTED,
      submittedAt: now,
      submissionIdempotencyKey,
      submissionReason,
      marksObtained: score.marksObtained,
      maximumMarks: score.maximumMarks,
      percentage: score.percentage,
      accuracy: score.accuracy,
      correctCount: score.correctCount,
      incorrectCount: score.incorrectCount,
      unattemptedCount: score.unattemptedCount,
      resultDetails: score.details as unknown as Prisma.InputJsonArray,
    },
  })
  if (updated.count !== 1) return await attemptResult(attempt.id, tokenHash)
  return await attemptResult(attempt.id, tokenHash)
}

export async function attemptResult(attemptId: string, tokenHash: string) {
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, attemptSecretHash: tokenHash },
    include: { exam: { select: { title: true, subject: true, paperBlobPath: true } } },
  })
  if (!attempt) fail(404, "Attempt not found.")
  if (attempt.status !== AttemptStatus.SUBMITTED) fail(409, "This attempt has not been submitted.")
  if (!attempt.exam.paperBlobPath) fail(500, "The published paper reference is missing.")
  return {
    attempt: {
      id: attempt.id,
      studentName: attempt.studentName,
      standard: attempt.standard,
      rollNumber: attempt.rollNumber,
      batch: attempt.batch,
      submittedAt: attempt.submittedAt,
      status: attempt.status,
      marksObtained: attempt.marksObtained,
      maximumMarks: attempt.maximumMarks,
      percentage: attempt.percentage,
      accuracy: attempt.accuracy,
      correctCount: attempt.correctCount,
      incorrectCount: attempt.incorrectCount,
      unattemptedCount: attempt.unattemptedCount,
      timeSpent: attempt.timeSpent,
      resultDetails: attempt.resultDetails,
    },
    exam: attempt.exam,
    paper: await readPaper(attempt.exam.paperBlobPath),
    answers: attempt.answers,
  }
}

export async function attemptState(attemptId: string, headers: PlatformRequest["headers"]) {
  if (!objectId(attemptId)) fail(400, "Invalid attempt ID.")
  const tokenHash = hashOpaqueToken(attemptBearer(headers))
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, attemptSecretHash: tokenHash },
    include: { exam: { select: { title: true, subject: true, paperBlobPath: true } } },
  })
  if (!attempt) fail(404, "Attempt not found.")
  if (attempt.status === AttemptStatus.SUBMITTED) return await attemptResult(attempt.id, tokenHash)
  if (attempt.status !== AttemptStatus.IN_PROGRESS) fail(410, "This attempt is no longer available.")
  if (attempt.deadlineAt <= new Date()) {
    return await submitAttempt(attempt.id, headers, { reason: "time_expired" })
  }
  if (!attempt.exam.paperBlobPath) fail(500, "The published paper reference is missing.")
  return {
    attempt: {
      id: attempt.id,
      studentName: attempt.studentName,
      standard: attempt.standard,
      rollNumber: attempt.rollNumber,
      batch: attempt.batch,
      email: attempt.email,
      deadlineAt: attempt.deadlineAt,
      answers: attempt.answers,
      timeSpent: attempt.timeSpent,
      status: attempt.status,
    },
    exam: attempt.exam,
    paper: publicPaper(await readPaper(attempt.exam.paperBlobPath)),
  }
}

type LeaderboardAttempt = {
  studentProfileId: string | null
  examId: string
  marksObtained: number | null
  correctCount: number | null
  percentage: number | null
  submittedAt: Date | null
}

type LeaderboardProfile = {
  id: string
  name: string
  standard: string
  batch: string | null
}

/** 1 XP per correct answer. A paper test has only marks, so it gives 1 XP per 5% scored (at most 20). */
function scorePoints(attempt: LeaderboardAttempt): number {
  if (attempt.correctCount !== null) return Math.max(0, attempt.correctCount)
  return Math.min(20, Math.max(0, Math.round((attempt.percentage ?? 0) / 5)))
}

function rankLeaderboard(
  profiles: LeaderboardProfile[],
  attempts: LeaderboardAttempt[],
): (LeaderboardProfile & { points: number; completedExams: number; correctAnswers: number; rank: number })[] {
  const profileIds = new Set(profiles.map((profile) => profile.id))
  const bestByStudent = new Map<string, Map<string, LeaderboardAttempt>>()
  for (const attempt of attempts) {
    if (!attempt.studentProfileId || !profileIds.has(attempt.studentProfileId)) continue
    const exams = bestByStudent.get(attempt.studentProfileId) || new Map<string, LeaderboardAttempt>()
    const current = exams.get(attempt.examId)
    const score = attempt.marksObtained ?? Number.NEGATIVE_INFINITY
    const currentScore = current?.marksObtained ?? Number.NEGATIVE_INFINITY
    const correct = attempt.correctCount ?? 0
    const currentCorrect = current?.correctCount ?? 0
    if (!current || score > currentScore || (score === currentScore && correct > currentCorrect)) {
      exams.set(attempt.examId, attempt)
    }
    bestByStudent.set(attempt.studentProfileId, exams)
  }

  const rows = profiles.flatMap((profile) => {
    const bestAttempts = [...(bestByStudent.get(profile.id)?.values() || [])]
    if (!bestAttempts.length) return []
    const correctAnswers = bestAttempts.reduce((sum, attempt) => sum + Math.max(0, attempt.correctCount || 0), 0)
    return [{
      ...profile,
      completedExams: bestAttempts.length,
      correctAnswers,
      points: bestAttempts.reduce((sum, attempt) => sum + 10 + scorePoints(attempt), 0),
    }]
  }).sort((left, right) =>
    right.points - left.points ||
    right.correctAnswers - left.correctAnswers ||
    right.completedExams - left.completedExams ||
    left.name.localeCompare(right.name),
  )

  let rank = 0
  let lastPoints: number | null = null
  return rows.map((row, index) => {
    if (row.points !== lastPoints) {
      rank = index + 1
      lastPoints = row.points
    }
    return { ...row, rank }
  })
}

async function instituteLeaderboard(instituteId: string) {
  const profiles = await prisma.studentProfile.findMany({
    where: { instituteId },
    select: { id: true, name: true, standard: true, batch: true },
  })
  if (!profiles.length) return []
  const attempts = await prisma.examAttempt.findMany({
    where: {
      status: AttemptStatus.SUBMITTED,
      studentProfileId: { in: profiles.map((profile) => profile.id) },
      exam: { is: { instituteId } },
    },
    select: {
      studentProfileId: true,
      examId: true,
      marksObtained: true,
      correctCount: true,
      percentage: true,
      submittedAt: true,
    },
  })
  return rankLeaderboard(profiles, attempts)
}

/** Rank of a student among their class (and batch), by leaderboard points. Ties share a rank. */
export async function studentClassRank(instituteId: string, profile: { id: string; standard: string; batch: string | null }) {
  const instituteRanks = await instituteLeaderboard(instituteId)
  let cohortRank = 0
  let previousCohortPoints: number | null = null
  const cohort = instituteRanks
    .filter((entry) => entry.standard === profile.standard && (!profile.batch || entry.batch === profile.batch))
    .map((entry, index) => {
      if (entry.points !== previousCohortPoints) {
        cohortRank = index + 1
        previousCohortPoints = entry.points
      }
      return { ...entry, rank: cohortRank }
    })
  return { cohort, own: cohort.find((entry) => entry.id === profile.id) }
}

export async function dispatchExamRequest(request: PlatformRequest, path: string, body: JsonRecord) {
  const method = request.method.toUpperCase()
  const leaderboardRoute = /^\/institutes\/([a-f\d]{24})\/leaderboard$/.exec(path)
  if (leaderboardRoute && method === "GET") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, leaderboardRoute[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
    const leaderboard = await instituteLeaderboard(leaderboardRoute[1])
    return { leaderboard: leaderboard.slice(0, 100), totalStudents: leaderboard.length }
  }

  if (path === "/students" && method === "GET") {
    const user = await requireUser(request.headers)
    const instituteId = requiredText(new URL(request.url, "http://localhost").searchParams.get("instituteId"), "Institute ID", 24)
    const membership = await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER])
    await requireTeacherPermission(user, membership, "students")
    const students = await prisma.studentProfile.findMany({
      where: {
        instituteId,
        ...(membership.role === MembershipRole.CONDUCTOR
          ? { attempts: { some: { exam: { createdById: user.id } } } }
          : {}),
      },
      orderBy: [{ standard: "asc" }, { batch: "asc" }, { name: "asc" }],
      select: {
        id: true, externalId: true, name: true, standard: true, batch: true, rollNumber: true, email: true, createdAt: true,
        academicYear: true, isActive: true, accessCodeLastFour: true, accessCodeExpiresAt: true, lastAccessedAt: true,
        subjects: true,
      },
    })
    return {
      students: students.map((student) => ({
        ...student,
        accessCodeMasked: student.accessCodeLastFour ? `EX-••••${student.accessCodeLastFour}` : null,
        accessCodeLastFour: undefined,
      })),
    }
  }
  const studentCollection = /^\/institutes\/([a-f\d]{24})\/students$/.exec(path)
  if (studentCollection && method === "POST") {
    const user = await requireUser(request.headers)
    const instituteId = studentCollection[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    await assertCanAdd(instituteId, "students")
    return await createStudentRecord(instituteId, body)
  }

  const studentAccessCode = /^\/institutes\/([a-f\d]{24})\/students\/([a-f\d]{24})\/access-code$/.exec(path)
  if (studentAccessCode && method === "POST") {
    const user = await requireUser(request.headers)
    const instituteId = studentAccessCode[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    const student = await prisma.studentProfile.findFirst({
      where: { id: studentAccessCode[2], instituteId },
      select: { id: true, isActive: true },
    })
    if (!student) fail(404, "Student profile not found.")

    const accessCode = `EX-${randomBytes(16).toString("hex").toUpperCase()}`
    const accessCodeExpiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    await prisma.studentProfile.update({
      where: { id: student.id },
      data: {
        accessCodeHash: hashOpaqueToken(accessCode),
        accessCodeLastFour: accessCode.slice(-4),
        accessCodeExpiresAt,
        accessCodeRevokedAt: null,
      },
    })
    await prisma.studentPortalSession.deleteMany({ where: { studentProfileId: student.id } })
    await forgetPushOwners([studentKey(student.id)])
    return { accessCode, accessCodeExpiresAt }
  }

  const bulkAccessCodes = /^\/institutes\/([a-f\d]{24})\/students\/bulk-access-codes$/.exec(path)
  if (bulkAccessCodes && method === "POST") {
    const user = await requireUser(request.headers)
    const instituteId = bulkAccessCodes[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    const students = await prisma.studentProfile.findMany({
      where: { instituteId, isActive: true },
      select: { id: true, name: true, accessCodeHash: true, accessCodeExpiresAt: true, accessCodeRevokedAt: true },
    })
    const now = new Date()
    const codes: { studentId: string; studentName: string; accessCode: string; expiresAt: Date }[] = []
    for (const student of students) {
      if (student.accessCodeHash && !student.accessCodeRevokedAt &&
          (!student.accessCodeExpiresAt || student.accessCodeExpiresAt > now)) continue
      const accessCode = `EX-${randomBytes(16).toString("hex").toUpperCase()}`
      const expiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)
      await prisma.studentProfile.update({
        where: { id: student.id },
        data: {
          accessCodeHash: hashOpaqueToken(accessCode),
          accessCodeLastFour: accessCode.slice(-4),
          accessCodeExpiresAt: expiresAt,
          accessCodeRevokedAt: null,
        },
      })
      await prisma.studentPortalSession.deleteMany({ where: { studentProfileId: student.id } })
      await forgetPushOwners([studentKey(student.id)])
      codes.push({ studentId: student.id, studentName: student.name, accessCode, expiresAt })
    }
    return { codes }
  }

  const revokeStudentCode = /^\/institutes\/([a-f\d]{24})\/students\/([a-f\d]{24})\/revoke-code$/.exec(path)
  if (revokeStudentCode && method === "PATCH") {
    const user = await requireUser(request.headers)
    const instituteId = revokeStudentCode[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    const updated = await prisma.studentProfile.updateMany({
      where: { id: revokeStudentCode[2], instituteId },
      data: {
        accessCodeHash: hashOpaqueToken(`revoked:${randomBytes(32).toString("hex")}`),
        accessCodeLastFour: null,
        accessCodeExpiresAt: null,
        accessCodeRevokedAt: new Date(),
      },
    })
    if (updated.count !== 1) fail(404, "Student profile not found.")
    await prisma.studentPortalSession.deleteMany({ where: { studentProfileId: revokeStudentCode[2] } })
    await forgetPushOwners([studentKey(revokeStudentCode[2])])
    return { ok: true }
  }

  const studentRecord = /^\/institutes\/([a-f\d]{24})\/students\/([a-f\d]{24})$/.exec(path)
  if (studentRecord && method === "PATCH") {
    const user = await requireUser(request.headers)
    const instituteId = studentRecord[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    const data: { isActive?: boolean; academicYear?: string | null; subjects?: string[] } = {}
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") fail(400, "Student status must be active or inactive.")
      data.isActive = body.isActive
      if (body.isActive) {
        const current = await prisma.studentProfile.findFirst({
          where: { id: studentRecord[2], instituteId },
          select: { isActive: true },
        })
        if (current && !current.isActive) await assertCanAdd(instituteId, "students")
      }
    }
    if (body.academicYear !== undefined) data.academicYear = optionalText(body.academicYear, "Academic year", 30)
    if (body.subjects !== undefined) data.subjects = studentSubjects(body.subjects)
    if (!Object.keys(data).length) fail(400, "No supported student fields were supplied.")
    const updated = await prisma.studentProfile.updateMany({
      where: { id: studentRecord[2], instituteId },
      data,
    })
    if (updated.count !== 1) fail(404, "Student profile not found.")
    if (data.isActive === false) {
      await prisma.studentPortalSession.deleteMany({ where: { studentProfileId: studentRecord[2] } })
      await forgetPushOwners([studentKey(studentRecord[2])])
    }
    // Stop (or restart) monthly fee billing when a student leaves (or comes back).
    if (data.isActive !== undefined) await setStudentFeesActive(instituteId, studentRecord[2], data.isActive)
    return { ok: true }
  }
  if (studentRecord && method === "DELETE") {
    const user = await requireUser(request.headers)
    const instituteId = studentRecord[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    const deleted = await prisma.studentProfile.deleteMany({
      where: { id: studentRecord[2], instituteId },
    })
    if (deleted.count !== 1) fail(404, "Student profile not found.")
    await forgetPushOwners([studentKey(studentRecord[2]), parentKey(studentRecord[2])])
    return { ok: true }
  }

  const studentHistory = /^\/institutes\/([a-f\d]{24})\/students\/([a-f\d]{24})$/.exec(path)
  if (studentHistory && method === "GET") {
    const user = await requireUser(request.headers)
    const membership = await requireMembership(user.id, studentHistory[1], [
      MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
    ])
    await requireTeacherPermission(user, membership, "students")
    const student = await prisma.studentProfile.findFirst({
      where: { id: studentHistory[2], instituteId: studentHistory[1] },
      select: {
        id: true, name: true, standard: true, batch: true, rollNumber: true, email: true,
        attempts: {
          where: membership.role === MembershipRole.CONDUCTOR ? { exam: { createdById: user.id } } : {},
          orderBy: { submittedAt: "desc" },
          select: {
            id: true, attemptNumber: true, status: true, startedAt: true, submittedAt: true,
            marksObtained: true, maximumMarks: true, percentage: true, accuracy: true,
            correctCount: true, incorrectCount: true, unattemptedCount: true,
            timeSpent: true, exam: { select: { id: true, title: true, subject: true } },
          },
        },
      },
    })
    if (!student) fail(404, "Student profile not found.")
    if (membership.role === MembershipRole.CONDUCTOR && !student.attempts.length) fail(404, "Student profile not found.")
    const submitted = student.attempts.filter((attempt) => attempt.status === AttemptStatus.SUBMITTED)
    const average = submitted.length
      ? submitted.reduce((sum, attempt) => sum + (attempt.percentage || 0), 0) / submitted.length
      : 0
    const averageMarks = submitted.length
      ? submitted.reduce((sum, attempt) => sum + (attempt.marksObtained || 0), 0) / submitted.length
      : 0
    const subjectGroups = new Map<string, typeof submitted>()
    for (const attempt of submitted) {
      const group = subjectGroups.get(attempt.exam.subject) || []
      group.push(attempt)
      subjectGroups.set(attempt.exam.subject, group)
    }
    return {
      student: {
        ...student,
        totalExamsAttempted: new Set(submitted.map((attempt) => attempt.exam.id)).size,
        averagePercentage: Math.round(average * 100) / 100,
        averageMarks: Math.round(averageMarks * 100) / 100,
        highestMarks: submitted.length ? submitted.reduce((highest, attempt) => Math.max(highest, attempt.marksObtained ?? -Infinity), -Infinity) : 0,
        latestMarks: submitted[0]?.marksObtained ?? null,
        highestPercentage: submitted.length ? submitted.reduce((highest, attempt) => Math.max(highest, attempt.percentage ?? -Infinity), -Infinity) : 0,
        latestPercentage: submitted[0]?.percentage ?? null,
        subjectPerformance: [...subjectGroups.entries()].map(([subject, attempts]) => ({
          subject,
          attempts: attempts.length,
          averageMarks: Math.round(attempts.reduce((sum, attempt) => sum + (attempt.marksObtained || 0), 0) / attempts.length * 100) / 100,
          averagePercentage: Math.round(attempts.reduce((sum, attempt) => sum + (attempt.percentage || 0), 0) / attempts.length * 100) / 100,
        })),
      },
    }
  }

  const examCollection = /^\/institutes\/([a-f\d]{24})\/exams$/.exec(path)
  const archiveExam = /^\/institutes\/([a-f\d]{24})\/exams\/([a-f\d]{24})\/archive$/.exec(path)
  if (archiveExam && method === "POST") {
    const user = await requireUser(request.headers)
    const membership = await requireMembership(user.id, archiveExam[1], [
      MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR,
    ])
    await requireTeacherPermission(user, membership, "tests")
    const exam = await prisma.exam.findFirst({ where: { id: archiveExam[2], instituteId: archiveExam[1] } })
    if (!exam) fail(404, "Exam not found.")
    if (membership.role === MembershipRole.CONDUCTOR && exam.createdById !== user.id) fail(403, "You may only archive exams you conducted.")
    const updated = await prisma.exam.update({
      where: { id: exam.id },
      data: { status: ExamStatus.ARCHIVED, archivedAt: new Date() },
      select: { id: true, title: true, status: true, archivedAt: true },
    })
    return updated
  }
  const examSubjects = /^\/institutes\/([a-f\d]{24})\/subjects$/.exec(path)
  if (examSubjects && method === "GET") {
    const user = await requireUser(request.headers)
    const membership = await requireMembership(user.id, examSubjects[1], [
      MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
    ])
    const subjects = await prisma.exam.findMany({
      where: {
        instituteId: examSubjects[1],
        ...(membership.role === MembershipRole.CONDUCTOR ? { createdById: user.id } : {}),
      },
      distinct: ["subject"],
      select: { subject: true },
    })
    return { subjects: subjects.map(({ subject }) => subject).sort((left, right) => left.localeCompare(right)) }
  }
  if (examCollection && method === "POST") {
    const user = await requireUser(request.headers)
    return await publishExam({ instituteId: examCollection[1], user, body })
  }
  if (examCollection && method === "GET") {
    const user = await requireUser(request.headers)
    const instituteId = examCollection[1]
    const membership = await requireMembership(user.id, instituteId, [
      MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
    ])
    const url = new URL(request.url, "http://localhost")
    const where: Prisma.ExamWhereInput = { instituteId }
    const subject = url.searchParams.get("subject")?.trim()
    const batch = url.searchParams.get("batch")?.trim()
    const standard = url.searchParams.get("standard")?.trim()
    const title = url.searchParams.get("title")?.trim()
    const conductorFilter = url.searchParams.get("conductor")?.trim()
    const dateFrom = url.searchParams.get("dateFrom")
    const dateTo = url.searchParams.get("dateTo")
    const status = url.searchParams.get("status")
    const cursor = url.searchParams.get("cursor")
    const takeParam = Number(url.searchParams.get("limit") || 100)
    const take = Number.isInteger(takeParam) ? Math.min(200, Math.max(1, takeParam)) : 100
    if (subject && subject !== "all") {
      if (subject.startsWith("__category__:")) {
        const category = subject.slice("__category__:".length)
        if (category === "mock") where.subject = { contains: "mock", mode: "insensitive" }
        else if (category === "math") where.subject = { contains: "math", mode: "insensitive" }
        else if (["physics", "chemistry", "biology"].includes(category)) {
          where.subject = { contains: category, mode: "insensitive" }
        } else fail(400, "Invalid subject category.")
      } else {
        where.subject = { equals: subject, mode: "insensitive" }
      }
    }
    if (batch) where.batch = batch
    if (standard) where.standard = standard
    if (title) where.title = { contains: title, mode: "insensitive" }
    if (conductorFilter) {
      where.OR = [
        { conductorName: { contains: conductorFilter, mode: "insensitive" } },
        { conductorEmail: { contains: conductorFilter, mode: "insensitive" } },
      ]
    }
    if (dateFrom || dateTo) {
      const startsAt: Prisma.DateTimeFilter = {}
      if (dateFrom) startsAt.gte = parseDate(dateFrom, "Start date filter")
      if (dateTo) {
        const end = parseDate(dateTo, "End date filter")
        if (!dateTo.includes("T")) end.setUTCHours(23, 59, 59, 999)
        startsAt.lte = end
      }
      where.startsAt = startsAt
    }
    if (status && !Object.values(ExamStatus).includes(status as ExamStatus)) fail(400, "Invalid exam status filter.")
    if (status) where.status = status as ExamStatus
    if (membership.role === MembershipRole.CONDUCTOR) where.createdById = user.id
    if (cursor && !objectId(cursor)) fail(400, "Invalid exam history cursor.")
    const exams = await prisma.exam.findMany({
      where,
      orderBy: [{ startsAt: "desc" }, { id: "desc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take,
      select: {
        id: true, title: true, subject: true, standard: true, batch: true,
        conductorName: true, conductorEmail: true, durationMinutes: true, startsAt: true,
        endsAt: true, maxAttempts: true, status: true, archivedAt: true, createdAt: true,
        mode: true, maximumMarks: true,
        _count: { select: { attempts: true } },
      },
    })
    return { exams, nextCursor: exams.length === take ? exams[exams.length - 1].id : null }
  }

  const examResults = /^\/institutes\/([a-f\d]{24})\/exams\/([a-f\d]{24})\/results$/.exec(path)
  if (examResults && method === "GET") {
    const user = await requireUser(request.headers)
    const membership = await requireMembership(user.id, examResults[1], [
      MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
    ])
    const exam = await prisma.exam.findFirst({ where: { id: examResults[2], instituteId: examResults[1] } })
    if (!exam) fail(404, "Exam not found.")
    if (membership.role === MembershipRole.CONDUCTOR && exam.createdById !== user.id) fail(403, "You may only view results for exams you conducted.")
    const attempts = await prisma.examAttempt.findMany({
      where: { examId: exam.id },
      orderBy: [{ marksObtained: "desc" }, { submittedAt: "asc" }],
      select: {
        id: true, studentProfileId: true, studentName: true, standard: true, rollNumber: true,
        batch: true, email: true, attemptNumber: true, status: true, startedAt: true,
        deadlineAt: true, submittedAt: true, marksObtained: true, maximumMarks: true,
        percentage: true, accuracy: true, correctCount: true, incorrectCount: true,
        unattemptedCount: true, timeSpent: true, resultDetails: true, resultPushedAt: true,
      },
    })
    return { exam: { id: exam.id, title: exam.title, subject: exam.subject }, attempts }
  }

  if (path === "/public/student-history" && method === "POST") {
    await enforceStudentCodeRateLimit(request.headers)
    const accessCode = requiredText(body.accessCode, "Student access code", 100).toUpperCase()
    if (!/^EX-[A-F\d]{32}$/.test(accessCode)) fail(403, "Student history could not be found for that access code.")
    const profile = await prisma.studentProfile.findUnique({
      where: { accessCodeHash: hashOpaqueToken(accessCode) },
      select: {
        id: true, instituteId: true, name: true, standard: true, batch: true, rollNumber: true,
        isActive: true, accessCodeRevokedAt: true, accessCodeExpiresAt: true,
        attempts: {
          where: { status: AttemptStatus.SUBMITTED },
          orderBy: { submittedAt: "desc" },
          select: {
            id: true, attemptNumber: true, status: true, submittedAt: true,
            marksObtained: true, maximumMarks: true, percentage: true, accuracy: true,
            correctCount: true, incorrectCount: true, unattemptedCount: true,
            timeSpent: true,
            exam: { select: { id: true, title: true, subject: true } },
          },
        },
      },
    })
    if (!profile || !profile.isActive || profile.accessCodeRevokedAt ||
        (profile.accessCodeExpiresAt && profile.accessCodeExpiresAt <= new Date())) {
      fail(403, "Student history could not be found for that access code.")
    }
    await requireRunning(profile.instituteId)
    await resetStudentCodeRateLimit(request.headers)
    const submitted = profile.attempts
    const { cohort, own: ownRank } = await studentClassRank(profile.instituteId, profile)
    const nextHigherPoints = ownRank
      ? cohort.filter((entry) => entry.points > ownRank.points)
        .reduce((lowest, entry) => Math.min(lowest, entry.points), Number.POSITIVE_INFINITY)
      : Number.POSITIVE_INFINITY
    const visibleLeaderboard = cohort.slice(0, 10)
    if (ownRank && !visibleLeaderboard.some((entry) => entry.id === ownRank.id)) visibleLeaderboard.push(ownRank)
    const average = submitted.length
      ? submitted.reduce((sum, attempt) => sum + (attempt.percentage || 0), 0) / submitted.length
      : 0
    const averageMarks = submitted.length
      ? submitted.reduce((sum, attempt) => sum + (attempt.marksObtained || 0), 0) / submitted.length
      : 0
    const subjectGroups = new Map<string, typeof submitted>()
    for (const attempt of submitted) {
      const group = subjectGroups.get(attempt.exam.subject) || []
      group.push(attempt)
      subjectGroups.set(attempt.exam.subject, group)
    }
    return {
      student: {
        name: profile.name,
        standard: profile.standard,
        batch: profile.batch,
        rollNumber: profile.rollNumber,
        totalExamsAttempted: new Set(submitted.map((attempt) => attempt.exam.id)).size,
        totalAttempts: submitted.length,
        averagePercentage: Math.round(average * 100) / 100,
        averageMarks: Math.round(averageMarks * 100) / 100,
        highestMarks: submitted.length ? submitted.reduce((highest, attempt) => Math.max(highest, attempt.marksObtained ?? -Infinity), -Infinity) : 0,
        latestMarks: submitted[0]?.marksObtained ?? null,
        highestPercentage: submitted.length ? submitted.reduce((highest, attempt) => Math.max(highest, attempt.percentage ?? -Infinity), -Infinity) : 0,
        points: ownRank?.points ?? 0,
        leaderboardRank: ownRank?.rank ?? null,
        leaderboardSize: cohort.length,
        pointsToNextRank: ownRank && ownRank.rank > 1 && Number.isFinite(nextHigherPoints)
          ? nextHigherPoints - ownRank.points + 1
          : 0,
        leaderboard: visibleLeaderboard.map((entry) => ({
          rank: entry.rank,
          name: entry.id === profile.id ? entry.name : `Learner ${entry.rank}`,
          points: entry.points,
          completedExams: entry.completedExams,
        })),
        subjectPerformance: [...subjectGroups.entries()].map(([subject, attempts]) => ({
          subject,
          attempts: attempts.length,
          averageMarks: Math.round(attempts.reduce((sum, attempt) => sum + (attempt.marksObtained || 0), 0) / attempts.length * 100) / 100,
          averagePercentage: Math.round(attempts.reduce((sum, attempt) => sum + (attempt.percentage || 0), 0) / attempts.length * 100) / 100,
        })),
        attempts: submitted,
      },
    }
  }

  const publicExam = /^\/public\/exams\/([^/]+)$/.exec(path)
  if (publicExam && method === "GET") return await getPublicExam(decodeURIComponent(publicExam[1]))
  const publicAttempts = /^\/public\/exams\/([^/]+)\/attempts$/.exec(path)
  if (publicAttempts && method === "POST") return await startAttempt(decodeURIComponent(publicAttempts[1]), body, request.headers)

  const answerRoute = /^\/attempts\/([a-f\d]{24})\/answers$/.exec(path)
  if (answerRoute && method === "PUT") return await saveAttemptAnswers(answerRoute[1], request.headers, body)
  const attemptRoute = /^\/attempts\/([a-f\d]{24})$/.exec(path)
  if (attemptRoute && method === "GET") return await attemptState(attemptRoute[1], request.headers)
  const submitRoute = /^\/attempts\/([a-f\d]{24})\/submit$/.exec(path)
  if (submitRoute && method === "POST") return await submitAttempt(submitRoute[1], request.headers, body)
  const resultRoute = /^\/attempts\/([a-f\d]{24})\/result$/.exec(path)
  if (resultRoute && method === "GET") return await attemptResult(resultRoute[1], hashOpaqueToken(attemptBearer(request.headers)))
  fail(404, "Platform endpoint not found.")
}
