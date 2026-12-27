import { MembershipRole, Prisma } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser, type PlatformUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { dayString, indiaToday, parseDay } from "./attendance.js"
import { requireTeacherPermission } from "./teacherPermissions.js"
import { parentKey, reachableKeys, sendPush } from "./push.js"
import { amountInWords, inr, PAYMENT_MODE_LABEL, PAYMENT_MODES, type PaymentMode } from "../src/config/money.js"

type JsonRecord = Record<string, unknown>
type Context = { user: PlatformUser; role: MembershipRole; instituteId: string; instituteName: string }

export type FeeKind = "INSTALLMENTS" | "MONTHLY"
export type Installment = { label: string; dueDate: string; amount: number }
export type PlanShape = { kind: string; installments: unknown; monthlyAmount: number | null; dueDay: number | null }
export type FeeShape = { discount: number; startMonth: string | null; endMonth: string | null }
export type DueLine = { label: string; dueDate: string; amount: number }
export type FeeState = "PAID" | "DUE" | "OVERDUE" | "UPCOMING"

const MAX_AMOUNT = 10_00_000
/** Unpaid this many days past the due date = overdue (red, in the reminder list). */
export const OVERDUE_AFTER_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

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

function wholeNumber(value: unknown, label: string, min: number, max: number): number {
  const raw = typeof value === "string" ? value.replace(/[₹,\s]/g, "") : value
  const number = typeof raw === "number" ? raw : typeof raw === "string" && raw ? Number(raw) : Number.NaN
  if (!Number.isInteger(number) || number < min || number > max) {
    fail(400, `${label} must be a whole number from ${min.toLocaleString("en-IN")} to ${max.toLocaleString("en-IN")}.`)
  }
  return number
}

function objectId(value: unknown, label: string): string {
  const id = typeof value === "string" ? value.trim() : ""
  if (!/^[a-f\d]{24}$/i.test(id)) fail(400, `Choose a valid ${label}.`)
  return id
}

function idList(value: unknown, max = 1000): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id): id is string => typeof id === "string" && /^[a-f\d]{24}$/i.test(id)))].slice(0, max)
}

// ── Dates ────────────────────────────────────────────────────────────────────

export function parseMonth(value: unknown, label = "Month"): string {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) fail(400, `${label} must look like 2026-12.`)
  return raw
}

export function addMonths(month: string, count: number): string {
  const [year, monthNo] = month.split("-").map(Number)
  const index = year * 12 + (monthNo - 1) + count
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`
}

export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" })
}

export function prettyDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

function daysBefore(day: string, days: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() - days * DAY_MS).toISOString().slice(0, 10)
}

export function monthRange(month: string): { gte: Date; lt: Date } {
  return { gte: new Date(`${month}-01T00:00:00Z`), lt: new Date(`${addMonths(month, 1)}-01T00:00:00Z`) }
}

// ── Pure fee maths (unit-tested) ─────────────────────────────────────────────

export function installmentsOf(value: unknown): Installment[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Installment => Boolean(item) && typeof item === "object" &&
      typeof (item as Installment).dueDate === "string" && typeof (item as Installment).amount === "number")
    .map((item) => ({ label: String(item.label || ""), dueDate: item.dueDate, amount: item.amount }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
}

/** What a student owes on one plan, line by line. Monthly plans bill up to the current month only. */
export function feeSchedule(plan: PlanShape, fee: FeeShape, today: string): DueLine[] {
  if (plan.kind === "MONTHLY") {
    const perMonth = Math.max(0, (plan.monthlyAmount || 0) - (fee.discount || 0))
    const thisMonth = today.slice(0, 7)
    const start = fee.startMonth || thisMonth
    const end = fee.endMonth && fee.endMonth < thisMonth ? fee.endMonth : thisMonth
    const day = String(Math.min(28, Math.max(1, plan.dueDay || 1))).padStart(2, "0")
    const lines: DueLine[] = []
    for (let month = start; month <= end && lines.length < 240; month = addMonths(month, 1)) {
      lines.push({ label: monthLabel(month), dueDate: `${month}-${day}`, amount: perMonth })
    }
    return lines.filter((line) => line.amount > 0)
  }
  const lines = installmentsOf(plan.installments).map((item, index) => ({
    label: item.label || `Installment ${index + 1}`, dueDate: item.dueDate, amount: item.amount,
  }))
  // A discount comes off the last installments first.
  let discount = Math.max(0, fee.discount || 0)
  for (let index = lines.length - 1; index >= 0 && discount > 0; index -= 1) {
    const cut = Math.min(discount, lines[index].amount)
    lines[index].amount -= cut
    discount -= cut
  }
  return lines.filter((line) => line.amount > 0)
}

export type FeeStatus = {
  total: number; paid: number; balance: number; dueNow: number
  overdueSince: string | null; firstUnpaidDue: string | null
  nextDue: { dueDate: string; amount: number; label: string } | null
  status: FeeState
  lines: (DueLine & { paid: number })[]
}

/** Payments cover the oldest dues first. Voided payments don't count. */
export function feeStatus(lines: DueLine[], payments: { amount: number; voidedAt?: Date | null }[], today: string): FeeStatus {
  const paid = payments.filter((payment) => !payment.voidedAt).reduce((sum, payment) => sum + payment.amount, 0)
  let remaining = paid
  const covered = [...lines].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((line) => {
    const part = Math.min(remaining, line.amount)
    remaining -= part
    return { ...line, paid: part }
  })
  const total = covered.reduce((sum, line) => sum + line.amount, 0)
  const unpaid = covered.filter((line) => line.paid < line.amount)
  const dueNow = unpaid.filter((line) => line.dueDate <= today).reduce((sum, line) => sum + line.amount - line.paid, 0)
  const overdueLine = unpaid.find((line) => line.dueDate <= daysBefore(today, OVERDUE_AFTER_DAYS))
  const next = unpaid[0]
  const balance = total - paid
  const status: FeeState = balance <= 0 ? "PAID" : overdueLine ? "OVERDUE" : dueNow > 0 ? "DUE" : "UPCOMING"
  return {
    total, paid, balance, dueNow,
    overdueSince: overdueLine?.dueDate ?? null,
    firstUnpaidDue: next?.dueDate ?? null,
    nextDue: next ? { dueDate: next.dueDate, amount: next.amount - next.paid, label: next.label } : null,
    status,
    lines: covered,
  }
}

const STATE_ORDER: FeeState[] = ["OVERDUE", "DUE", "UPCOMING", "PAID"]

/** Combine several plans of one student into one row. */
export function combineStatuses(statuses: FeeStatus[]): Omit<FeeStatus, "lines" | "nextDue"> & { nextDue: FeeStatus["nextDue"] } {
  const earliest = (values: (string | null)[]) => values.filter((value): value is string => Boolean(value)).sort()[0] ?? null
  const nextDue = statuses.map((status) => status.nextDue).filter((due): due is NonNullable<typeof due> => Boolean(due))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] ?? null
  return {
    total: statuses.reduce((sum, status) => sum + status.total, 0),
    paid: statuses.reduce((sum, status) => sum + status.paid, 0),
    balance: statuses.reduce((sum, status) => sum + status.balance, 0),
    dueNow: statuses.reduce((sum, status) => sum + status.dueNow, 0),
    overdueSince: earliest(statuses.map((status) => status.overdueSince)),
    firstUnpaidDue: earliest(statuses.map((status) => status.firstUnpaidDue)),
    nextDue,
    status: statuses.length ? STATE_ORDER.find((state) => statuses.some((status) => status.status === state))! : "PAID",
  }
}

export type WorkDay = { date: string; source: "MANUAL" | "ATTENDANCE"; lectures: number; hours: number; logId?: string; note?: string | null; subject?: string | null; standard?: string | null; classes?: string[] }
export type MonthWork = { lectures: number; hours: number; manualDays: number; days: WorkDay[] }

const roundHours = (hours: number) => Math.round(hours * 100) / 100

/**
 * A teacher's lectures/hours for a month, day by day. A day the owner logged by hand uses that entry;
 * every other day counts the attendance sheets of lectures the teacher taught (a sheet without a length counts as 1 hour).
 */
export function monthWork(
  sessions: { date: Date; durationMinutes: number | null; subject?: string; standard?: string }[],
  logs: { id?: string; date: Date; lectures: number; hours: number; note?: string | null; subject?: string | null; standard?: string | null }[],
): MonthWork {
  const days = new Map<string, WorkDay>()
  for (const session of sessions) {
    const date = dayString(session.date)
    const day: WorkDay = days.get(date) ?? { date, source: "ATTENDANCE", lectures: 0, hours: 0 }
    day.lectures += 1
    day.hours += (session.durationMinutes ?? 60) / 60
    const label = [session.subject, session.standard && `Class ${session.standard}`].filter(Boolean).join(" · ")
    if (label && !day.classes?.includes(label)) day.classes = [...(day.classes ?? []), label]
    days.set(date, day)
  }
  for (const log of logs) {
    const date = dayString(log.date)
    days.set(date, { date, source: "MANUAL", lectures: log.lectures, hours: log.hours, logId: log.id, note: log.note ?? null, subject: log.subject ?? null, standard: log.standard ?? null })
  }
  const list = [...days.values()].map((day) => ({ ...day, hours: roundHours(day.hours) })).sort((a, b) => a.date.localeCompare(b.date))
  return {
    lectures: list.reduce((sum, day) => sum + day.lectures, 0),
    hours: roundHours(list.reduce((sum, day) => sum + day.hours, 0)),
    manualDays: list.filter((day) => day.source === "MANUAL").length,
    days: list,
  }
}

/** Suggested pay for a month from the month's lectures/hours (see monthWork). */
export function teacherPaySuggestion(
  payType: string | null,
  payRate: number | null,
  work: { lectures: number; hours: number },
): { lectures: number; hours: number; amount: number | null } {
  const { lectures, hours } = work
  const rate = payRate ?? 0
  const amount = !payType || !payRate ? null
    : payType === "MONTHLY" ? rate
      : payType === "PER_LECTURE" ? lectures * rate
        : payType === "PER_HOUR" ? Math.round(hours * rate)
          : null
  return { lectures, hours, amount }
}

// ── WhatsApp texts (built here so a paid WhatsApp API can send the same words later) ──

export function receiptMessage(input: {
  parentName: string | null; studentName: string; planName: string; amount: number; paidOn: string
  mode: string; receiptNo: number; balance: number; instituteName: string
}): string {
  const balance = input.balance > 0 ? `Balance due: ${inr(input.balance)}.` : "All fees are paid."
  const mode = PAYMENT_MODE_LABEL[input.mode as PaymentMode] || input.mode
  return `Dear ${input.parentName || "Parent"}, we have received ${inr(input.amount)} for ${input.studentName} (${input.planName}) on ${prettyDate(input.paidOn)} by ${mode}. Receipt no. ${input.receiptNo}. ${balance} Thank you! — ${input.instituteName}, sent via Examnix`
}

export function reminderMessage(input: {
  parentName: string | null; studentName: string; amount: number; dueDate: string | null; instituteName: string
}): string {
  const when = input.dueDate ? ` was due on ${prettyDate(input.dueDate)}` : " is due"
  return `Dear ${input.parentName || "Parent"}, a fee of ${inr(input.amount)} for ${input.studentName}${when} at ${input.instituteName}. Please pay at the earliest. Please ignore this if already paid.`
}

export function paySlipMessage(input: {
  teacherName: string; amount: number; month: string; lectures: number | null; mode: string; paidOn: string; instituteName: string
}): string {
  const lectures = input.lectures ? ` (${input.lectures} lectures)` : ""
  const mode = PAYMENT_MODE_LABEL[input.mode as PaymentMode] || input.mode
  return `Dear ${input.teacherName}, ${input.instituteName} has paid you ${inr(input.amount)} for ${monthLabel(input.month)}${lectures} by ${mode} on ${prettyDate(input.paidOn)}. Thank you!`
}

// ── Loading ──────────────────────────────────────────────────────────────────

async function managerContext(request: PlatformRequest, instituteId: string): Promise<Context> {
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
  return { user, role: membership.role, instituteId, instituteName: membership.institute.name }
}

type PlanRow = { id: string; name: string; kind: string; installments: Prisma.JsonValue; monthlyAmount: number | null; dueDay: number | null; isActive: boolean }
type FeeRow = { id: string; studentProfileId: string; feePlanId: string; discount: number; startMonth: string | null; endMonth: string | null; lastRemindedAt: Date | null; note: string | null }
type PaymentRow = { id: string; studentFeeId: string; studentProfileId: string; amount: number; mode: string; reference: string | null; receiptNo: number; paidOn: Date; recordedByName: string; note: string | null; voidedAt: Date | null; voidReason: string | null }

const PAYMENT_SELECT = {
  id: true, studentFeeId: true, studentProfileId: true, amount: true, mode: true, reference: true, receiptNo: true,
  paidOn: true, recordedByName: true, note: true, voidedAt: true, voidReason: true,
} as const

async function loadFees(instituteId: string, studentIds?: string[]) {
  const fees: FeeRow[] = await prisma.studentFee.findMany({
    where: { instituteId, isActive: true, ...(studentIds ? { studentProfileId: { in: studentIds } } : {}) },
    select: { id: true, studentProfileId: true, feePlanId: true, discount: true, startMonth: true, endMonth: true, lastRemindedAt: true, note: true },
  })
  const [plans, payments] = await Promise.all([
    fees.length
      ? prisma.feePlan.findMany({
        where: { instituteId, id: { in: [...new Set(fees.map((fee) => fee.feePlanId))] } },
        select: { id: true, name: true, kind: true, installments: true, monthlyAmount: true, dueDay: true, isActive: true },
      })
      : Promise.resolve([] as PlanRow[]),
    fees.length
      ? prisma.feePayment.findMany({ where: { instituteId, studentFeeId: { in: fees.map((fee) => fee.id) } }, select: PAYMENT_SELECT, orderBy: { paidOn: "desc" } })
      : Promise.resolve([] as PaymentRow[]),
  ])
  const planById = new Map(plans.map((plan) => [plan.id, plan]))
  const today = indiaToday()
  const items = fees.flatMap((fee) => {
    const plan = planById.get(fee.feePlanId)
    if (!plan) return []
    const feePayments = payments.filter((payment) => payment.studentFeeId === fee.id)
    return [{ fee, plan, payments: feePayments, status: feeStatus(feeSchedule(plan, fee, today), feePayments, today) }]
  })
  return { items, today }
}

/** Fee position of one student for the parent report: totals, what's due and the last few payments. */
export async function studentFeeSummary(instituteId: string, studentId: string) {
  const { items } = await loadFees(instituteId, [studentId])
  if (!items.length) return null
  const combined = combineStatuses(items.map((item) => item.status))
  const payments = items
    .flatMap((item) => item.payments.filter((payment) => !payment.voidedAt).map((payment) => ({
      receiptNo: payment.receiptNo, amount: payment.amount, mode: payment.mode, paidOn: dayString(payment.paidOn), planName: item.plan.name,
    })))
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.receiptNo - a.receiptNo)
    .slice(0, 5)
  return {
    total: combined.total, paid: combined.paid, balance: Math.max(0, combined.balance), dueNow: combined.dueNow,
    status: combined.status, overdueSince: combined.overdueSince, nextDue: combined.nextDue,
    plans: items.map((item) => item.plan.name),
    payments,
  }
}

const STUDENT_SELECT = { id: true, name: true, rollNumber: true, standard: true, batch: true, parentName: true, parentPhone: true, isActive: true } as const

// ── Plans ────────────────────────────────────────────────────────────────────

function planData(body: JsonRecord) {
  const name = text(body.name, "Plan name", 80)
  const kind = text(body.kind, "Fee type", 20).toUpperCase()
  if (kind !== "INSTALLMENTS" && kind !== "MONTHLY") fail(400, "Fee type must be installments or monthly.")
  const standard = text(body.standard, "Class", 20, false) || null
  const batch = standard ? text(body.batch, "Batch", 40, false) || null : null
  if (kind === "MONTHLY") {
    return {
      name, kind, standard, batch, installments: null,
      monthlyAmount: wholeNumber(body.monthlyAmount, "Monthly fee", 1, MAX_AMOUNT),
      dueDay: body.dueDay === undefined || body.dueDay === "" ? 10 : wholeNumber(body.dueDay, "Due day", 1, 28),
    }
  }
  if (!Array.isArray(body.installments) || !body.installments.length) fail(400, "Add at least one installment.")
  if (body.installments.length > 24) fail(400, "A plan can have at most 24 installments.")
  const installments = body.installments.map((value, index) => {
    const item = value && typeof value === "object" ? value as JsonRecord : {}
    return {
      label: text(item.label, "Installment name", 40, false) || `Installment ${index + 1}`,
      dueDate: dayString(parseDay(item.dueDate, `Due date of installment ${index + 1}`)),
      amount: wholeNumber(item.amount, `Amount of installment ${index + 1}`, 1, MAX_AMOUNT),
    }
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  return { name, kind, standard, batch, installments, monthlyAmount: null, dueDay: null }
}

function planOut(plan: PlanRow & { standard: string | null; batch: string | null }, assigned = 0) {
  const installments = installmentsOf(plan.installments)
  return {
    id: plan.id, name: plan.name, kind: plan.kind as FeeKind, standard: plan.standard, batch: plan.batch, isActive: plan.isActive,
    installments, monthlyAmount: plan.monthlyAmount, dueDay: plan.dueDay,
    total: plan.kind === "MONTHLY" ? null : installments.reduce((sum, item) => sum + item.amount, 0),
    assigned,
  }
}

async function listPlans(context: Context) {
  const plans = await prisma.feePlan.findMany({ where: { instituteId: context.instituteId }, orderBy: [{ isActive: "desc" }, { createdAt: "desc" }] })
  const fees = await prisma.studentFee.findMany({ where: { instituteId: context.instituteId, isActive: true }, select: { feePlanId: true } })
  const counts = new Map<string, number>()
  for (const fee of fees) counts.set(fee.feePlanId, (counts.get(fee.feePlanId) || 0) + 1)
  return { plans: plans.map((plan) => planOut(plan, counts.get(plan.id) || 0)) }
}

async function savePlan(context: Context, planId: string | null, body: JsonRecord) {
  if (planId && Object.keys(body).length === 1 && typeof body.isActive === "boolean") {
    const updated = await prisma.feePlan.updateMany({ where: { id: planId, instituteId: context.instituteId }, data: { isActive: body.isActive } })
    if (!updated.count) fail(404, "Fee plan not found.")
    return { ok: true }
  }
  const data = planData(body)
  if (!planId) {
    const plan = await prisma.feePlan.create({ data: { instituteId: context.instituteId, ...data } })
    return { plan: planOut(plan) }
  }
  const existing = await prisma.feePlan.findFirst({ where: { id: planId, instituteId: context.instituteId }, select: { kind: true } })
  if (!existing) fail(404, "Fee plan not found.")
  if (existing.kind !== data.kind && await prisma.studentFee.count({ where: { feePlanId: planId } })) {
    fail(400, "This plan is already given to students, so its type can't change. Make a new plan instead.")
  }
  const plan = await prisma.feePlan.update({ where: { id: planId }, data })
  return { plan: planOut(plan) }
}

async function assignPlan(context: Context, body: JsonRecord) {
  const planId = objectId(body.planId, "fee plan")
  const plan = await prisma.feePlan.findFirst({ where: { id: planId, instituteId: context.instituteId, isActive: true } })
  if (!plan) fail(404, "Fee plan not found.")
  const discount = body.discount === undefined || body.discount === "" ? 0 : wholeNumber(body.discount, "Discount", 0, MAX_AMOUNT)
  const startMonth = plan.kind === "MONTHLY"
    ? (body.startMonth ? parseMonth(body.startMonth, "Start month") : indiaToday().slice(0, 7))
    : null
  const ids = idList(body.studentIds)
  const standard = text(body.standard, "Class", 20, false)
  if (!ids.length && !standard) fail(400, "Choose the students or a class.")
  const batch = text(body.batch, "Batch", 40, false)
  const students = await prisma.studentProfile.findMany({
    where: ids.length
      ? { instituteId: context.instituteId, id: { in: ids } }
      : { instituteId: context.instituteId, isActive: true, standard, ...(batch ? { batch } : {}) },
    select: { id: true },
  })
  if (!students.length) fail(400, "No students found to give this plan.")
  const existing = await prisma.studentFee.findMany({
    where: { feePlanId: planId, studentProfileId: { in: students.map((student) => student.id) } },
    select: { id: true, studentProfileId: true, isActive: true },
  })
  const existingBy = new Map(existing.map((fee) => [fee.studentProfileId, fee]))
  const fresh = students.filter((student) => !existingBy.has(student.id))
  const revived = existing.filter((fee) => !fee.isActive)
  if (fresh.length) {
    await prisma.studentFee.createMany({
      data: fresh.map((student) => ({
        instituteId: context.instituteId, studentProfileId: student.id, feePlanId: planId,
        discount, startMonth, endMonth: null, lastRemindedAt: null, isActive: true,
      })),
    })
  }
  if (revived.length) {
    await prisma.studentFee.updateMany({ where: { id: { in: revived.map((fee) => fee.id) } }, data: { isActive: true, discount, startMonth, endMonth: null } })
  }
  return { assigned: fresh.length + revived.length, skipped: existing.length - revived.length }
}

async function updateStudentFee(context: Context, feeId: string, method: string, body: JsonRecord) {
  const fee = await prisma.studentFee.findFirst({ where: { id: feeId, instituteId: context.instituteId } })
  if (!fee) fail(404, "This fee was not found.")
  if (method === "DELETE") {
    const payments = await prisma.feePayment.count({ where: { studentFeeId: feeId } })
    if (payments) await prisma.studentFee.update({ where: { id: feeId }, data: { isActive: false } })
    else await prisma.studentFee.delete({ where: { id: feeId } })
    return { ok: true, removed: payments ? "deactivated" : "deleted" }
  }
  const data: Prisma.StudentFeeUpdateInput = {}
  if (body.discount !== undefined) data.discount = body.discount === "" ? 0 : wholeNumber(body.discount, "Discount", 0, MAX_AMOUNT)
  if (body.startMonth !== undefined) data.startMonth = body.startMonth ? parseMonth(body.startMonth, "Start month") : null
  if (body.endMonth !== undefined) data.endMonth = body.endMonth ? parseMonth(body.endMonth, "Last month") : null
  if (body.note !== undefined) data.note = text(body.note, "Note", 200, false) || null
  if (!Object.keys(data).length) fail(400, "Nothing to change.")
  await prisma.studentFee.update({ where: { id: feeId }, data })
  return { ok: true }
}

/** Called when a student is marked as left (stop monthly billing) or comes back (resume). */
export async function setStudentFeesActive(instituteId: string, studentId: string, active: boolean) {
  await prisma.studentFee.updateMany({
    where: { instituteId, studentProfileId: studentId, isActive: true, startMonth: { not: null } },
    data: { endMonth: active ? null : indiaToday().slice(0, 7) },
  })
}

// ── Dues, ledger, summary ────────────────────────────────────────────────────

async function dues(context: Context, params: URLSearchParams) {
  const { items, today } = await loadFees(context.instituteId)
  const byStudent = new Map<string, typeof items>()
  for (const item of items) byStudent.set(item.fee.studentProfileId, [...(byStudent.get(item.fee.studentProfileId) || []), item])
  const students = byStudent.size
    ? await prisma.studentProfile.findMany({ where: { instituteId: context.instituteId, id: { in: [...byStudent.keys()] } }, select: STUDENT_SELECT })
    : []
  const withPush = await reachableKeys(students.filter((student) => student.isActive).map((student) => parentKey(student.id)))
  const rows = students.map((student) => {
    const studentItems = byStudent.get(student.id) || []
    const combined = combineStatuses(studentItems.map((item) => item.status))
    const reminded = studentItems.map((item) => item.fee.lastRemindedAt).filter((date): date is Date => Boolean(date)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null
    return {
      studentId: student.id, name: student.name, rollNumber: student.rollNumber, standard: student.standard, batch: student.batch,
      parentName: student.parentName, parentPhone: student.parentPhone, left: !student.isActive,
      plans: studentItems.map((item) => item.plan.name),
      ...combined,
      lastRemindedAt: reminded,
      // This parent can get a phone notification, and has not been reminded yet today.
      canPush: withPush.has(parentKey(student.id)) && !(reminded && indiaToday(reminded.getTime()) === today),
      reminderMessage: combined.dueNow > 0
        ? reminderMessage({ parentName: student.parentName, studentName: student.name, amount: combined.dueNow, dueDate: combined.firstUnpaidDue, instituteName: context.instituteName })
        : null,
    }
  })
  const summary = {
    students: rows.length,
    pending: rows.reduce((sum, row) => sum + Math.max(0, row.dueNow), 0),
    overdueCount: rows.filter((row) => row.status === "OVERDUE").length,
    dueCount: rows.filter((row) => row.dueNow > 0).length,
  }
  const status = params.get("status") || "all"
  const standard = params.get("standard") || ""
  const batch = params.get("batch") || ""
  const query = (params.get("q") || "").trim().toLowerCase()
  const filtered = rows
    .filter((row) => status === "overdue" ? row.status === "OVERDUE" : status === "due" ? row.dueNow > 0 : true)
    .filter((row) => !standard || row.standard === standard)
    .filter((row) => !batch || (row.batch || "") === batch)
    .filter((row) => !query || row.name.toLowerCase().includes(query) || (row.rollNumber || "").toLowerCase() === query || (row.parentPhone || "").includes(query))
    .sort((a, b) => STATE_ORDER.indexOf(a.status) - STATE_ORDER.indexOf(b.status) || b.dueNow - a.dueNow || a.name.localeCompare(b.name))
  return { today, summary, students: filtered }
}

async function studentLedger(context: Context, studentId: string) {
  const student = await prisma.studentProfile.findFirst({ where: { id: studentId, instituteId: context.instituteId }, select: STUDENT_SELECT })
  if (!student) fail(404, "Student not found.")
  const { items, today } = await loadFees(context.instituteId, [studentId])
  // Payments of fees that were later removed still belong in the ledger.
  const allPayments = await prisma.feePayment.findMany({ where: { instituteId: context.instituteId, studentProfileId: studentId }, select: PAYMENT_SELECT, orderBy: [{ paidOn: "desc" }, { receiptNo: "desc" }] })
  const planNames = new Map(items.map((item) => [item.fee.id, item.plan.name]))
  const missing = allPayments.filter((payment) => !planNames.has(payment.studentFeeId)).map((payment) => payment.studentFeeId)
  if (missing.length) {
    const oldFees = await prisma.studentFee.findMany({ where: { id: { in: [...new Set(missing)] } }, select: { id: true, feePlanId: true } })
    const oldPlans = await prisma.feePlan.findMany({ where: { id: { in: oldFees.map((fee) => fee.feePlanId) } }, select: { id: true, name: true } })
    for (const fee of oldFees) planNames.set(fee.id, oldPlans.find((plan) => plan.id === fee.feePlanId)?.name || "Old plan")
  }
  return {
    today,
    student,
    total: combineStatuses(items.map((item) => item.status)),
    fees: items.map((item) => ({
      id: item.fee.id, planId: item.plan.id, planName: item.plan.name, kind: item.plan.kind,
      discount: item.fee.discount, startMonth: item.fee.startMonth, endMonth: item.fee.endMonth, note: item.fee.note,
      ...item.status,
    })),
    payments: allPayments.map((payment) => ({ ...payment, paidOn: dayString(payment.paidOn), planName: planNames.get(payment.studentFeeId) || "" })),
  }
}

async function summary(context: Context, params: URLSearchParams) {
  const today = indiaToday()
  const month = params.get("month") ? parseMonth(params.get("month")) : today.slice(0, 7)
  const payments = await prisma.feePayment.findMany({
    where: { instituteId: context.instituteId, paidOn: monthRange(month) },
    select: { amount: true, mode: true, paidOn: true, voidedAt: true },
  })
  const valid = payments.filter((payment) => !payment.voidedAt)
  const byMode: Record<string, number> = {}
  for (const payment of valid) byMode[payment.mode] = (byMode[payment.mode] || 0) + payment.amount
  const [{ summary: duesSummary }, { claims }] = await Promise.all([dues(context, new URLSearchParams()), openClaims(context)])
  return {
    month,
    collected: valid.reduce((sum, payment) => sum + payment.amount, 0),
    collectedToday: valid.filter((payment) => dayString(payment.paidOn) === today).reduce((sum, payment) => sum + payment.amount, 0),
    payments: valid.length,
    byMode,
    toCheck: claims.length,
    ...duesSummary,
  }
}

// ── Payments ─────────────────────────────────────────────────────────────────

function paymentMode(value: unknown): PaymentMode {
  const mode = text(value, "Payment mode", 10).toUpperCase() as PaymentMode
  if (!PAYMENT_MODES.includes(mode)) fail(400, "Payment mode must be cash, UPI, bank, cheque or card.")
  return mode
}

function paidOnDay(value: unknown): string {
  const day = value ? dayString(parseDay(value, "Payment date")) : indiaToday()
  if (day > indiaToday()) fail(400, "Payment date can't be in the future.")
  return day
}

async function nextReceiptNo(instituteId: string): Promise<number> {
  const last = await prisma.feePayment.findFirst({ where: { instituteId }, orderBy: { receiptNo: "desc" }, select: { receiptNo: true } })
  return (last?.receiptNo || 0) + 1
}

/** With `claimId`, this is the owner confirming a parent's "I have paid": claim and payment are saved together, once. */
async function recordPayment(context: Context, body: JsonRecord) {
  const claimId = body.claimId ? objectId(body.claimId, "payment") : null
  const feeId = objectId(body.studentFeeId, "fee")
  const amount = wholeNumber(body.amount, "Amount", 1, MAX_AMOUNT)
  const mode = paymentMode(body.mode)
  const reference = text(body.reference, "Reference", 60, false) || null
  const note = text(body.note, "Note", 200, false) || null
  const paidOn = paidOnDay(body.paidOn)

  const fee = await prisma.studentFee.findFirst({ where: { id: feeId, instituteId: context.instituteId, isActive: true } })
  if (!fee) fail(404, "This fee was not found.")
  const [{ items }, student] = await Promise.all([
    loadFees(context.instituteId, [fee.studentProfileId]),
    prisma.studentProfile.findFirst({ where: { id: fee.studentProfileId, instituteId: context.instituteId }, select: STUDENT_SELECT }),
  ])
  const item = items.find((entry) => entry.fee.id === feeId)
  if (!item || !student) fail(404, "This fee was not found.")
  if (amount > item.status.balance && body.allowAdvance !== true) {
    fail(400, item.status.balance <= 0
      ? "This fee is already fully paid."
      : `That is ${inr(amount - item.status.balance)} more than the balance of ${inr(item.status.balance)}.`)
  }

  if (claimId) {
    const claim = await prisma.paymentClaim.findFirst({ where: { id: claimId, instituteId: context.instituteId }, select: { studentProfileId: true } })
    if (!claim || claim.studentProfileId !== student.id) fail(404, "This payment message was not found.")
  }

  // Receipt numbers are 1, 2, 3… per institute; the unique index stops two payments taking the same number.
  let payment: PaymentRow | null = null
  for (let attempt = 0; attempt < 4 && !payment; attempt += 1) {
    try {
      const data = {
        instituteId: context.instituteId, studentFeeId: feeId, studentProfileId: student.id, amount, mode, reference,
        receiptNo: await nextReceiptNo(context.instituteId), paidOn: parseDay(paidOn), note,
        recordedByUserId: context.user.id, recordedByName: context.user.name, voidedAt: null, voidReason: null,
      }
      payment = !claimId
        ? await prisma.feePayment.create({ data, select: PAYMENT_SELECT })
        : await prisma.$transaction(async (tx) => {
          const taken = await tx.paymentClaim.updateMany({
            where: { id: claimId, instituteId: context.instituteId, status: "PENDING" },
            data: { status: "CONFIRMED", checkedByName: context.user.name, checkedAt: new Date() },
          })
          if (!taken.count) fail(409, "This payment was already checked.")
          const created = await tx.feePayment.create({ data, select: PAYMENT_SELECT })
          await tx.paymentClaim.update({ where: { id: claimId }, data: { paymentId: created.id } })
          return created
        })
    } catch (error) {
      // P2034: someone else saved at the same moment. Try again with fresh numbers.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) || attempt === 3) throw error
    }
  }
  if (!payment) fail(500, "Could not save the payment. Please try again.")
  const balanceAfter = item.status.balance - amount
  const studentBalance = combineStatuses(items.map((entry) => entry.status)).balance - amount
  return {
    payment: { ...payment, paidOn },
    receipt: receiptData(context, payment, paidOn, student, item.plan.name, balanceAfter),
    studentBalance,
    parentPhone: student.parentPhone,
    whatsappMessage: receiptMessage({
      parentName: student.parentName, studentName: student.name, planName: item.plan.name, amount, paidOn, mode,
      receiptNo: payment.receiptNo, balance: balanceAfter, instituteName: context.instituteName,
    }),
  }
}

function receiptData(
  context: Context, payment: PaymentRow, paidOn: string,
  student: { name: string; rollNumber: string | null; standard: string; batch: string | null },
  planName: string, balanceAfter: number | null,
) {
  return {
    instituteName: context.instituteName,
    receiptNo: payment.receiptNo,
    paidOn,
    amount: payment.amount,
    amountWords: amountInWords(payment.amount),
    mode: payment.mode,
    reference: payment.reference,
    note: payment.note,
    studentName: student.name,
    rollNumber: student.rollNumber,
    standard: student.standard,
    batch: student.batch,
    planName,
    balanceAfter,
    recordedByName: payment.recordedByName,
    voided: Boolean(payment.voidedAt),
  }
}

/** Reprint: the receipt as it was (no balance line, since later payments change it). */
async function receiptFor(context: Context, paymentId: string) {
  const payment = await prisma.feePayment.findFirst({ where: { id: paymentId, instituteId: context.instituteId }, select: PAYMENT_SELECT })
  if (!payment) fail(404, "Payment not found.")
  const [student, fee] = await Promise.all([
    prisma.studentProfile.findFirst({ where: { id: payment.studentProfileId }, select: STUDENT_SELECT }),
    prisma.studentFee.findFirst({ where: { id: payment.studentFeeId }, select: { feePlanId: true } }),
  ])
  const plan = fee ? await prisma.feePlan.findFirst({ where: { id: fee.feePlanId }, select: { name: true } }) : null
  if (!student) fail(404, "Student not found.")
  return { receipt: receiptData(context, payment, dayString(payment.paidOn), student, plan?.name || "", null) }
}

async function voidPayment(context: Context, paymentId: string, body: JsonRecord) {
  if (context.role !== MembershipRole.OWNER) fail(403, "Only the institute owner can cancel a payment.")
  const reason = text(body.reason, "Reason", 200)
  const updated = await prisma.feePayment.updateMany({
    where: { id: paymentId, instituteId: context.instituteId, voidedAt: null },
    data: { voidedAt: new Date(), voidReason: reason },
  })
  if (!updated.count) fail(404, "Payment not found or already cancelled.")
  return { ok: true }
}

async function listPayments(context: Context, params: URLSearchParams) {
  const month = params.get("month") ? parseMonth(params.get("month")) : indiaToday().slice(0, 7)
  const payments = await prisma.feePayment.findMany({
    where: { instituteId: context.instituteId, paidOn: monthRange(month) },
    select: PAYMENT_SELECT,
    orderBy: [{ paidOn: "asc" }, { receiptNo: "asc" }],
  })
  const [students, fees] = await Promise.all([
    prisma.studentProfile.findMany({ where: { instituteId: context.instituteId, id: { in: [...new Set(payments.map((payment) => payment.studentProfileId))] } }, select: STUDENT_SELECT }),
    prisma.studentFee.findMany({ where: { instituteId: context.instituteId, id: { in: [...new Set(payments.map((payment) => payment.studentFeeId))] } }, select: { id: true, feePlanId: true } }),
  ])
  const plans = await prisma.feePlan.findMany({ where: { instituteId: context.instituteId, id: { in: fees.map((fee) => fee.feePlanId) } }, select: { id: true, name: true } })
  const studentBy = new Map(students.map((student) => [student.id, student]))
  const planByFee = new Map(fees.map((fee) => [fee.id, plans.find((plan) => plan.id === fee.feePlanId)?.name || ""]))
  return {
    month,
    payments: payments.map((payment) => {
      const student = studentBy.get(payment.studentProfileId)
      return {
        ...payment, paidOn: dayString(payment.paidOn), planName: planByFee.get(payment.studentFeeId) || "",
        studentName: student?.name || "", rollNumber: student?.rollNumber || null, standard: student?.standard || "", batch: student?.batch || null,
      }
    }),
  }
}

// ── "I have paid" from parents ───────────────────────────────────────────────

const MAX_OPEN_CLAIMS = 3

/** The latest "I have paid" messages of a student, for the parent's page. */
export async function studentClaims(instituteId: string, studentId: string) {
  const claims = await prisma.paymentClaim.findMany({
    where: { instituteId, studentProfileId: studentId, status: { in: ["PENDING", "REJECTED"] } },
    orderBy: { createdAt: "desc" }, take: 5,
    select: { id: true, amount: true, reference: true, status: true, createdAt: true },
  })
  return claims
}

/** A parent's word only: the balance stays the same until the owner checks the bank and saves the payment. */
export async function claimPayment(instituteId: string, studentId: string, body: JsonRecord) {
  const amount = wholeNumber(body.amount, "Amount", 1, MAX_AMOUNT)
  const reference = text(body.reference, "UPI reference number", 40).replace(/\s/g, "")
  if (!/^\d{12}$/.test(reference)) fail(400, "Type the 12-digit UPI reference number (UTR). It is in your payment app, in the payment details.")
  const [institute, fees, open, known] = await Promise.all([
    prisma.institute.findUnique({ where: { id: instituteId }, select: { upiId: true } }),
    studentFeeSummary(instituteId, studentId),
    prisma.paymentClaim.count({ where: { instituteId, studentProfileId: studentId, status: "PENDING" } }),
    prisma.paymentClaim.findFirst({ where: { instituteId, reference }, select: { id: true, studentProfileId: true, status: true } }),
  ])
  if (!institute?.upiId || !fees) fail(400, "Please pay at the institute's office.")
  if (known && (known.studentProfileId !== studentId || known.status !== "REJECTED")) fail(409, "This UPI reference number was already sent. Please check it, or contact the institute.")
  if (open >= MAX_OPEN_CLAIMS) fail(429, "The institute is still checking your earlier payments. Please wait for that.")
  if (known) {
    // Sent again after "not received", for example with a corrected amount.
    await prisma.paymentClaim.updateMany({ where: { id: known.id, status: "REJECTED" }, data: { status: "PENDING", amount, createdAt: new Date(), checkedAt: null, checkedByName: null } })
  } else {
    try {
      await prisma.paymentClaim.create({ data: { instituteId, studentProfileId: studentId, amount, reference, status: "PENDING" } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") fail(409, "This UPI reference number was already sent.")
      throw error
    }
  }
  return { claims: await studentClaims(instituteId, studentId) }
}

/** Payments the owner has to look up in the bank app. */
async function openClaims(context: Context) {
  const claims = await prisma.paymentClaim.findMany({ where: { instituteId: context.instituteId, status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 200 })
  if (!claims.length) return { claims: [] }
  const [students, payments] = await Promise.all([
    prisma.studentProfile.findMany({ where: { instituteId: context.instituteId, id: { in: claims.map((claim) => claim.studentProfileId) } }, select: STUDENT_SELECT }),
    prisma.feePayment.findMany({ where: { instituteId: context.instituteId, reference: { in: claims.map((claim) => claim.reference) } }, select: { reference: true, receiptNo: true, voidedAt: true } }),
  ])
  return {
    claims: claims.flatMap((claim) => {
      const student = students.find((item) => item.id === claim.studentProfileId)
      if (!student) return []
      return [{
        id: claim.id, amount: claim.amount, reference: claim.reference, createdAt: claim.createdAt,
        day: dayString(new Date(claim.createdAt.getTime() + 5.5 * 60 * 60 * 1000)),
        studentId: student.id, name: student.name, standard: student.standard, batch: student.batch, parentPhone: student.parentPhone,
        // The same number is already on a receipt: probably paid once, reported twice.
        receiptNo: payments.find((payment) => payment.reference === claim.reference && !payment.voidedAt)?.receiptNo ?? null,
      }]
    }),
  }
}

async function rejectClaim(context: Context, claimId: string) {
  const updated = await prisma.paymentClaim.updateMany({
    where: { id: claimId, instituteId: context.instituteId, status: "PENDING" },
    data: { status: "REJECTED", checkedByName: context.user.name, checkedAt: new Date() },
  })
  if (!updated.count) fail(409, "This payment was already checked.")
  return { ok: true }
}

async function markReminded(context: Context, body: JsonRecord) {
  const ids = idList(body.studentIds)
  if (!ids.length) fail(400, "Choose at least one student.")
  const updated = await prisma.studentFee.updateMany({
    where: { instituteId: context.instituteId, studentProfileId: { in: ids }, isActive: true },
    data: { lastRemindedAt: new Date() },
  })
  return { ok: true, marked: updated.count }
}

/** Phone notification to parents with overdue fees. The amount is left out because it would show on a locked phone. */
async function pushReminders(context: Context) {
  const { students } = await dues(context, new URLSearchParams({ status: "overdue" }))
  const rows = students.filter((row) => row.canPush)
  const { reached } = await sendPush(rows.map((row) => ({
    to: [parentKey(row.studentId)], instituteId: context.instituteId, title: context.instituteName, body: `Fee reminder for ${row.name}. Tap to see the details.`, tag: `fees-${row.studentId}`,
  })))
  const studentIds = rows.filter((row) => reached.has(parentKey(row.studentId))).map((row) => row.studentId)
  if (studentIds.length) await markReminded(context, { studentIds })
  return { studentIds }
}

// ── Teacher pay ──────────────────────────────────────────────────────────────

/** Lectures of these teachers: the ones the owner/admin gave them, and the sheets they took themselves. */
async function lectureSessions(instituteId: string, profiles: { id: string; userId: string | null }[], month: string) {
  if (!profiles.length) return []
  const userIds = profiles.map((profile) => profile.userId).filter((id): id is string => Boolean(id))
  return prisma.attendanceSession.findMany({
    where: { instituteId, date: monthRange(month), OR: [{ taughtByProfileId: { in: profiles.map((profile) => profile.id) } }, { takenByUserId: { in: userIds } }] },
    select: { takenByUserId: true, taughtByProfileId: true, durationMinutes: true, date: true, subject: true, standard: true },
  })
}

const WORK_LOG_SELECT = {
  id: true, teacherProfileId: true, date: true, lectures: true, hours: true, subject: true, standard: true, note: true,
  recordedByName: true, updatedAt: true,
} as const

/** Month work (attendance + manual log) for each teacher profile, keyed by profile id. */
async function workByTeacher(instituteId: string, profiles: { id: string; userId: string | null }[], month: string) {
  const [sessions, logs] = await Promise.all([
    lectureSessions(instituteId, profiles, month),
    profiles.length
      ? prisma.teacherWorkLog.findMany({
        where: { instituteId, teacherProfileId: { in: profiles.map((profile) => profile.id) }, date: monthRange(month) },
        select: WORK_LOG_SELECT,
      })
      : Promise.resolve([]),
  ])
  const result = new Map<string, MonthWork>()
  for (const profile of profiles) {
    result.set(profile.id, monthWork(
      sessions.filter((session) => session.taughtByProfileId ? session.taughtByProfileId === profile.id : session.takenByUserId === profile.userId),
      logs.filter((log) => log.teacherProfileId === profile.id),
    ))
  }
  return { work: result, logs }
}

const TEACHER_PAYMENT_SELECT = {
  id: true, teacherProfileId: true, month: true, lectures: true, hours: true, amount: true, mode: true, reference: true,
  paidOn: true, note: true, recordedByName: true, voidedAt: true,
} as const

async function teacherPayMonth(context: Context, params: URLSearchParams) {
  const month = params.get("month") ? parseMonth(params.get("month")) : indiaToday().slice(0, 7)
  const [profiles, payments] = await Promise.all([
    prisma.teacherProfile.findMany({ where: { instituteId: context.instituteId }, orderBy: { name: "asc" } }),
    prisma.teacherPayment.findMany({ where: { instituteId: context.instituteId, month }, select: TEACHER_PAYMENT_SELECT, orderBy: { paidOn: "asc" } }),
  ])
  const { work } = await workByTeacher(context.instituteId, profiles, month)
  const teachers = profiles
    .map((profile) => {
      const own = payments.filter((payment) => payment.teacherProfileId === profile.id)
      const paid = own.filter((payment) => !payment.voidedAt).reduce((sum, payment) => sum + payment.amount, 0)
      const monthly = work.get(profile.id)!
      const suggestion = teacherPaySuggestion(profile.payType, profile.payRate, monthly)
      const status = paid <= 0 ? "UNPAID" : suggestion.amount !== null && paid < suggestion.amount ? "PART" : "PAID"
      return {
        id: profile.id, name: profile.name, phone: profile.phone, isActive: profile.isActive,
        payType: profile.payType, payRate: profile.payRate, suggestion, manualDays: monthly.manualDays, paid, status,
        payments: own.map((payment) => ({ ...payment, paidOn: dayString(payment.paidOn) })),
      }
    })
    .filter((teacher) => teacher.isActive || teacher.payments.length)
  return {
    month,
    totalPaid: teachers.reduce((sum, teacher) => sum + teacher.paid, 0),
    totalSuggested: teachers.reduce((sum, teacher) => sum + (teacher.suggestion.amount ?? 0), 0),
    teachers,
  }
}

async function payTeacher(context: Context, body: JsonRecord) {
  const profileId = objectId(body.teacherProfileId, "teacher")
  const profile = await prisma.teacherProfile.findFirst({ where: { id: profileId, instituteId: context.instituteId } })
  if (!profile) fail(404, "Teacher not found.")
  const month = parseMonth(body.month)
  const amount = wholeNumber(body.amount, "Amount", 1, MAX_AMOUNT)
  const lectures = body.lectures === undefined || body.lectures === null || body.lectures === "" ? null : wholeNumber(body.lectures, "Lectures", 0, 1000)
  const hoursRaw = body.hours === undefined || body.hours === null || body.hours === "" ? null : Number(body.hours)
  if (hoursRaw !== null && (!Number.isFinite(hoursRaw) || hoursRaw < 0 || hoursRaw > 1000)) fail(400, "Hours must be from 0 to 1,000.")
  const mode = paymentMode(body.mode)
  const paidOn = paidOnDay(body.paidOn)
  const payment = await prisma.teacherPayment.create({
    data: {
      instituteId: context.instituteId, teacherProfileId: profileId, month, lectures, hours: hoursRaw, amount, mode,
      reference: text(body.reference, "Reference", 60, false) || null, paidOn: parseDay(paidOn),
      note: text(body.note, "Note", 200, false) || null,
      recordedByUserId: context.user.id, recordedByName: context.user.name, voidedAt: null,
    },
    select: TEACHER_PAYMENT_SELECT,
  })
  return {
    payment: { ...payment, paidOn },
    slip: paySlipData(context.instituteName, profile, { ...payment, paidOn }),
    teacherPhone: profile.phone,
    whatsappMessage: paySlipMessage({ teacherName: profile.name, amount, month, lectures, mode, paidOn, instituteName: context.instituteName }),
  }
}

function paySlipData(
  instituteName: string,
  profile: { name: string; email: string; payType: string | null; payRate: number | null },
  payment: { month: string; lectures: number | null; hours: number | null; amount: number; mode: string; reference: string | null; paidOn: string; recordedByName: string; note: string | null },
) {
  return {
    instituteName, teacherName: profile.name, email: profile.email, payType: profile.payType, payRate: profile.payRate,
    month: payment.month, monthLabel: monthLabel(payment.month), lectures: payment.lectures, hours: payment.hours,
    amount: payment.amount, amountWords: amountInWords(payment.amount), mode: payment.mode, reference: payment.reference,
    paidOn: payment.paidOn, recordedByName: payment.recordedByName, note: payment.note,
  }
}

async function voidTeacherPayment(context: Context, paymentId: string) {
  if (context.role !== MembershipRole.OWNER) fail(403, "Only the institute owner can cancel a payment.")
  const updated = await prisma.teacherPayment.updateMany({
    where: { id: paymentId, instituteId: context.instituteId, voidedAt: null },
    data: { voidedAt: new Date() },
  })
  if (!updated.count) fail(404, "Payment not found or already cancelled.")
  return { ok: true }
}

/** A teacher's own pay (teacher portal). Never shows anyone else's. */
async function myPay(request: PlatformRequest, instituteId: string, params: URLSearchParams) {
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, [MembershipRole.CONDUCTOR, MembershipRole.OWNER, MembershipRole.ADMIN])
  await requireTeacherPermission(user, membership, "pay")
  const profile = await prisma.teacherProfile.findFirst({ where: { instituteId, userId: user.id } })
  const current = indiaToday().slice(0, 7)
  const month = params.get("month") ? parseMonth(params.get("month")) : current
  if (month > current) fail(400, "This month has not started yet.")
  if (!profile) return { month, profile: null, summary: null, days: [], payments: [] }
  const [{ work }, paidThatMonth, payments] = await Promise.all([
    workByTeacher(instituteId, [profile], month),
    prisma.teacherPayment.findMany({ where: { instituteId, teacherProfileId: profile.id, month }, select: { amount: true, voidedAt: true } }),
    prisma.teacherPayment.findMany({ where: { instituteId, teacherProfileId: profile.id }, select: TEACHER_PAYMENT_SELECT, orderBy: { paidOn: "desc" }, take: 36 }),
  ])
  const valid = payments.filter((payment) => !payment.voidedAt)
  const monthly = work.get(profile.id)!
  return {
    month,
    profile: { name: profile.name, payType: profile.payType, payRate: profile.payRate },
    summary: {
      ...teacherPaySuggestion(profile.payType, profile.payRate, monthly),
      paid: paidThatMonth.filter((payment) => !payment.voidedAt).reduce((sum, payment) => sum + payment.amount, 0),
    },
    // The office's own note on a day stays with the office.
    days: monthly.days.map(({ date, source, lectures, hours, subject, standard, classes }) => ({
      date, source, lectures, hours,
      classes: classes ?? [[subject, standard && `Class ${standard}`].filter(Boolean).join(" · ")].filter(Boolean),
    })),
    payments: valid.map((payment) => {
      const paidOn = dayString(payment.paidOn)
      return { ...payment, paidOn, slip: paySlipData(membership.institute.name, profile, { ...payment, paidOn }) }
    }),
  }
}

// ── Manual lecture/hours log ─────────────────────────────────────────────────

async function workLogMonth(context: Context, params: URLSearchParams) {
  const month = params.get("month") ? parseMonth(params.get("month")) : indiaToday().slice(0, 7)
  const only = params.get("teacherProfileId")
  const profiles = await prisma.teacherProfile.findMany({
    where: { instituteId: context.instituteId, ...(only ? { id: objectId(only, "teacher") } : {}) },
    select: { id: true, userId: true, name: true, isActive: true, payType: true, payRate: true },
    orderBy: { name: "asc" },
  })
  const { work, logs } = await workByTeacher(context.instituteId, profiles, month)
  const nameOf = new Map(profiles.map((profile) => [profile.id, profile.name]))
  return {
    month,
    today: indiaToday(),
    teachers: profiles.map((profile) => ({ id: profile.id, name: profile.name, isActive: profile.isActive, payType: profile.payType, payRate: profile.payRate, ...work.get(profile.id)! })),
    entries: logs
      .map((log) => ({ ...log, date: dayString(log.date), teacherName: nameOf.get(log.teacherProfileId) || "" }))
      .sort((a, b) => b.date.localeCompare(a.date) || a.teacherName.localeCompare(b.teacherName)),
  }
}

async function saveWorkLog(context: Context, body: JsonRecord) {
  const profileId = objectId(body.teacherProfileId, "teacher")
  const profile = await prisma.teacherProfile.findFirst({ where: { id: profileId, instituteId: context.instituteId }, select: { id: true } })
  if (!profile) fail(404, "Teacher not found.")
  const day = dayString(parseDay(body.date, "Date"))
  if (day > indiaToday()) fail(400, "Date can't be in the future.")
  const lectures = body.lectures === undefined || body.lectures === "" ? 0 : wholeNumber(body.lectures, "Lectures", 0, 20)
  let hours = lectures
  if (body.hours !== undefined && body.hours !== null && body.hours !== "") {
    hours = Number(typeof body.hours === "string" ? body.hours.replace(",", ".") : body.hours)
    if (!Number.isFinite(hours) || hours < 0 || hours > 16) fail(400, "Hours must be from 0 to 16.")
    hours = roundHours(hours)
  }
  const details = {
    lectures, hours,
    subject: text(body.subject, "Subject", 60, false) || null,
    standard: text(body.standard, "Class", 20, false) || null,
    note: text(body.note, "Note", 200, false) || null,
    recordedByUserId: context.user.id, recordedByName: context.user.name,
  }
  const date = parseDay(day)
  const entry = await prisma.teacherWorkLog.upsert({
    where: { teacherProfileId_date: { teacherProfileId: profileId, date } },
    create: { instituteId: context.instituteId, teacherProfileId: profileId, date, ...details },
    update: details,
    select: WORK_LOG_SELECT,
  })
  return { entry: { ...entry, date: day } }
}

async function deleteWorkLog(context: Context, logId: string) {
  const deleted = await prisma.teacherWorkLog.deleteMany({ where: { id: logId, instituteId: context.instituteId } })
  if (!deleted.count) fail(404, "Entry not found.")
  return { ok: true }
}

// ── Router ───────────────────────────────────────────────────────────────────

const FEES_ROUTE = /^\/institutes\/([a-f\d]{24})\/fees\/(plans|assign|student-fees|dues|students|payments|summary|reminded|notify|claims|teacher-pay|work-log)(?:\/([a-f\d]{24})(?:\/(void|receipt|reject))?)?$/

export async function dispatchFeesRequest(
  request: PlatformRequest,
  path: string,
  body: JsonRecord,
): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  const mine = /^\/institutes\/([a-f\d]{24})\/teacher-pay\/mine$/.exec(path)
  if (mine) {
    if (method !== "GET") fail(405, "Method not allowed.")
    return ok(await myPay(request, mine[1], new URL(request.url, "http://localhost").searchParams))
  }
  const route = FEES_ROUTE.exec(path)
  if (!route) return null
  const [, instituteId, section, itemId, action] = route
  const params = new URL(request.url, "http://localhost").searchParams
  const context = await managerContext(request, instituteId)

  if (section === "plans") {
    if (!itemId && !action && method === "GET") return ok(await listPlans(context))
    if (!itemId && !action && method === "POST") return ok(await savePlan(context, null, body), 201)
    if (itemId && !action && method === "PATCH") return ok(await savePlan(context, itemId, body))
  }
  if (section === "assign" && !itemId && method === "POST") return ok(await assignPlan(context, body))
  if (section === "student-fees" && itemId && !action && (method === "PATCH" || method === "DELETE")) {
    return ok(await updateStudentFee(context, itemId, method, body))
  }
  if (section === "dues" && !itemId && method === "GET") return ok(await dues(context, params))
  if (section === "students" && itemId && !action && method === "GET") return ok(await studentLedger(context, itemId))
  if (section === "summary" && !itemId && method === "GET") return ok(await summary(context, params))
  if (section === "reminded" && !itemId && method === "POST") return ok(await markReminded(context, body))
  if (section === "notify" && !itemId && method === "POST") return ok(await pushReminders(context))
  if (section === "payments") {
    if (!itemId && method === "GET") return ok(await listPayments(context, params))
    if (!itemId && method === "POST") return ok(await recordPayment(context, body), 201)
    if (itemId && action === "void" && method === "POST") return ok(await voidPayment(context, itemId, body))
    if (itemId && action === "receipt" && method === "GET") return ok(await receiptFor(context, itemId))
  }
  if (section === "claims") {
    if (!itemId && method === "GET") return ok(await openClaims(context))
    if (itemId && action === "reject" && method === "POST") return ok(await rejectClaim(context, itemId))
  }
  if (section === "teacher-pay") {
    if (!itemId && method === "GET") return ok(await teacherPayMonth(context, params))
    if (!itemId && method === "POST") return ok(await payTeacher(context, body), 201)
    if (itemId && action === "void" && method === "POST") return ok(await voidTeacherPayment(context, itemId))
  }
  if (section === "work-log" && !action) {
    if (!itemId && method === "GET") return ok(await workLogMonth(context, params))
    if (!itemId && method === "PUT") return ok(await saveWorkLog(context, body))
    if (itemId && method === "DELETE") return ok(await deleteWorkLog(context, itemId))
  }
  fail(405, "This fees action is not supported.")
}
