import { createHash } from "node:crypto"
import { MembershipRole } from "../generated/prisma/index.js"
import type { UniversalPaper, UniversalQuestion, UniversalSection } from "../src/types/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import { requireTeacherPermission } from "./teacherPermissions.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

// Question bank. scope "examnix" = the Examnix library (imported from Boarddeck by
// scripts/import-boarddeck-questions.mjs); any other scope is an instituteId and holds the
// questions from that institute's own published tests.

type JsonRecord = Record<string, unknown>

export const LIBRARY_SCOPE = "examnix"
export const MAX_PAPER_QUESTIONS = 200
const PAGE_SIZE = 30
const GRADABLE = new Set(["mcq", "msq", "nat", "true-false"])
const MAX_DIAGRAM_BYTES = 300 * 1024
const STAFF = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR]
const MANAGERS = [MembershipRole.OWNER, MembershipRole.ADMIN]

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

function text(value: unknown, max: number): string {
  const result = typeof value === "string" ? value.trim() : ""
  return result.slice(0, max)
}

/** Same rule as the import script: type + text + options, case and spacing ignored. */
export function questionHash(type: string, body: string, options: string[]): string {
  const norm = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim()
  return createHash("sha256").update([type, norm(body), ...options.map(norm)].join("\u0001")).digest("hex")
}

/** Fisher–Yates pick of `count` items (random order). */
export function samplePick<T>(items: T[], count: number, random: () => number = Math.random): T[] {
  const copy = [...items]
  const n = Math.min(count, copy.length)
  for (let i = 0; i < n; i += 1) {
    const j = i + Math.floor(random() * (copy.length - i))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.slice(0, n)
}

function scopeFor(value: unknown, instituteId: string): string {
  return value === "mine" ? instituteId : LIBRARY_SCOPE
}

// ── Capture questions from a published test ────────────────────────────────

function usableDiagrams(diagrams: unknown): string[] | null {
  if (!Array.isArray(diagrams) || !diagrams.length) return []
  const kept: string[] = []
  for (const item of diagrams) {
    if (typeof item !== "string") return null
    if (/^https:\/\//i.test(item) && item.length < 2000) kept.push(item)
    else if (/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,/i.test(item) && item.length * 0.75 <= MAX_DIAGRAM_BYTES) kept.push(item)
    else return null // e.g. a blob: URL that only lived in the teacher's browser
  }
  return kept
}

type BankRow = {
  scope: string; source: string; sourceRef: string | null; exam: string; subject: string; chapter: string
  year: string | null; paperLabel: string | null; type: string; text: string; options: string[]
  answer: string; answers: string[]; marks: number; negativeMarks: number; explanation: string | null
  diagrams: string[]; hash: string
}

/** Turns one paper question into a bank row, or null when it can't be graded automatically. */
export function bankRowFromQuestion(question: UniversalQuestion, defaults: { scope: string; examId: string; exam: string; subject: string }): BankRow | null {
  const type = String(question.type || "")
  if (!GRADABLE.has(type) || question.passageId) return null
  const body = typeof question.text === "string" ? question.text.trim() : ""
  if (!body) return null
  const options = Array.isArray(question.options) ? question.options.map((option) => String(option ?? "")) : []
  const answers = Array.isArray(question.answers) ? question.answers.map(String).filter(Boolean) : []
  const answer = typeof question.answer === "string" ? question.answer.trim() : ""
  if (type === "msq" ? !answers.length : !answer) return null
  if ((type === "mcq" || type === "msq") && options.filter((option) => option.trim()).length < 2) return null
  const diagrams = usableDiagrams(question.diagrams)
  if (diagrams === null) return null
  return {
    scope: defaults.scope,
    source: "EXAM",
    sourceRef: defaults.examId,
    exam: defaults.exam,
    subject: (question.subject || defaults.subject || "General").trim().slice(0, 100),
    chapter: (question.chapter || question.topic || "General").trim().slice(0, 160),
    year: null,
    paperLabel: null,
    type,
    text: body,
    options,
    answer,
    answers,
    marks: Number.isFinite(question.marks) ? question.marks : 1,
    negativeMarks: Number.isFinite(question.negativeMarks) ? question.negativeMarks : 0,
    explanation: typeof question.explanation === "string" && question.explanation.trim() ? question.explanation.trim() : null,
    diagrams,
    hash: questionHash(type, body, options),
  }
}

/** Saves a published test's gradable questions to the institute's own bank. Never throws. */
export async function captureExamQuestions(input: { instituteId: string; examId: string; paper: UniversalPaper; subject: string; standard: string | null }): Promise<number> {
  try {
    const exam = input.standard ? `Class ${input.standard}` : "My tests"
    const rows = new Map<string, BankRow>()
    for (const question of input.paper.questions) {
      const row = bankRowFromQuestion(question, { scope: input.instituteId, examId: input.examId, exam, subject: input.subject })
      if (row && !rows.has(row.hash)) rows.set(row.hash, row)
    }
    if (!rows.size) return 0
    const existing = await prisma.bankQuestion.findMany({
      where: { scope: input.instituteId, hash: { in: [...rows.keys()] } },
      select: { hash: true },
    })
    for (const { hash } of existing) rows.delete(hash)
    if (!rows.size) return 0
    await prisma.bankQuestion.createMany({ data: [...rows.values()] })
    return rows.size
  } catch (error) {
    console.error("Could not save the test's questions to the question bank.", error)
    return 0
  }
}

// ── Paper building ──────────────────────────────────────────────────────────

type BankQuestionRecord = BankRow & { id: string }

export function paperFromQuestions(rows: BankQuestionRecord[], meta: { title: string; durationMinutes: number; createdBy: string }): UniversalPaper {
  const subjects = [...new Set(rows.map((row) => row.subject))]
  const sections: UniversalSection[] = subjects.length > 1
    ? subjects.map((subject) => ({ id: subject, name: subject, subject, questionIds: rows.filter((row) => row.subject === subject).map((row) => `bank-${row.id}`) }))
    : []
  // Keep each subject together so sections read in order.
  const ordered = subjects.length > 1 ? subjects.flatMap((subject) => rows.filter((row) => row.subject === subject)) : rows
  const questions: UniversalQuestion[] = ordered.map((row, index) => ({
    id: `bank-${row.id}`,
    number: index + 1,
    subject: row.subject,
    section: subjects.length > 1 ? row.subject : null,
    topic: null,
    chapter: row.chapter,
    type: row.type as UniversalQuestion["type"],
    text: row.text,
    options: row.options.length ? row.options : null,
    answer: row.answer,
    answers: row.answers.length ? row.answers : null,
    marks: row.marks,
    negativeMarks: row.negativeMarks,
    hasDiagram: row.diagrams.length > 0,
    diagrams: row.diagrams.length ? row.diagrams : null,
    difficulty: null,
    explanation: row.explanation,
    tags: [row.year ? `${row.exam} ${row.year}` : row.exam],
  }))
  return {
    meta: {
      title: meta.title,
      exam: null,
      durationMinutes: meta.durationMinutes,
      totalQuestions: questions.length,
      totalMarks: questions.reduce((sum, question) => sum + question.marks, 0),
      createdAt: new Date().toISOString(),
      createdBy: meta.createdBy,
    },
    sections,
    questions,
    answerKeyFound: true,
    source: "question-bank",
  }
}

async function buildPaper(instituteId: string, body: JsonRecord, createdBy: string) {
  const title = text(body.title, 160) || "Practice test"
  const scopes = [LIBRARY_SCOPE, instituteId]
  let ids: string[] = []
  if (Array.isArray(body.questionIds)) {
    ids = [...new Set(body.questionIds.filter((id): id is string => typeof id === "string" && /^[a-f\d]{24}$/i.test(id)))]
    if (ids.length > MAX_PAPER_QUESTIONS) fail(400, `A paper can have at most ${MAX_PAPER_QUESTIONS} questions.`)
  } else if (Array.isArray(body.picks)) {
    const picks = body.picks.slice(0, 100)
    const asked = picks.reduce((sum: number, pick) => sum + Math.max(0, Math.floor(Number((pick as JsonRecord)?.count) || 0)), 0)
    if (asked > MAX_PAPER_QUESTIONS) fail(400, `A paper can have at most ${MAX_PAPER_QUESTIONS} questions.`)
    for (const raw of picks) {
      const pick = (raw && typeof raw === "object" ? raw : {}) as JsonRecord
      const count = Math.max(0, Math.floor(Number(pick.count) || 0))
      if (!count) continue
      const candidates = await prisma.bankQuestion.findMany({
        where: {
          scope: scopeFor(pick.scope, instituteId),
          exam: text(pick.exam, 100),
          subject: text(pick.subject, 100),
          ...(text(pick.chapter, 160) ? { chapter: text(pick.chapter, 160) } : {}),
          ...(ids.length ? { id: { notIn: ids } } : {}),
        },
        select: { id: true },
      })
      ids.push(...samplePick(candidates.map((candidate) => candidate.id), count))
    }
  } else {
    fail(400, "Choose questions or chapters first.")
  }
  if (!ids.length) fail(400, "No questions matched. Pick other chapters.")
  const found = await prisma.bankQuestion.findMany({ where: { id: { in: ids }, scope: { in: scopes } } })
  const byId = new Map(found.map((row) => [row.id, row]))
  let rows = ids.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row)) as BankQuestionRecord[]
  if (!rows.length) fail(400, "No questions matched. Pick other chapters.")
  if (body.shuffle === true) rows = samplePick(rows, rows.length)
  const fallbackMinutes = Math.max(5, Math.round(rows.length * (rows.every((row) => row.exam === "NEET") ? 1 : 1.5)))
  const minutes = Math.floor(Number(body.durationMinutes) || fallbackMinutes)
  if (minutes < 1 || minutes > 600) fail(400, "Duration must be between 1 and 600 minutes.")
  return { paper: paperFromQuestions(rows, { title, durationMinutes: minutes, createdBy }) }
}

// ── Browsing ────────────────────────────────────────────────────────────────

async function filters(scope: string) {
  const groups = await prisma.bankQuestion.groupBy({
    by: ["exam", "subject", "chapter"],
    where: { scope },
    _count: { _all: true },
  })
  type Exam = { name: string; count: number; subjects: { name: string; count: number; chapters: { name: string; count: number }[] }[] }
  const exams = new Map<string, Exam>()
  for (const group of groups) {
    const count = group._count._all
    let exam = exams.get(group.exam)
    if (!exam) exams.set(group.exam, (exam = { name: group.exam, count: 0, subjects: [] }))
    exam.count += count
    let subject = exam.subjects.find((item) => item.name === group.subject)
    if (!subject) exam.subjects.push((subject = { name: group.subject, count: 0, chapters: [] }))
    subject.count += count
    subject.chapters.push({ name: group.chapter, count })
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true })
  const list = [...exams.values()].sort(byName)
  for (const exam of list) {
    exam.subjects.sort(byName)
    for (const subject of exam.subjects) subject.chapters.sort(byName)
  }
  return { exams: list, total: list.reduce((sum, exam) => sum + exam.count, 0) }
}

async function listQuestions(scope: string, params: URLSearchParams) {
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1))
  const search = (params.get("q") || "").trim().slice(0, 100)
  const where = {
    scope,
    ...(params.get("exam") ? { exam: params.get("exam")! } : {}),
    ...(params.get("subject") ? { subject: params.get("subject")! } : {}),
    ...(params.get("chapter") ? { chapter: params.get("chapter")! } : {}),
    ...(search ? { text: { contains: search, mode: "insensitive" as const } } : {}),
  }
  const [total, questions] = await Promise.all([
    prisma.bankQuestion.count({ where }),
    prisma.bankQuestion.findMany({
      where,
      orderBy: [{ chapter: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, exam: true, subject: true, chapter: true, year: true, paperLabel: true, type: true, text: true,
        options: true, answer: true, answers: true, marks: true, negativeMarks: true, diagrams: true, source: true,
      },
    }),
  ])
  return { questions, total, page, pageSize: PAGE_SIZE }
}

// ── Routes ──────────────────────────────────────────────────────────────────

const ROUTE = /^\/institutes\/([a-f\d]{24})\/bank\/(filters|questions|paper)(?:\/([a-f\d]{24}))?$/

export async function dispatchQuestionBankRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const match = ROUTE.exec(path)
  if (!match) return null
  const [, instituteId, kind, questionId] = match
  const method = request.method.toUpperCase()
  const params = new URL(request.url, "http://local").searchParams
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, STAFF)
  await requireTeacherPermission(user, membership, "bank")

  if (kind === "filters" && !questionId && method === "GET") return ok(await filters(scopeFor(params.get("scope"), instituteId)))
  if (kind === "questions" && !questionId && method === "GET") return ok(await listQuestions(scopeFor(params.get("scope"), instituteId), params))
  if (kind === "paper" && !questionId && method === "POST") return ok(await buildPaper(instituteId, body, user.name))
  if (kind === "questions" && questionId && method === "DELETE") {
    if (!MANAGERS.includes(membership.role as (typeof MANAGERS)[number])) fail(403, "Only the owner or an admin can remove questions.")
    const removed = await prisma.bankQuestion.deleteMany({ where: { id: questionId, scope: instituteId } })
    if (removed.count !== 1) fail(404, "Question not found in your institute's bank.")
    return ok({ ok: true })
  }
  fail(405, "Method not allowed.")
}
