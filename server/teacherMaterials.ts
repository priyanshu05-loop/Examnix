import { randomUUID } from "node:crypto"
import { del, get, put } from "@vercel/blob"
import { MembershipRole, StudyMaterialStatus, type Prisma } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import { requireTeacherPermission, teacherPermissions } from "./teacherPermissions.js"
import type { PlatformRequest } from "./platform.js"

type JsonRecord = Record<string, unknown>
type PlatformResult = {
  status: number
  headers?: Record<string, string>
  json?: unknown
  body?: Buffer
}

const CATEGORIES = new Set([
  "Class Notes",
  "DPP",
  "Assignments",
  "PYQs",
  "Important Questions",
  "Formula Sheets",
  "Revision Notes",
  "Practice Questions",
  "Practice Papers",
  "Mock Tests",
  "Other",
])
// Vercel Functions cap incoming request bodies at about 4.5 MB. Keep this
// endpoint just below that ceiling so teacher uploads reach our validator.
export const MAX_STUDY_MATERIAL_BYTES = 4_500_000
const MAX_JSON_PDF_SIZE = 2 * 1024 * 1024
type MaterialMetadata = Pick<
  Prisma.StudyMaterialUncheckedCreateInput,
  "title" | "description" | "standard" | "subject" | "batch" | "category" |
  "academicYear" | "pyqYear" | "chapter" | "tags" | "allowDownload" | "scheduledAt"
>

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function text(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") fail(400, `${label} is required.`)
  const result = value.trim()
  if (!result || result.length > maxLength) fail(400, `${label} must be between 1 and ${maxLength} characters.`)
  return result
}

function optionalText(value: unknown, label: string, maxLength: number): string | null {
  if (value == null || value === "") return null
  if (typeof value !== "string" || value.trim().length > maxLength) fail(400, `${label} is too long.`)
  return value.trim() || null
}

function objectBody(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "A JSON object is required.")
  return value as JsonRecord
}

function noteFields(body: JsonRecord, required: boolean): Partial<MaterialMetadata> {
  const result: Partial<MaterialMetadata> = {}
  const textFields = [
    ["title", "Note title", 160],
    ["description", "Description", 2000],
    ["standard", "Standard", 80],
    ["subject", "Subject", 100],
    ["category", "Category", 40],
  ] as const
  for (const [field, label, maxLength] of textFields) {
    if (required || body[field] !== undefined) result[field] = text(body[field], label, maxLength)
  }
  if (result.category && !CATEGORIES.has(result.category as string)) fail(400, "Choose a supported study material category.")
  for (const [field, label, maxLength] of [
    ["batch", "Batch", 100],
    ["academicYear", "Academic year", 30],
    ["chapter", "Chapter or topic", 160],
  ] as const) {
    if (required || body[field] !== undefined) result[field] = optionalText(body[field], label, maxLength)
  }
  if (required || body.pyqYear !== undefined) {
    if (result.category === "PYQs" || body.category === "PYQs") {
      const year = body.pyqYear
      if (typeof year !== "number" || !Number.isInteger(year) || year < 1900 || year > 2200) {
        fail(400, "Enter a valid PYQ year between 1900 and 2200.")
      }
      result.pyqYear = year
    } else {
      result.pyqYear = null
    }
  }
  if (required || body.tags !== undefined) {
    if (body.tags == null) result.tags = []
    else if (!Array.isArray(body.tags) || body.tags.length > 20 ||
      !body.tags.every((tag) => typeof tag === "string" && tag.trim().length <= 40)) {
      fail(400, "Tags must be a list of up to 20 short labels.")
    } else {
      result.tags = [...new Set(body.tags.map((tag: string) => tag.trim()).filter(Boolean))]
    }
  }
  if (body.allowDownload !== undefined) {
    if (typeof body.allowDownload !== "boolean") fail(400, "Download permission must be true or false.")
    result.allowDownload = body.allowDownload
  }
  if (body.scheduledAt !== undefined) {
    if (body.scheduledAt == null || body.scheduledAt === "") result.scheduledAt = null
    else if (typeof body.scheduledAt !== "string" || !Number.isFinite(Date.parse(body.scheduledAt))) {
      fail(400, "Publication date must be a valid date and time.")
    } else {
      result.scheduledAt = new Date(body.scheduledAt)
    }
  }
  return result
}

function safeNote(note: {
  id: string
  title: string
  description: string
  standard: string
  subject: string
  batch: string | null
  category: string
  academicYear: string | null
  pyqYear: number | null
  chapter: string | null
  tags: string[]
  fileSize: number
  allowDownload: boolean
  status: StudyMaterialStatus
  scheduledAt: Date | null
  publishedAt: Date | null
  createdAt: Date
  updatedAt: Date
  teacher?: { name: string } | null
}) {
  return {
    ...note,
    fileType: "application/pdf",
    fileUrl: `/teacher/notes/${encodeURIComponent(note.id)}/file`,
    teacherName: note.teacher?.name,
  }
}

async function requireTeacher(instituteId: string, headers: PlatformRequest["headers"], changesNotes = false) {
  if (!/^[a-f\d]{24}$/i.test(instituteId)) fail(400, "Invalid institute ID.")
  const user = await requireUser(headers)
  const membership = await requireMembership(user.id, instituteId, [MembershipRole.CONDUCTOR])
  if (changesNotes) await requireTeacherPermission(user, membership, "notes")
  return user
}

async function requireNoteOwner(noteId: string, teacherId: string, instituteId: string) {
  if (!/^[a-f\d]{24}$/i.test(noteId)) fail(404, "Study material not found.")
  const note = await prisma.studyMaterial.findFirst({ where: { id: noteId, teacherId, instituteId } })
  if (!note) fail(404, "Study material not found.")
  return note
}

async function requireAssignment(
  instituteId: string,
  userId: string,
  standard: string,
  subject: string,
  batch: string | null,
): Promise<void> {
  const assignments = await prisma.teacherAssignment.findMany({
    where: {
      instituteId,
      userId,
      standard: { equals: standard, mode: "insensitive" },
      subject: { equals: subject, mode: "insensitive" },
    },
    select: { batch: true },
  })
  const allowed = assignments.some((assignment) =>
    assignment.batch == null || (batch != null && assignment.batch.toLowerCase() === batch.toLowerCase()),
  )
  if (!allowed) fail(403, "You are not assigned to this class, subject and batch.")
}

async function teacherScopeWhere(instituteId: string, userId: string): Promise<Prisma.StudyMaterialWhereInput> {
  const assignments = await prisma.teacherAssignment.findMany({
    where: { instituteId, userId },
    select: { standard: true, subject: true, batch: true },
  })
  return {
    OR: assignments.map((assignment): Prisma.StudyMaterialWhereInput => {
      const conditions: Prisma.StudyMaterialWhereInput[] = [
        { standard: { equals: assignment.standard, mode: "insensitive" } },
        { subject: { equals: assignment.subject, mode: "insensitive" } },
      ]
      if (assignment.batch) conditions.push({ batch: { equals: assignment.batch, mode: "insensitive" } })
      return { AND: conditions }
    }),
  }
}

async function readFile(storageKey: string): Promise<Buffer> {
  try {
    const token = getEnv("BLOB_READ_WRITE_TOKEN")
    if (!token || /^https?:\/\//i.test(token)) fail(503, "Private study material storage is not configured.")
    const blob = await get(storageKey, { token, access: "private" })
    if (!blob || blob.statusCode !== 200) fail(404, "Study material file not found.")
    return Buffer.from(await new Response(blob.stream).arrayBuffer())
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error
    console.error("Could not retrieve a study material file.", error)
    fail(502, "Study material could not be loaded.")
  }
}

function fileResponse(note: { id: string; title: string; storageKey: string; allowDownload: boolean }, download: boolean, bytes: Buffer): PlatformResult {
  if (download && !note.allowDownload) fail(403, "Downloading this study material is not permitted.")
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
}

async function teacherFile(
  instituteId: string,
  noteId: string,
  request: PlatformRequest,
  download: boolean,
): Promise<PlatformResult> {
  const user = await requireTeacher(instituteId, request.headers)
  const note = await requireNoteOwner(noteId, user.id, instituteId)
  await requireAssignment(instituteId, user.id, note.standard, note.subject, note.batch)
  return fileResponse(note, download, await readFile(note.storageKey))
}

async function saveNote(instituteId: string, request: PlatformRequest, body: JsonRecord, bytes: Buffer) {
  const user = await requireTeacher(instituteId, request.headers, true)
  const fields = noteFields(body, true)
  await requireAssignment(
    instituteId,
    user.id,
    fields.standard as string,
    fields.subject as string,
    fields.batch as string | null,
  )
  if (!bytes.length || bytes.length > MAX_STUDY_MATERIAL_BYTES || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    fail(400, "The uploaded file must be a valid PDF no larger than 4.5 MB.")
  }
  const token = getEnv("BLOB_READ_WRITE_TOKEN")
  if (!token || /^https?:\/\//i.test(token)) fail(503, "Private study material storage is not configured.")
  const storageKey = `study-materials/${instituteId}/${randomUUID()}.pdf`
  let uploadedPath = ""
  try {
    const blob = await put(storageKey, bytes, {
      token,
      access: "private",
      addRandomSuffix: false,
      contentType: "application/pdf",
      cacheControlMaxAge: 0,
    })
    uploadedPath = blob.pathname
    const data: Prisma.StudyMaterialUncheckedCreateInput = {
      instituteId,
      teacherId: user.id,
      storageKey: uploadedPath,
      fileSize: bytes.length,
      title: fields.title || fail(400, "Note title is required."),
      description: fields.description || fail(400, "Description is required."),
      standard: fields.standard || fail(400, "Standard is required."),
      subject: fields.subject || fail(400, "Subject is required."),
      category: fields.category || fail(400, "Category is required."),
      batch: fields.batch ?? null,
      academicYear: fields.academicYear ?? null,
      pyqYear: fields.pyqYear ?? null,
      chapter: fields.chapter ?? null,
      tags: fields.tags ?? [],
      allowDownload: fields.allowDownload ?? true,
      scheduledAt: fields.scheduledAt ?? null,
    }
    const note = await prisma.studyMaterial.create({
      data,
      include: { teacher: { select: { name: true } } },
    })
    return { note: safeNote(note) }
  } catch (error) {
    if (uploadedPath) {
      try {
        await del(uploadedPath, { token })
      } catch (cleanupError) {
        console.error("Could not clean up an unlinked study material file.", cleanupError)
      }
    }
    throw error
  }
}

async function uploadNote(instituteId: string, request: PlatformRequest, body: JsonRecord) {
  if (typeof body.fileBase64 !== "string" ||
      body.fileBase64.length > Math.ceil(MAX_JSON_PDF_SIZE * 4 / 3) + 8 ||
      !/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/.test(body.fileBase64)) {
    fail(400, "Choose a valid PDF no larger than 2 MB. Use the direct PDF upload route for larger files.")
  }
  const bytes = Buffer.from(body.fileBase64, "base64")
  if (!bytes.length || bytes.length > MAX_JSON_PDF_SIZE || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    fail(400, "The uploaded file must be a valid PDF no larger than 2 MB.")
  }
  return await saveNote(instituteId, request, body, bytes)
}

export async function dispatchTeacherMaterialBinaryUpload(
  request: PlatformRequest,
  bytes: Buffer,
): Promise<PlatformResult> {
  if (request.method.toUpperCase() !== "POST") fail(405, "POST only.")
  if (!/^application\/pdf(?:\s*;|$)/i.test(String(request.headers["content-type"] || ""))) {
    fail(415, "The upload request must contain a PDF file.")
  }
  const url = new URL(request.url, "http://localhost")
  const instituteId = url.searchParams.get("instituteId") || ""
  if (!/^[a-f\d]{24}$/i.test(instituteId)) fail(400, "Invalid institute ID.")
  const metadataHeader = request.headers["x-study-material-metadata"]
  if (typeof metadataHeader !== "string" || metadataHeader.length > 16_000) {
    fail(400, "Study material details are missing or too long.")
  }
  let metadata: unknown
  try {
    metadata = JSON.parse(decodeURIComponent(metadataHeader))
  } catch {
    fail(400, "Study material details are invalid.")
  }
  const body = objectBody(metadata)
  return {
    status: 201,
    headers: { "Cache-Control": "no-store" },
    json: { note: await saveNote(instituteId, request, body, bytes) },
  }
}

async function teacherNotes(instituteId: string, request: PlatformRequest) {
  const user = await requireTeacher(instituteId, request.headers)
  const params = new URL(request.url, "http://localhost").searchParams
  const rawLimit = Number(params.get("limit") || 20)
  const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20
  const search = params.get("search")?.trim().slice(0, 100)
  const status = params.get("status")
  const scope = await teacherScopeWhere(instituteId, user.id)
  if (!("OR" in scope) || !scope.OR?.length) return { notes: [], nextCursor: null }
  const where: Prisma.StudyMaterialWhereInput = { instituteId, teacherId: user.id, AND: [scope] }
  const and: Prisma.StudyMaterialWhereInput[] = []
  for (const [param, field] of [
    ["subject", "subject"],
    ["standard", "standard"],
    ["category", "category"],
    ["academicYear", "academicYear"],
  ] as const) {
    const value = params.get(param)?.trim()
    if (value) and.push({ [field]: { equals: value, mode: "insensitive" } })
  }
  if (status) {
    if (!Object.values(StudyMaterialStatus).includes(status as StudyMaterialStatus)) fail(400, "Invalid publication status.")
    and.push({ status: status as StudyMaterialStatus })
  }
  if (search) {
    and.push({
      OR: [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
        { subject: { contains: search, mode: "insensitive" } },
        { standard: { contains: search, mode: "insensitive" } },
        { tags: { has: search } },
      ],
    })
  }
  if (and.length) where.AND = [...(where.AND as Prisma.StudyMaterialWhereInput[]), ...and]
  const cursor = params.get("cursor")
  if (cursor && !/^[a-f\d]{24}$/i.test(cursor)) fail(400, "Invalid study material cursor.")
  const notes = await prisma.studyMaterial.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { teacher: { select: { name: true } } },
  })
  const hasMore = notes.length > limit
  const page = notes.slice(0, limit).map(safeNote)
  return { notes: page, nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null }
}

async function teacherDashboard(instituteId: string, request: PlatformRequest) {
  const user = await requireTeacher(instituteId, request.headers)
  const scope = await teacherScopeWhere(instituteId, user.id)
  const [permissions, totalNotes, publishedNotes, draftNotes, assignments, recentUploads] = await Promise.all([
    teacherPermissions(user, instituteId),
    prisma.studyMaterial.count({ where: { instituteId, teacherId: user.id, AND: [scope] } }),
    prisma.studyMaterial.count({ where: { instituteId, teacherId: user.id, status: StudyMaterialStatus.PUBLISHED, AND: [scope] } }),
    prisma.studyMaterial.count({ where: { instituteId, teacherId: user.id, status: StudyMaterialStatus.DRAFT, AND: [scope] } }),
    prisma.teacherAssignment.findMany({
      where: { instituteId, userId: user.id },
      select: { standard: true, subject: true, batch: true },
    }),
    prisma.studyMaterial.findMany({
      where: { instituteId, teacherId: user.id, AND: [scope] },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { teacher: { select: { name: true } } },
    }),
  ])
  return {
    permissions,
    totalNotes,
    publishedNotes,
    draftNotes,
    assignedClasses: assignments,
    totalAssignedClasses: assignments.length,
    recentUploads: recentUploads.map(safeNote),
  }
}

export async function dispatchTeacherMaterialsRequest(
  request: PlatformRequest,
  path: string,
  bodyValue: unknown,
): Promise<PlatformResult | null> {
  const method = request.method.toUpperCase()
  const body = method === "GET" ? {} : objectBody(bodyValue)

  const teacherDashboardMatch = /^\/teacher\/dashboard$/.exec(path)
  if (teacherDashboardMatch && method === "GET") {
    const instituteId = new URL(request.url, "http://localhost").searchParams.get("instituteId") || ""
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: await teacherDashboard(instituteId, request) }
  }

  const teacherAssignments = /^\/teacher\/assignments$/.exec(path)
  if (teacherAssignments && method === "GET") {
    const instituteId = new URL(request.url, "http://localhost").searchParams.get("instituteId") || ""
    const user = await requireTeacher(instituteId, request.headers)
    const assignments = await prisma.teacherAssignment.findMany({
      where: { instituteId, userId: user.id },
      orderBy: [{ standard: "asc" }, { subject: "asc" }, { batch: "asc" }],
    })
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { assignments } }
  }

  const teacherNotesCollection = /^\/teacher\/notes$/.exec(path)
  if (teacherNotesCollection && method === "GET") {
    const instituteId = new URL(request.url, "http://localhost").searchParams.get("instituteId") || ""
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: await teacherNotes(instituteId, request) }
  }
  if (teacherNotesCollection && method === "POST") {
    const instituteId = text(body.instituteId, "Institute ID", 24)
    if (!/^[a-f\d]{24}$/i.test(instituteId)) fail(400, "Invalid institute ID.")
    return { status: 201, headers: { "Cache-Control": "no-store" }, json: await uploadNote(instituteId, request, body) }
  }

  const teacherNoteFile = /^\/teacher\/notes\/([a-f\d]{24})\/file$/.exec(path)
  if (teacherNoteFile && method === "GET") {
    const instituteId = new URL(request.url, "http://localhost").searchParams.get("instituteId") || ""
    const download = new URL(request.url, "http://localhost").searchParams.get("download") === "1"
    return await teacherFile(instituteId, teacherNoteFile[1], request, download)
  }

  const teacherNote = /^\/teacher\/notes\/([a-f\d]{24})$/.exec(path)
  if (teacherNote && method === "GET") {
    const instituteId = new URL(request.url, "http://localhost").searchParams.get("instituteId") || ""
    const user = await requireTeacher(instituteId, request.headers)
    const note = await requireNoteOwner(teacherNote[1], user.id, instituteId)
    await requireAssignment(instituteId, user.id, note.standard, note.subject, note.batch)
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { note: safeNote(note) } }
  }
  if (teacherNote && method === "PATCH") {
    const instituteId = text(body.instituteId, "Institute ID", 24)
    const user = await requireTeacher(instituteId, request.headers, true)
    const note = await requireNoteOwner(teacherNote[1], user.id, instituteId)
    await requireAssignment(instituteId, user.id, note.standard, note.subject, note.batch)
    const fields = noteFields(body, false)
    const standard = (fields.standard as string | undefined) || note.standard
    const subject = (fields.subject as string | undefined) || note.subject
    const batch = fields.batch === undefined ? note.batch : fields.batch as string | null
    await requireAssignment(instituteId, user.id, standard, subject, batch)
    if (!Object.keys(fields).length) fail(400, "No supported study material fields were supplied.")
    const updated = await prisma.studyMaterial.update({
      where: { id: note.id },
      data: fields,
      include: { teacher: { select: { name: true } } },
    })
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { note: safeNote(updated) } }
  }
  if (teacherNote && method === "DELETE") {
    const instituteId = text(body.instituteId, "Institute ID", 24)
    const user = await requireTeacher(instituteId, request.headers, true)
    const note = await requireNoteOwner(teacherNote[1], user.id, instituteId)
    await requireAssignment(instituteId, user.id, note.standard, note.subject, note.batch)
    const token = getEnv("BLOB_READ_WRITE_TOKEN")
    if (!token || /^https?:\/\//i.test(token)) fail(503, "Private study material storage is not configured.")
    await del(note.storageKey, { token })
    await prisma.studyMaterial.delete({ where: { id: note.id } })
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { ok: true } }
  }

  const teacherNoteStatus = /^\/teacher\/notes\/([a-f\d]{24})\/(publish|unpublish|archive)$/.exec(path)
  if (teacherNoteStatus && method === "PATCH") {
    const instituteId = text(body.instituteId, "Institute ID", 24)
    const user = await requireTeacher(instituteId, request.headers, true)
    const note = await requireNoteOwner(teacherNoteStatus[1], user.id, instituteId)
    await requireAssignment(instituteId, user.id, note.standard, note.subject, note.batch)
    const action = teacherNoteStatus[2]
    const status = action === "publish" ? StudyMaterialStatus.PUBLISHED
      : action === "archive" ? StudyMaterialStatus.ARCHIVED : StudyMaterialStatus.UNPUBLISHED
    const updated = await prisma.studyMaterial.update({
      where: { id: note.id },
      data: {
        status,
        ...(action === "publish" ? { publishedAt: new Date() } : {}),
      },
      include: { teacher: { select: { name: true } } },
    })
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { note: safeNote(updated) } }
  }

  const instituteAssignments = /^\/institutes\/([a-f\d]{24})\/teacher-assignments$/.exec(path)
  if (instituteAssignments && method === "GET") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, instituteAssignments[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
    const assignments = await prisma.teacherAssignment.findMany({
      where: { instituteId: instituteAssignments[1] },
      orderBy: [{ standard: "asc" }, { subject: "asc" }, { batch: "asc" }],
      include: { user: { select: { id: true, name: true, email: true } } },
    })
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { assignments } }
  }
  if (instituteAssignments && method === "POST") {
    const user = await requireUser(request.headers)
    const instituteId = instituteAssignments[1]
    await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
    const teacherId = text(body.teacherId, "Teacher", 24)
    if (!/^[a-f\d]{24}$/i.test(teacherId)) fail(400, "Invalid teacher ID.")
    await requireMembership(teacherId, instituteId, [MembershipRole.CONDUCTOR])
    const standard = text(body.standard, "Standard", 80)
    const subject = text(body.subject, "Subject", 100)
    const batch = optionalText(body.batch, "Batch", 100)
    const assignmentKey = `${instituteId}:${teacherId}:${standard.toLowerCase()}:${subject.toLowerCase()}:${(batch || "").toLowerCase()}`
    const assignment = await prisma.teacherAssignment.create({
      data: { assignmentKey, instituteId, userId: teacherId, standard, subject, batch },
      include: { user: { select: { id: true, name: true, email: true } } },
    })
    return { status: 201, headers: { "Cache-Control": "no-store" }, json: { assignment } }
  }

  const instituteAssignment = /^\/institutes\/([a-f\d]{24})\/teacher-assignments\/([a-f\d]{24})$/.exec(path)
  if (instituteAssignment && method === "DELETE") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, instituteAssignment[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
    const deleted = await prisma.teacherAssignment.deleteMany({
      where: { id: instituteAssignment[2], instituteId: instituteAssignment[1] },
    })
    if (!deleted.count) fail(404, "Teacher assignment not found.")
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { ok: true } }
  }

  const instituteMaterials = /^\/institutes\/([a-f\d]{24})\/study-materials$/.exec(path)
  if (instituteMaterials && method === "GET") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, instituteMaterials[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
    const params = new URL(request.url, "http://localhost").searchParams
    const status = params.get("status")
    if (status && !Object.values(StudyMaterialStatus).includes(status as StudyMaterialStatus)) fail(400, "Invalid publication status.")
    const notes = await prisma.studyMaterial.findMany({
      where: { instituteId: instituteMaterials[1], ...(status ? { status: status as StudyMaterialStatus } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { teacher: { select: { name: true } } },
    })
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { notes: notes.map(safeNote) } }
  }

  const instituteMaterialStatus = /^\/institutes\/([a-f\d]{24})\/study-materials\/([a-f\d]{24})\/status$/.exec(path)
  if (instituteMaterialStatus && method === "PATCH") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, instituteMaterialStatus[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
    const status = text(body.status, "Publication status", 20).toUpperCase()
    if (!Object.values(StudyMaterialStatus).includes(status as StudyMaterialStatus)) fail(400, "Choose a supported publication status.")
    const updated = await prisma.studyMaterial.updateMany({
      where: { id: instituteMaterialStatus[2], instituteId: instituteMaterialStatus[1] },
      data: {
        status: status as StudyMaterialStatus,
        ...(status === StudyMaterialStatus.PUBLISHED ? { publishedAt: new Date() } : {}),
      },
    })
    if (!updated.count) fail(404, "Study material not found.")
    return { status: 200, headers: { "Cache-Control": "no-store" }, json: { ok: true } }
  }

  const instituteFileMatch = /^\/institutes\/([a-f\d]{24})\/study-materials\/([a-f\d]{24})\/file$/.exec(path)
  if (instituteFileMatch && method === "GET") {
    const user = await requireUser(request.headers)
    await requireMembership(user.id, instituteFileMatch[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
    const note = await prisma.studyMaterial.findFirst({
      where: { id: instituteFileMatch[2], instituteId: instituteFileMatch[1] },
      select: { id: true, title: true, storageKey: true, allowDownload: true },
    })
    if (!note) fail(404, "Study material not found.")
    const download = new URL(request.url, "http://localhost").searchParams.get("download") === "1"
    return fileResponse(note, download, await readFile(note.storageKey))
  }

  return null
}
