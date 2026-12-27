import ExcelJS from "exceljs"
import { AttemptStatus, MembershipRole, type Prisma } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest } from "./platform.js"
import { requireTeacherPermission } from "./teacherPermissions.js"

type ExportKind = "history" | "exam" | "subject" | "batch" | "student"
type AttemptRow = {
  id: string
  studentProfileId: string | null
  studentName: string
  standard: string
  rollNumber: string
  batch: string | null
  email: string | null
  attemptNumber: number
  status: AttemptStatus
  startedAt: Date
  submittedAt: Date | null
  marksObtained: number | null
  maximumMarks: number | null
  percentage: number | null
  accuracy: number | null
  correctCount: number | null
  incorrectCount: number | null
  unattemptedCount: number | null
  timeSpent: unknown
  exam: { id: string; title: string; subject: string; startsAt: Date }
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function sanitizeFilename(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "examnix-report"
}

function totalTime(value: unknown): number {
  if (!value || typeof value !== "object" || Array.isArray(value)) return 0
  return Object.values(value).reduce<number>((sum, seconds) =>
    sum + (typeof seconds === "number" && Number.isFinite(seconds) ? Math.max(0, seconds) : 0), 0)
}

function setSheetStyle(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: "frozen", ySplit: 1 }]
  const header = sheet.getRow(1)
  header.height = 28
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 }
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F5FE0" } }
    cell.alignment = { vertical: "middle", wrapText: true }
  })
  sheet.autoFilter = { from: "A1", to: `${sheet.getColumn(sheet.columnCount).letter}1` }
}

function rankRows(rows: AttemptRow[]) {
  const submitted = rows.filter((row) => row.status === AttemptStatus.SUBMITTED)
    .sort((a, b) => (b.marksObtained || 0) - (a.marksObtained || 0) ||
      (a.submittedAt?.getTime() || 0) - (b.submittedAt?.getTime() || 0))
  const ranks = new Map<string, number>()
  let priorMarks: number | null = null
  let rank = 0
  submitted.forEach((row, index) => {
    const marks = row.marksObtained || 0
    if (priorMarks === null || marks !== priorMarks) rank = index + 1
    ranks.set(row.id, rank)
    priorMarks = marks
  })
  return ranks
}

function addResultSheet(workbook: ExcelJS.Workbook, title: string, rows: AttemptRow[]) {
  const sheet = workbook.addWorksheet(title.slice(0, 31))
  sheet.columns = [
    { header: "Student name", key: "studentName", width: 24 },
    { header: "Standard", key: "standard", width: 14 },
    { header: "Roll number", key: "rollNumber", width: 16 },
    { header: "Batch", key: "batch", width: 18 },
    { header: "Email", key: "email", width: 28 },
    { header: "Exam title", key: "examTitle", width: 32 },
    { header: "Subject", key: "subject", width: 20 },
    { header: "Marks obtained", key: "marks", width: 16 },
    { header: "Maximum marks", key: "maximum", width: 16 },
    { header: "Percentage", key: "percentage", width: 14 },
    { header: "Rank", key: "rank", width: 10 },
    { header: "Accuracy", key: "accuracy", width: 12 },
    { header: "Correct", key: "correct", width: 10 },
    { header: "Incorrect", key: "incorrect", width: 10 },
    { header: "Unattempted", key: "unattempted", width: 13 },
    { header: "Status", key: "status", width: 16 },
    { header: "Submitted at", key: "submittedAt", width: 23 },
    { header: "Time spent (seconds)", key: "timeSpent", width: 20 },
  ]
  const ranks = new Map<string, number>()
  const byExam = new Map<string, AttemptRow[]>()
  for (const row of rows) {
    const group = byExam.get(row.exam.id) || []
    group.push(row)
    byExam.set(row.exam.id, group)
  }
  for (const group of byExam.values()) {
    for (const [attemptId, position] of rankRows(group)) ranks.set(attemptId, position)
  }
  for (const row of rows) {
    sheet.addRow({
      studentName: row.studentName,
      standard: row.standard,
      rollNumber: row.rollNumber,
      batch: row.batch || "",
      email: row.email || "",
      examTitle: row.exam.title,
      subject: row.exam.subject,
      marks: row.marksObtained,
      maximum: row.maximumMarks,
      percentage: row.percentage,
      rank: ranks.get(row.id) ?? "",
      accuracy: row.accuracy,
      correct: row.correctCount,
      incorrect: row.incorrectCount,
      unattempted: row.unattemptedCount,
      status: row.status,
      submittedAt: row.submittedAt || "",
      timeSpent: totalTime(row.timeSpent),
    })
  }
  sheet.getColumn("percentage").numFmt = '0.00"%"'
  sheet.getColumn("accuracy").numFmt = '0.00"%"'
  sheet.getColumn("submittedAt").numFmt = "yyyy-mm-dd hh:mm"
  setSheetStyle(sheet)
}

function addSummarySheets(workbook: ExcelJS.Workbook, rows: AttemptRow[]) {
  const exams = new Map<string, AttemptRow[]>()
  const subjects = new Map<string, AttemptRow[]>()
  for (const row of rows) {
    const examRows = exams.get(row.exam.id) || []
    examRows.push(row)
    exams.set(row.exam.id, examRows)
    const subjectRows = subjects.get(row.exam.subject) || []
    subjectRows.push(row)
    subjects.set(row.exam.subject, subjectRows)
  }
  const summary = workbook.addWorksheet("Exam Summary")
  summary.columns = [
    { header: "Exam title", key: "title", width: 32 },
    { header: "Subject", key: "subject", width: 20 },
    { header: "Exam date", key: "date", width: 22 },
    { header: "Attempts", key: "attempts", width: 12 },
    { header: "Submitted", key: "submitted", width: 12 },
    { header: "Average percentage", key: "average", width: 20 },
    { header: "Highest percentage", key: "highest", width: 20 },
  ]
  for (const group of exams.values()) {
    const submitted = group.filter((row) => row.status === AttemptStatus.SUBMITTED)
    const percentages = submitted.map((row) => row.percentage || 0)
    summary.addRow({
      title: group[0].exam.title,
      subject: group[0].exam.subject,
      date: group[0].exam.startsAt,
      attempts: group.length,
      submitted: submitted.length,
      average: percentages.length ? percentages.reduce((sum, item) => sum + item, 0) / percentages.length : 0,
      highest: percentages.length ? Math.max(...percentages) : 0,
    })
  }
  summary.getColumn("date").numFmt = "yyyy-mm-dd hh:mm"
  summary.getColumn("average").numFmt = '0.00"%"'
  summary.getColumn("highest").numFmt = '0.00"%"'
  setSheetStyle(summary)

  const analytics = workbook.addWorksheet("Subject Analytics")
  analytics.columns = [
    { header: "Subject", key: "subject", width: 24 },
    { header: "Exams", key: "exams", width: 12 },
    { header: "Attempts", key: "attempts", width: 12 },
    { header: "Submitted", key: "submitted", width: 12 },
    { header: "Average percentage", key: "average", width: 20 },
    { header: "Average accuracy", key: "accuracy", width: 18 },
  ]
  for (const [subject, group] of subjects) {
    const submitted = group.filter((row) => row.status === AttemptStatus.SUBMITTED)
    // Paper tests have no accuracy.
    const accuracies = submitted.flatMap((row) => row.accuracy ?? [])
    analytics.addRow({
      subject,
      exams: new Set(group.map((row) => row.exam.id)).size,
      attempts: group.length,
      submitted: submitted.length,
      average: submitted.length ? submitted.reduce((sum, row) => sum + (row.percentage || 0), 0) / submitted.length : 0,
      accuracy: accuracies.length ? accuracies.reduce((sum, item) => sum + item, 0) / accuracies.length : "",
    })
  }
  analytics.getColumn("average").numFmt = '0.00"%"'
  analytics.getColumn("accuracy").numFmt = '0.00"%"'
  setSheetStyle(analytics)
}

export async function buildInstituteReport(request: PlatformRequest, instituteId: string) {
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, [
    MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
  ])
  const url = new URL(request.url, "http://localhost")
  const kind = (url.searchParams.get("kind") || "history") as ExportKind
  if (!["history", "exam", "subject", "batch", "student"].includes(kind)) fail(400, "Invalid report type.")
  if (kind === "student") await requireTeacherPermission(user, membership, "students")
  const where: Prisma.ExamAttemptWhereInput = { exam: { instituteId } }
  let reportLabel = "Institute examination history"
  if (membership.role === MembershipRole.CONDUCTOR) where.exam = { instituteId, createdById: user.id }
  if (kind === "exam") {
    const examId = url.searchParams.get("examId") || ""
    if (!/^[a-f\d]{24}$/i.test(examId)) fail(400, "A valid exam ID is required.")
    where.examId = examId
    reportLabel = "Exam results"
  } else if (kind === "subject") {
    const subject = url.searchParams.get("subject")?.trim()
    if (!subject) fail(400, "A subject is required.")
    const category = subject.startsWith("__category__:") ? subject.slice("__category__:".length) : ""
    let subjectFilter: Prisma.StringFilter<"Exam">
    if (category === "mock") subjectFilter = { contains: "mock", mode: "insensitive" }
    else if (category === "math") subjectFilter = { contains: "math", mode: "insensitive" }
    else if (["physics", "chemistry", "biology"].includes(category)) subjectFilter = { contains: category, mode: "insensitive" }
    else if (category) fail(400, "Invalid subject category.")
    else subjectFilter = { equals: subject, mode: "insensitive" }
    where.exam = { instituteId, subject: subjectFilter, ...(membership.role === MembershipRole.CONDUCTOR ? { createdById: user.id } : {}) }
    reportLabel = `${category || subject} results`
  } else if (kind === "batch") {
    const batch = url.searchParams.get("batch")?.trim()
    if (!batch) fail(400, "A batch is required.")
    where.batch = batch
    reportLabel = `${batch} batch results`
  } else if (kind === "student") {
    const studentId = url.searchParams.get("studentId") || ""
    if (!/^[a-f\d]{24}$/i.test(studentId)) fail(400, "A valid student ID is required.")
    where.studentProfileId = studentId
    reportLabel = "Student performance history"
  }
  const [rows, institute] = await Promise.all([
    prisma.examAttempt.findMany({
      where,
      orderBy: [{ exam: { startsAt: "desc" } }, { marksObtained: "desc" }],
      take: 100_000,
      select: {
        id: true, studentProfileId: true, studentName: true, standard: true, rollNumber: true,
        batch: true, email: true, attemptNumber: true, status: true, startedAt: true,
        submittedAt: true, marksObtained: true, maximumMarks: true, percentage: true,
        accuracy: true, correctCount: true, incorrectCount: true, unattemptedCount: true,
        timeSpent: true,
        exam: { select: { id: true, title: true, subject: true, startsAt: true } },
      },
    }) as Promise<AttemptRow[]>,
    prisma.institute.findUnique({ where: { id: instituteId }, select: { name: true } }),
  ])
  if (!institute) fail(404, "Institute not found.")
  if (rows.length >= 100_000) fail(413, "This report exceeds the workbook row limit. Narrow the report filters and try again.")

  const workbook = new ExcelJS.Workbook()
  workbook.creator = "Examnix PDF2CBT"
  workbook.created = new Date()
  workbook.subject = reportLabel
  workbook.title = `${institute.name} — ${reportLabel}`
  addResultSheet(workbook, kind === "student" ? "Student History" : kind === "exam" ? "Exam Results" : "Results", rows)
  addSummarySheets(workbook, rows)
  const file = Buffer.from(await workbook.xlsx.writeBuffer())
  return {
    file,
    filename: `${sanitizeFilename(institute.name)}-${sanitizeFilename(reportLabel)}.xlsx`,
  }
}
