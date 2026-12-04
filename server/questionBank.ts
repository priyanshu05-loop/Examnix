import { MembershipRole, Prisma, QuestionStatus, QuestionVisibility } from "../generated/prisma/index.js"
import type { IncomingHttpHeaders } from "node:http"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest } from "./platform.js"

type RecordValue = Record<string, unknown>

const QUESTION_TYPES = new Set([
  "mcq", "msq", "nat", "true-false", "fill-blank", "match",
  "assertion-reason", "passage", "essay", "short-answer", "long-answer",
  "numerical", "descriptive", "other",
])
const MUTATING_ROLES = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR]
const VIEW_ROLES = [...MUTATING_ROLES, MembershipRole.VIEWER]

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function asRecord(value: unknown, label = "A JSON object"): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, `${label} is required.`)
  return value as RecordValue
}

function text(value: unknown, label: string, maxLength: number, optional = false): string | null {
  if (value == null || value === "") {
    if (optional) return null
    fail(400, `${label} is required.`)
  }
  if (typeof value !== "string" || value.trim().length > maxLength) fail(400, `${label} must be a string of at most ${maxLength} characters.`)
  const result = value.trim()
  if (!result && !optional) fail(400, `${label} is required.`)
  return result || null
}

function stringList(value: unknown, label: string, maxItems = 100): string[] {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > maxItems || !value.every((item) => typeof item === "string" && item.length <= 2000)) {
    fail(400, `${label} must be a list of up to ${maxItems} strings.`)
  }
  return value.map((item) => item.trim()).filter(Boolean)
}

function jsonValue(value: unknown, label: string): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
  } catch {
    fail(400, `${label} is not valid JSON.`)
  }
}

function validId(id: string): boolean {
  return /^[a-f\d]{24}$/i.test(id)
}

function recordField(value: unknown): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {}
}

function normalizeQuestion(value: unknown) {
  const question = asRecord(value, "Question")
  const questionText = recordField(question.questionText)
  const answer = recordField(question.answer)
  const solution = recordField(question.solution)
  const standard = question.standard
  if (standard !== 10 && standard !== 11 && standard !== 12) fail(400, "Class must be 10, 11, or 12.")
  const marks = question.marks
  if (typeof marks !== "number" || !Number.isFinite(marks) || marks <= 0 || marks > 1000) fail(400, "Marks must be greater than 0 and no more than 1000.")
  const questionType = text(question.questionType ?? question.type, "Question type", 40)!
  if (!QUESTION_TYPES.has(questionType.toLowerCase())) fail(400, "Choose a supported question type.")
  const difficulty = text(question.difficulty, "Difficulty", 20, true)
  if (difficulty && !["easy", "medium", "hard"].includes(difficulty.toLowerCase())) fail(400, "Difficulty must be Easy, Medium, or Hard.")
  const status = (text(question.status, "Verification status", 20, true) ?? "PENDING").toUpperCase()
  if (!["PENDING", "APPROVED", "REJECTED", "DRAFT"].includes(status.toUpperCase())) fail(400, "Choose a valid verification status.")
  const years = question.yearAsked == null ? [] : question.yearAsked
  if (!Array.isArray(years) || !years.every((year) => Number.isInteger(year) && year >= 1900 && year <= 2200)) {
    fail(400, "Year asked must contain valid examination years.")
  }
  const media = question.media == null ? [] : question.media
  if (!Array.isArray(media) || media.length > 50) fail(400, "Media must be a list of at most 50 items.")
  const parsedMedia = media.map((entry) => {
    const item = asRecord(entry, "Media item")
    const kind = text(item.kind, "Media type", 20)!
    if (!["image", "diagram", "equation"].includes(kind)) fail(400, "Media type must be image, diagram, or equation.")
    const url = text(item.url, "Media URL or data", 2_000_000)!
    if ((kind === "image" || kind === "diagram") && !/^https:\/\//i.test(url) && !/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(url)) {
      fail(400, "Images and diagrams must use HTTPS URLs or supported image data URLs.")
    }
    return { kind, url, label: text(item.label, "Media label", 200, true) }
  })
  const source = asRecord(question.source ?? {}, "Source")
  const boardName = text(question.boardName ?? "Maharashtra State Board", "Board", 120)!
  const boardCode = text(question.boardCode ?? "MSBSHSE", "Board code", 30)!
  if (boardName !== "Maharashtra State Board" || boardCode !== "MSBSHSE") {
    fail(400, "The Question Bank only accepts Maharashtra State Board questions.")
  }
  const optionValue = question.options
  if (optionValue != null && (!Array.isArray(optionValue) || optionValue.length > 50 ||
      !optionValue.every((option) => typeof option === "string" && option.length <= 2000))) {
    fail(400, "Question options must be a list of up to 50 strings.")
  }
  const subQuestionValue = question.subQuestions
  if (subQuestionValue != null && (!Array.isArray(subQuestionValue) || subQuestionValue.length > 100 ||
      !subQuestionValue.every((subQuestion) => {
        const item = recordField(subQuestion)
        return typeof item.text === "string" && item.text.trim().length > 0 &&
          (item.marks == null || typeof item.marks === "number" && Number.isFinite(item.marks) && item.marks > 0)
      }))) {
    fail(400, "Subquestions must contain question text and optional positive marks.")
  }
  const options = jsonValue(question.options, "Options")
  const subQuestions = jsonValue(question.subQuestions, "Subquestions")
  const solutionSteps = jsonValue(question.solutionSteps, "Solution steps")
  const markingScheme = jsonValue(question.markingScheme, "Marking scheme")

  return {
    boardName,
    boardCode,
    standard,
    stream: text(question.stream, "Stream", 40, true),
    medium: text(question.medium, "Medium", 50)!,
    subjectName: text(question.subjectName ?? question.subject, "Subject", 100)!,
    subjectCode: text(question.subjectCode, "Subject code", 30, true),
    chapterName: text(question.chapterName ?? question.chapter, "Chapter", 150, true),
    chapterNumber: Number.isInteger(question.chapterNumber) && Number(question.chapterNumber) > 0 ? Number(question.chapterNumber) : null,
    topic: text(question.topic, "Topic", 150, true),
    originalText: text(question.originalText ?? questionText.original ?? question.text, "Question text", 20_000)!,
    formattedText: text(question.formattedText ?? questionText.formatted, "Formatted question", 20_000, true),
    language: text(question.language ?? questionText.language, "Language", 12, true),
    questionType: questionType.toLowerCase(),
    marks,
    difficulty: difficulty?.toLowerCase() ?? null,
    yearAsked: [...new Set(years as number[])],
    examType: text(question.examType ?? "Board Examination", "Exam type", 80, true),
    questionNumber: text(question.questionNumber ?? (typeof question.number === "number" ? String(question.number) : question.number), "Question number", 50, true),
    options,
    subQuestions,
    answerText: text(question.answerText ?? answer.text ?? question.answer, "Answer", 20_000, true),
    acceptedAnswers: stringList(question.acceptedAnswers ?? answer.acceptedAnswers, "Accepted answers"),
    solutionText: text(question.solutionText ?? solution.text ?? question.explanation, "Solution", 30_000, true),
    solutionSteps,
    markingScheme,
    tags: stringList(question.tags, "Tags", 50),
    status: status as QuestionStatus,
    isActive: question.isActive !== false,
    media: parsedMedia,
    source: {
      sourceType: text(source.sourceType ?? "Board Paper", "Source type", 60)!,
      year: Number.isInteger(source.year) ? Number(source.year) : (years as number[])[0] ?? null,
      examSession: text(source.examSession, "Examination session", 50, true),
      paperName: text(source.paperName, "Paper name", 150, true),
      questionPaperCode: text(source.questionPaperCode, "Paper code", 80, true),
      originalFileName: text(source.originalFileName, "Original file name", 255, true),
      pageNumber: Number.isInteger(source.pageNumber) && Number(source.pageNumber) > 0 ? Number(source.pageNumber) : null,
    },
    visibility: question.visibility === "SHARED" ? QuestionVisibility.SHARED : QuestionVisibility.INSTITUTE,
  }
}

async function ensureTaxonomy(
  tx: Prisma.TransactionClient,
  question: ReturnType<typeof normalizeQuestion>,
) {
  const board = await tx.board.upsert({
    where: { code: question.boardCode },
    create: { code: question.boardCode, name: question.boardName },
    update: { name: question.boardName },
  })
  const boardClass = await tx.boardClass.upsert({
    where: {
      boardId_standard_stream: {
        boardId: board.id,
        standard: question.standard,
        stream: question.stream || "",
      },
    },
    create: { boardId: board.id, standard: question.standard, stream: question.stream || "" },
    update: {},
  })
  const subject = await tx.boardSubject.upsert({
    where: {
      boardClassId_name_medium: {
        boardClassId: boardClass.id,
        name: question.subjectName,
        medium: question.medium,
      },
    },
    create: {
      boardClassId: boardClass.id,
      name: question.subjectName,
      code: question.subjectCode,
      medium: question.medium,
    },
    update: { code: question.subjectCode },
  })
  const chapter = question.chapterName
    ? await tx.boardChapter.upsert({
        where: { subjectId_name: { subjectId: subject.id, name: question.chapterName } },
        create: { subjectId: subject.id, name: question.chapterName, chapterNumber: question.chapterNumber },
        update: { chapterNumber: question.chapterNumber },
      })
    : null
  const topic = question.topic && chapter
    ? await tx.boardTopic.upsert({
        where: { chapterId_name: { chapterId: chapter.id, name: question.topic } },
        create: { chapterId: chapter.id, name: question.topic },
        update: {},
      })
    : null
  return {
    boardId: board.id,
    boardClassId: boardClass.id,
    subjectId: subject.id,
    chapterId: chapter?.id ?? null,
    topicId: topic?.id ?? null,
  }
}

async function instituteAccess(headers: IncomingHttpHeaders, instituteId: string, write = false) {
  const user = await requireUser(headers)
  const membership = await requireMembership(user.id, instituteId, write ? MUTATING_ROLES : VIEW_ROLES)
  return { user, membership }
}

function questionVisibilityWhere(instituteId: string): Prisma.BankQuestionWhereInput {
  return { OR: [{ instituteId }, { visibility: QuestionVisibility.SHARED }] }
}

async function canEditQuestion(questionId: string, instituteId: string, userId: string, role: MembershipRole) {
  const question = await prisma.bankQuestion.findFirst({
    where: { id: questionId, instituteId },
    include: { sources: { orderBy: { createdAt: "asc" } } },
  })
  if (!question) fail(404, "Question not found.")
  if (role === MembershipRole.CONDUCTOR && question.createdById !== userId) fail(403, "You may only edit questions you added.")
  return question
}

function filterWhere(params: URLSearchParams, instituteId: string): Prisma.BankQuestionWhereInput {
  const where: Prisma.BankQuestionWhereInput = questionVisibilityWhere(instituteId)
  const standard = Number(params.get("class"))
  if ([10, 11, 12].includes(standard)) where.standard = standard
  const fields: [string, keyof Prisma.BankQuestionWhereInput][] = [
    ["stream", "stream"], ["subject", "subjectName"], ["medium", "medium"],
    ["chapter", "chapterName"], ["topic", "topic"], ["type", "questionType"],
    ["difficulty", "difficulty"], ["status", "status"], ["sourceType", "sources"],
  ]
  for (const [param, field] of fields) {
    const value = params.get(param)?.trim()
    if (!value || field === "sources") continue
    ;(where as Record<string, unknown>)[field] = field === "questionType" && value.includes(",")
      ? { in: value.split(",").map((item) => item.trim()).filter(Boolean) }
      : value
  }
  const year = Number(params.get("year"))
  if (Number.isInteger(year) && year >= 1900 && year <= 2200) where.yearAsked = { has: year }
  const marks = Number(params.get("marks"))
  if (Number.isFinite(marks) && marks > 0) where.marks = marks
  const query = params.get("q")?.trim()
  if (query) where.originalText = { contains: query, mode: "insensitive" }
  const sourceType = params.get("sourceType")?.trim()
  if (sourceType) where.sources = { some: { sourceType } }
  if (params.get("activeOnly") === "true") where.isActive = true
  return where
}

function publicQuestion<T extends { favoriteUserIds?: string[] }>(question: T, userId: string) {
  const { favoriteUserIds = [], ...publicData } = question
  return { ...publicData, isFavorite: favoriteUserIds.includes(userId) }
}

function paperQuestionSnapshot(question: {
  id: string
  boardName: string
  boardCode: string
  standard: number
  stream: string | null
  medium: string
  subjectName: string
  chapterName: string | null
  chapterNumber: number | null
  topic: string | null
  originalText: string
  formattedText: string | null
  questionType: string
  marks: number
  difficulty: string | null
  questionNumber: string | null
  options: Prisma.JsonValue | null
  subQuestions: Prisma.JsonValue | null
  answerText: string | null
  acceptedAnswers: string[]
  solutionText: string | null
  solutionSteps: Prisma.JsonValue | null
  markingScheme: Prisma.JsonValue | null
  tags: string[]
  media: { kind: string; url: string; label: string | null }[]
  sources: { sourceType: string; year: number | null; examSession: string | null; paperName: string | null; questionPaperCode: string | null; originalFileName: string | null; pageNumber: number | null }[]
}) {
  return {
    id: question.id,
    board: { name: question.boardName, code: question.boardCode },
    class: question.standard,
    stream: question.stream,
    medium: question.medium,
    subject: { name: question.subjectName },
    chapter: question.chapterName ? { name: question.chapterName, chapterNumber: question.chapterNumber } : null,
    topic: question.topic,
    questionText: { original: question.originalText, formatted: question.formattedText },
    questionType: question.questionType,
    marks: question.marks,
    difficulty: question.difficulty,
    questionNumber: question.questionNumber,
    options: question.options,
    subQuestions: question.subQuestions,
    answer: { text: question.answerText, acceptedAnswers: question.acceptedAnswers },
    solution: { text: question.solutionText, steps: question.solutionSteps },
    markingScheme: question.markingScheme,
    tags: question.tags,
    media: question.media,
    source: question.sources,
  }
}

export async function dispatchQuestionBankRequest(
  request: PlatformRequest,
  path: string,
  body: RecordValue,
): Promise<{ status: number; json: unknown } | null> {
  const route = /^\/question-bank\/([a-f\d]{24})(?:\/(.*))?$/.exec(path)
  if (!route) return null
  const instituteId = route[1]
  if (!validId(instituteId)) fail(400, "Invalid institute ID.")
  const subpath = route[2] ?? ""
  const method = request.method.toUpperCase()
  const url = new URL(request.url, "http://localhost")
  const { user, membership } = await instituteAccess(request.headers, instituteId, method !== "GET" && !subpath.endsWith("/favorite"))

  if (subpath === "stats" && method === "GET") {
    const where = questionVisibilityWhere(instituteId)
    const [total, approved, pending, subjects, chapters, papers, importRows] = await Promise.all([
      prisma.bankQuestion.count({ where }),
      prisma.bankQuestion.count({ where: { ...where, status: "APPROVED", isActive: true } }),
      prisma.bankQuestion.count({ where: { ...where, status: { in: ["PENDING", "DRAFT"] } } }),
      prisma.bankQuestion.findMany({ where, select: { subjectName: true }, distinct: ["subjectName"] }),
      prisma.bankQuestion.findMany({ where: { ...where, chapterName: { not: null } }, select: { chapterName: true }, distinct: ["chapterName"] }),
      prisma.generatedPaper.count({ where: { instituteId } }),
      prisma.questionSource.findMany({
        where: { instituteId },
        select: { originalFileName: true, year: true, examSession: true, paperName: true },
        distinct: ["originalFileName", "year", "examSession", "paperName"],
      }),
    ])
    return { status: 200, json: { total, approved, pending, subjects: subjects.length, chapters: chapters.length, importedPapers: importRows.length, generatedPapers: papers } }
  }

  if (subpath === "subjects" && method === "GET") {
    const rows = await prisma.bankQuestion.findMany({
      where: questionVisibilityWhere(instituteId),
      select: { subjectName: true, subjectCode: true, standard: true, stream: true, medium: true },
      distinct: ["subjectName", "standard", "stream", "medium"],
      orderBy: { subjectName: "asc" },
    })
    return { status: 200, json: { subjects: rows } }
  }

  if (subpath === "chapters" && method === "GET") {
    const subject = url.searchParams.get("subject")?.trim()
    const standard = Number(url.searchParams.get("class"))
    const rows = await prisma.bankQuestion.findMany({
      where: { ...questionVisibilityWhere(instituteId), ...(subject ? { subjectName: subject } : {}), ...([10, 11, 12].includes(standard) ? { standard } : {}), chapterName: { not: null } },
      select: { chapterName: true, chapterNumber: true, subjectName: true },
      distinct: ["chapterName", "subjectName"],
      orderBy: [{ subjectName: "asc" }, { chapterNumber: "asc" }],
    })
    return { status: 200, json: { chapters: rows } }
  }

  if (subpath === "questions" && method === "GET") {
    const page = Math.max(1, Math.min(100_000, Number(url.searchParams.get("page")) || 1))
    const pageSize = Math.max(1, Math.min(100, Number(url.searchParams.get("pageSize")) || 20))
    const where = filterWhere(url.searchParams, instituteId)
    const [questions, total] = await Promise.all([
      prisma.bankQuestion.findMany({
        where,
        include: { sources: { orderBy: { year: "desc" } }, media: true },
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.bankQuestion.count({ where }),
    ])
    return { status: 200, json: { questions: questions.map((question) => publicQuestion(question, user.id)), page, pageSize, total, pageCount: Math.ceil(total / pageSize) } }
  }

  if (subpath === "questions" && method === "POST") {
    const items = Array.isArray(body.questions) ? body.questions : [body.question ?? body]
    if (items.length < 1 || items.length > 200) fail(400, "Save between 1 and 200 questions at a time.")
    const prepared = items.map(normalizeQuestion)
    if (prepared.some((question) => question.visibility === QuestionVisibility.SHARED) &&
        membership.role !== MembershipRole.OWNER && membership.role !== MembershipRole.ADMIN) {
      fail(403, "Only institute owners and admins can add shared questions.")
    }
    const saved = await prisma.$transaction(async (tx) => {
      const result = []
      let createdCount = 0
      let linkedSources = 0
      for (const item of prepared) {
        const { source, media, visibility, ...data } = item
        const taxonomyIds = await ensureTaxonomy(tx, item)
        const duplicate = visibility === QuestionVisibility.INSTITUTE
          ? await tx.bankQuestion.findFirst({
              where: {
                instituteId,
                boardCode: item.boardCode,
                standard: item.standard,
                medium: item.medium,
                subjectName: item.subjectName,
                originalText: item.originalText,
              },
              select: { id: true },
            })
          : null
        if (duplicate) {
          const sameSource = await tx.questionSource.findFirst({
            where: {
              questionId: duplicate.id,
              instituteId,
              sourceType: source.sourceType,
              year: source.year,
              examSession: source.examSession,
              paperName: source.paperName,
              questionPaperCode: source.questionPaperCode,
              originalFileName: source.originalFileName,
              pageNumber: source.pageNumber,
            },
            select: { id: true },
          })
          if (!sameSource) {
            await tx.questionSource.create({
              data: { ...source, questionId: duplicate.id, instituteId, createdById: user.id },
            })
            linkedSources++
          }
          result.push(duplicate)
          continue
        }
        const question = await tx.bankQuestion.create({
          data: {
            ...data,
            ...taxonomyIds,
            visibility,
            instituteId: visibility === QuestionVisibility.SHARED ? null : instituteId,
            createdById: user.id,
          },
        })
        await tx.questionSource.create({
          data: {
            ...source,
            questionId: question.id,
            instituteId,
            createdById: user.id,
          },
        })
        if (media.length) {
          await tx.questionMedia.createMany({
            data: media.map((entry) => ({ ...entry, questionId: question.id })),
          })
        }
        result.push(question)
        createdCount++
      }
      return { questions: result, createdCount, linkedSources }
    })
    return {
      status: 201,
      json: { questions: saved.questions, count: saved.createdCount, linkedSources: saved.linkedSources },
    }
  }

  if (subpath === "questions/bulk-approve" && method === "POST") {
    const ids = stringList(body.ids, "Question IDs", 200)
    if (!ids.length || ids.some((id) => !validId(id))) fail(400, "Select valid question IDs.")
    const result = await prisma.bankQuestion.updateMany({
      where: { id: { in: ids }, ...questionVisibilityWhere(instituteId), ...(membership.role === MembershipRole.CONDUCTOR ? { createdById: user.id } : {}) },
      data: { status: "APPROVED" },
    })
    return { status: 200, json: { approved: result.count } }
  }

  if (subpath === "questions/bulk-delete" && method === "POST") {
    const ids = stringList(body.ids, "Question IDs", 200)
    if (!ids.length || ids.some((id) => !validId(id))) fail(400, "Select valid question IDs.")
    const result = await prisma.bankQuestion.deleteMany({
      where: { id: { in: ids }, instituteId, ...(membership.role === MembershipRole.CONDUCTOR ? { createdById: user.id } : {}) },
    })
    return { status: 200, json: { deleted: result.count } }
  }

  const questionRoute = /^questions\/([a-f\d]{24})$/.exec(subpath)
  if (questionRoute && method === "GET") {
    const question = await prisma.bankQuestion.findFirst({
      where: { id: questionRoute[1], ...questionVisibilityWhere(instituteId) },
      include: { sources: { orderBy: { year: "desc" } }, media: true },
    })
    if (!question) fail(404, "Question not found.")
    return { status: 200, json: { question: publicQuestion(question, user.id) } }
  }

  if (questionRoute && ["PUT", "PATCH", "DELETE"].includes(method)) {
    const existing = await canEditQuestion(questionRoute[1], instituteId, user.id, membership.role)
    if (method === "DELETE") {
      await prisma.bankQuestion.delete({ where: { id: existing.id } })
      return { status: 200, json: { deleted: true } }
    }
    const prepared = normalizeQuestion({ ...existing, ...body, source: body.source ?? {} })
    const { source, media, visibility, ...data } = prepared
    await prisma.$transaction(async (tx) => {
      const taxonomyIds = await ensureTaxonomy(tx, prepared)
      await tx.bankQuestion.update({ where: { id: existing.id }, data: { ...data, ...taxonomyIds, visibility } })
      const currentSource = existing.sources[0]
      if (currentSource) {
        await tx.questionSource.update({ where: { id: currentSource.id }, data: source })
      } else {
        await tx.questionSource.create({ data: { ...source, questionId: existing.id, instituteId, createdById: user.id } })
      }
      await tx.questionMedia.deleteMany({ where: { questionId: existing.id } })
      if (media.length) await tx.questionMedia.createMany({ data: media.map((entry) => ({ ...entry, questionId: existing.id })) })
    })
    return { status: 200, json: { updated: true } }
  }

  const favoriteRoute = /^questions\/([a-f\d]{24})\/favorite$/.exec(subpath)
  if (favoriteRoute && method === "POST") {
    const question = await prisma.bankQuestion.findFirst({
      where: { id: favoriteRoute[1], ...questionVisibilityWhere(instituteId) },
      select: { id: true, favoriteUserIds: true },
    })
    if (!question) fail(404, "Question not found.")
    const favoriteUserIds = question.favoriteUserIds.includes(user.id)
      ? question.favoriteUserIds.filter((id) => id !== user.id)
      : [...question.favoriteUserIds, user.id]
    await prisma.bankQuestion.update({ where: { id: question.id }, data: { favoriteUserIds } })
    return { status: 200, json: { favorite: favoriteUserIds.includes(user.id) } }
  }

  if (subpath === "generate" && method === "POST") {
    const standard = body.standard
    if (standard !== 10 && standard !== 11 && standard !== 12) fail(400, "Class must be 10, 11, or 12.")
    const totalMarks = body.totalMarks
    const questionCount = body.questionCount
    if (typeof totalMarks !== "number" || !Number.isFinite(totalMarks) || totalMarks <= 0) fail(400, "Total marks must be greater than 0.")
    if (!Number.isInteger(questionCount) || Number(questionCount) < 1 || Number(questionCount) > 100) fail(400, "Question count must be between 1 and 100.")
    const subjectName = text(body.subjectName, "Subject", 100)!
    const medium = text(body.medium, "Medium", 50)!
    const types = stringList(body.questionTypes, "Question types", 20)
    const chapters = stringList(body.chapters, "Chapters", 100)
    const topics = stringList(body.topics, "Topics", 100)
    const yearFrom = body.yearFrom == null || body.yearFrom === "" ? null : Number(body.yearFrom)
    const yearTo = body.yearTo == null || body.yearTo === "" ? null : Number(body.yearTo)
    if ((yearFrom !== null && (!Number.isInteger(yearFrom) || yearFrom < 1900 || yearFrom > 2200)) ||
        (yearTo !== null && (!Number.isInteger(yearTo) || yearTo < 1900 || yearTo > 2200)) ||
        (yearFrom !== null && yearTo !== null && yearFrom > yearTo)) fail(400, "Choose a valid examination year range.")
    const sourceType = text(body.sourceType, "Source type", 60, true)
    const difficultyDistribution = body.difficultyDistribution && typeof body.difficultyDistribution === "object" && !Array.isArray(body.difficultyDistribution)
      ? body.difficultyDistribution as Record<string, unknown> : {}
    const difficultyValues = ["easy", "medium", "hard"].map((level) => Number(difficultyDistribution[level] ?? 0))
    if (difficultyValues.some((value) => !Number.isInteger(value) || value < 0 || value > 100) ||
        difficultyValues.some((value) => value > 0) && difficultyValues.reduce((sum, value) => sum + value, 0) !== 100) {
      fail(400, "Difficulty percentages must be whole numbers that add up to 100.")
    }
    const marksDistribution = body.marksDistribution && typeof body.marksDistribution === "object" && !Array.isArray(body.marksDistribution)
      ? body.marksDistribution as Record<string, unknown> : {}
    const markValues = [1, 2, 3, 4, 5, 6, 8, 10]
    const markPercentages = markValues.map((mark) => Number(marksDistribution[String(mark)] ?? 0))
    if (markPercentages.some((value) => !Number.isInteger(value) || value < 0 || value > 100) ||
        markPercentages.some((value) => value > 0) && markPercentages.reduce((sum, value) => sum + value, 0) !== 100) {
      fail(400, "Marks percentages must be whole numbers that add up to 100.")
    }
    const chapterDistribution = Array.isArray(body.chapterDistribution) ? body.chapterDistribution : []
    const normalizedChapterDistribution = chapterDistribution.map((entry) => {
      const item = asRecord(entry, "Chapter distribution")
      const chapter = text(item.chapter, "Distribution chapter", 150)!
      const percentage = item.percentage
      if (typeof percentage !== "number" || !Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
        fail(400, "Chapter percentages must be whole numbers between 0 and 100.")
      }
      return { chapter, percentage }
    })
    if (normalizedChapterDistribution.length &&
        normalizedChapterDistribution.reduce((sum, item) => sum + item.percentage, 0) !== 100) {
      fail(400, "Chapter distribution percentages must add up to 100.")
    }
    const where: Prisma.BankQuestionWhereInput = {
      ...questionVisibilityWhere(instituteId),
      status: "APPROVED",
      isActive: true,
      standard,
      subjectName,
      medium,
      ...(body.stream ? { stream: text(body.stream, "Stream", 40)! } : {}),
      ...(types.length ? { questionType: { in: types } } : {}),
      ...(markPercentages.some((value) => value > 0) ? { marks: { in: markValues.filter((_, index) => markPercentages[index] > 0) } } : {}),
      ...(chapters.length ? { chapterName: { in: chapters } } : {}),
      ...(topics.length ? { topic: { in: topics } } : {}),
      ...(sourceType ? { sources: { some: { sourceType } } } : {}),
    }
    const allCandidates = await prisma.bankQuestion.findMany({
      where,
      include: { sources: true, media: true },
      orderBy: { updatedAt: "desc" },
      take: 1000,
    })
    const pool = allCandidates.filter((question) => {
      const years = question.yearAsked.length ? question.yearAsked : question.sources.map((source) => source.year).filter((year): year is number => year !== null)
      return (!yearFrom || years.some((year) => year >= yearFrom)) &&
        (!yearTo || years.some((year) => year <= yearTo)) &&
        (!yearFrom || !yearTo || years.some((year) => year >= yearFrom && year <= yearTo))
    })
    const difficultyTargets: Record<string, number> = {}
    if (difficultyValues.some((value) => value > 0)) {
      const rawTargets = ["easy", "medium", "hard"].map((level, index) => ({
        level, raw: Number(questionCount) * difficultyValues[index] / 100,
      }))
      rawTargets.forEach(({ level, raw }) => { difficultyTargets[level] = Math.floor(raw) })
      let left = Number(questionCount) - Object.values(difficultyTargets).reduce((sum, value) => sum + value, 0)
      rawTargets.sort((a, b) => (b.raw - Math.floor(b.raw)) - (a.raw - Math.floor(a.raw)))
      for (let index = 0; index < left; index++) difficultyTargets[rawTargets[index % rawTargets.length].level]++
    }
    const chapterTargets = new Map(normalizedChapterDistribution.map((item) => [item.chapter, totalMarks * item.percentage / 100]))
    const marksTargets = new Map(markValues
      .map((mark, index) => [mark, totalMarks * markPercentages[index] / 100] as const)
      .filter(([, target]) => target > 0))
    const selected: typeof pool = []
    const remaining = [...pool].sort(() => Math.random() - 0.5)
    let marks = 0
    while (selected.length < Number(questionCount) && remaining.length) {
      const candidateIndex = remaining.reduce((bestIndex, question, index) => {
        if (marks + question.marks > Number(totalMarks)) return bestIndex
        const difficultyNeed = Math.max(0, (difficultyTargets[question.difficulty || ""] || 0) -
          selected.filter((item) => item.difficulty === question.difficulty).length)
        const chapterTarget = chapterTargets.get(question.chapterName || "") || 0
        const chapterMarks = selected.filter((item) => item.chapterName === question.chapterName).reduce((sum, item) => sum + item.marks, 0)
        const chapterNeed = chapterTarget > chapterMarks ? Math.min(1, (chapterTarget - chapterMarks) / Math.max(chapterTarget, 1)) : 0
        const marksTarget = marksTargets.get(question.marks) || 0
        const marksSoFar = selected.filter((item) => item.marks === question.marks).reduce((sum, item) => sum + item.marks, 0)
        const marksNeed = marksTarget > marksSoFar ? (marksTarget - marksSoFar) / marksTarget : 0
        const score = difficultyNeed / Math.max(difficultyTargets[question.difficulty || ""] || 1, 1) + chapterNeed + marksNeed
        if (score > bestIndex.score) return { index, score }
        return bestIndex
      }, { index: -1, score: -1 }).index
      if (candidateIndex < 0) break
      const [candidate] = remaining.splice(candidateIndex, 1)
      selected.push(candidate)
      marks += candidate.marks
    }
    const unmet: string[] = []
    if (selected.length !== Number(questionCount)) unmet.push(`Requested ${questionCount} questions; only ${selected.length} fit the selected marks and filters.`)
    if (Math.abs(marks - Number(totalMarks)) >= 0.0001) unmet.push(`Requested ${totalMarks} marks; selected questions total ${marks}.`)
    for (const [level, target] of Object.entries(difficultyTargets)) {
      const actual = selected.filter((question) => question.difficulty === level).length
      if (actual !== target) unmet.push(`Difficulty target ${level}: ${target} questions requested, ${actual} selected.`)
    }
    if (chapterTargets.size) {
      const largestSelectedMark = Math.max(0, ...selected.map((question) => question.marks))
      for (const [chapter, target] of chapterTargets) {
        const actual = selected.filter((question) => question.chapterName === chapter).reduce((sum, question) => sum + question.marks, 0)
        if (Math.abs(actual - target) > largestSelectedMark) {
          unmet.push(`Chapter target ${chapter}: about ${target} marks requested, ${actual} selected.`)
        }
      }
    }
    for (const [mark, target] of marksTargets) {
      const actual = selected.filter((question) => question.marks === mark).reduce((sum, question) => sum + question.marks, 0)
      if (Math.abs(actual - target) > 0.0001) {
        unmet.push(`Marks distribution target ${mark}-mark questions: ${target} marks requested, ${actual} selected.`)
      }
    }
    const exact = selected.length === Number(questionCount) && Math.abs(marks - Number(totalMarks)) < 0.0001
    return {
      status: 200,
      json: {
        questions: selected.map((question) => ({ ...publicQuestion(question, user.id), snapshot: paperQuestionSnapshot(question) })),
        totalMarks: marks,
        complete: exact && unmet.length === 0,
        unmetRequirements: unmet,
      },
    }
  }

  if (subpath === "papers" && method === "GET") {
    const papers = await prisma.generatedPaper.findMany({
      where: { instituteId },
      include: {
        createdBy: { select: { name: true } },
        questions: { orderBy: { position: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      take: Math.max(1, Math.min(100, Number(url.searchParams.get("pageSize")) || 50)),
    })
    return { status: 200, json: { papers } }
  }

  if (subpath === "papers" && method === "POST") {
    const ids = stringList(body.questionIds, "Question IDs", 100)
    if (!ids.length) fail(400, "Add at least one approved question to the paper.")
    if (new Set(ids).size !== ids.length || ids.some((id) => !validId(id))) fail(400, "Question IDs must be unique valid IDs.")
    const questionDetails = Array.isArray(body.questionSections) ? body.questionSections.map((entry) => {
      const detail = asRecord(entry, "Question ordering")
      const questionId = text(detail.questionId, "Question ID", 40)!
      if (!ids.includes(questionId)) fail(400, "Question ordering contains an unselected question.")
      return {
        questionId,
        section: text(detail.section, "Section", 100, true),
        questionNumber: text(detail.questionNumber, "Question number", 50, true),
      }
    }) : []
    if (new Set(questionDetails.map((detail) => detail.questionId)).size !== questionDetails.length) {
      fail(400, "Question ordering must not repeat question IDs.")
    }
    const standard = body.standard
    if (standard !== 10 && standard !== 11 && standard !== 12) fail(400, "Class must be 10, 11, or 12.")
    const subjectName = text(body.subjectName, "Subject", 100)!
    const medium = text(body.medium, "Medium", 50)!
    const questions = await prisma.bankQuestion.findMany({
          where: {
            id: { in: ids },
            ...questionVisibilityWhere(instituteId),
            status: "APPROVED",
            isActive: true,
            standard,
            subjectName,
            medium,
          },
          include: { sources: true, media: true },
        })
    if (questions.length !== ids.length) fail(409, "Some selected questions are unavailable, inactive, or not approved.")
    const questionsById = new Map(questions.map((question) => [question.id, question]))
    const orderedQuestions = ids.map((id) => questionsById.get(id)!)
    const totalMarks = orderedQuestions.reduce((sum, question) => sum + question.marks, 0)
    if (typeof body.totalMarks === "number" && Math.abs(totalMarks - body.totalMarks) > 0.0001) fail(400, "Paper total marks do not match the selected question marks.")
    const title = text(body.title, "Paper name", 160)!
    const paper = await prisma.generatedPaper.create({
      data: {
        instituteId,
        createdById: user.id,
        title,
        standard,
        stream: text(body.stream, "Stream", 40, true),
        subjectName,
        medium,
        totalMarks,
        durationMinutes: Number.isInteger(body.durationMinutes) && Number(body.durationMinutes) > 0 ? Number(body.durationMinutes) : 180,
        mode: text(body.mode ?? "MANUAL", "Paper mode", 20)!,
        instructions: text(body.instructions, "Instructions", 5000, true),
        header: text(body.header, "Paper header", 1000, true),
        footer: text(body.footer, "Paper footer", 1000, true),
        questions: {
          create: orderedQuestions.map((question, index) => {
            const detail = questionDetails.find((item) => item.questionId === question.id)
            const questionSnapshot = paperQuestionSnapshot(question)
            if (detail?.questionNumber) questionSnapshot.questionNumber = detail.questionNumber
            return {
            sourceQuestionId: question.id,
            position: index,
            section: detail?.section ?? null,
            questionSnapshot,
            }
          }),
        },
      },
      include: { questions: { orderBy: { position: "asc" } } },
    })
    return { status: 201, json: { paper } }
  }

  const paperRoute = /^papers\/([a-f\d]{24})(?:\/(duplicate))?$/.exec(subpath)
  if (paperRoute && method === "GET") {
    const paper = await prisma.generatedPaper.findFirst({
      where: { id: paperRoute[1], instituteId },
      include: { questions: { orderBy: { position: "asc" } } },
    })
    if (!paper) fail(404, "Generated paper not found.")
    return { status: 200, json: { paper } }
  }
  if (paperRoute && paperRoute[2] === "duplicate" && method === "POST") {
    const original = await prisma.generatedPaper.findFirst({
      where: { id: paperRoute[1], instituteId },
      include: { questions: { orderBy: { position: "asc" } } },
    })
    if (!original) fail(404, "Generated paper not found.")
    const copy = await prisma.generatedPaper.create({
      data: {
        instituteId,
        createdById: user.id,
        title: `${original.title} (copy)`.slice(0, 160),
        standard: original.standard,
        stream: original.stream,
        subjectName: original.subjectName,
        medium: original.medium,
        totalMarks: original.totalMarks,
        durationMinutes: original.durationMinutes,
        mode: original.mode,
        instructions: original.instructions,
        header: original.header,
        footer: original.footer,
        questions: {
          create: original.questions.map((question) => ({
            position: question.position,
            section: question.section,
            questionSnapshot: jsonValue(question.questionSnapshot, "Question snapshot") ?? {},
            sourceQuestionId: question.sourceQuestionId,
          })),
        },
      },
      include: { questions: { orderBy: { position: "asc" } } },
    })
    return { status: 201, json: { paper: copy } }
  }
  if (paperRoute && method === "DELETE") {
    const result = await prisma.generatedPaper.deleteMany({
      where: { id: paperRoute[1], instituteId, ...(membership.role === MembershipRole.CONDUCTOR ? { createdById: user.id } : {}) },
    })
    if (result.count !== 1) fail(404, "Generated paper not found.")
    return { status: 200, json: { deleted: true } }
  }

  fail(404, "Question Bank endpoint not found.")
}
