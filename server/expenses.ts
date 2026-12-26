import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { dayString, indiaToday, parseDay } from "./attendance.js"
import { monthRange, parseMonth } from "./fees.js"
import { PAYMENT_MODES, type PaymentMode } from "../src/config/money.js"
import { EXPENSE_CATEGORIES, type ExpenseCategory } from "../src/config/expenses.js"

type JsonRecord = Record<string, unknown>
type Money = { amount: number; voidedAt?: Date | null }

const MAX_AMOUNT = 1_00_00_000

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

const total = (rows: Money[]) => rows.filter((row) => !row.voidedAt).reduce((sum, row) => sum + row.amount, 0)

/** Money in and out for a month. Cancelled entries never count. */
export function monthSummary(fees: Money[], expenses: (Money & { category: string })[], teacherPay: Money[]) {
  const byCategory: Record<string, number> = {}
  for (const row of expenses) if (!row.voidedAt) byCategory[row.category] = (byCategory[row.category] || 0) + row.amount
  const collected = total(fees)
  const spent = total(expenses)
  const teachers = total(teacherPay)
  return { collected, expenses: spent, teacherPay: teachers, left: collected - spent - teachers, byCategory }
}

async function month(instituteId: string, params: URLSearchParams) {
  const value = params.get("month") ? parseMonth(params.get("month")) : indiaToday().slice(0, 7)
  const where = { instituteId, paidOn: monthRange(value) }
  const [rows, fees, teacherPay] = await Promise.all([
    prisma.expense.findMany({ where, orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }] }),
    prisma.feePayment.findMany({ where, select: { amount: true, voidedAt: true } }),
    prisma.teacherPayment.findMany({ where, select: { amount: true, voidedAt: true } }),
  ])
  return {
    month: value,
    today: indiaToday(),
    summary: monthSummary(fees, rows, teacherPay),
    entries: rows.map(({ instituteId: _instituteId, recordedByUserId: _recordedByUserId, ...row }) => ({ ...row, paidOn: dayString(row.paidOn) })),
  }
}

function expenseData(body: JsonRecord) {
  const category = text(body.category, "Category", 20).toUpperCase() as ExpenseCategory
  if (!EXPENSE_CATEGORIES.includes(category)) fail(400, "Choose a category.")
  const mode = text(body.mode, "Payment mode", 10).toUpperCase() as PaymentMode
  if (!PAYMENT_MODES.includes(mode)) fail(400, "Payment mode must be cash, UPI, bank, cheque or card.")
  const amount = typeof body.amount === "string" && body.amount.trim() ? Number(body.amount.replace(/[₹,\s]/g, "")) : body.amount
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) fail(400, "Amount must be a whole number of rupees, 1 or more.")
  const day = body.paidOn ? dayString(parseDay(body.paidOn, "Date")) : indiaToday()
  if (day > indiaToday()) fail(400, "Date can't be in the future.")
  return {
    category, mode, amount,
    title: text(body.title, "What was it for", 120),
    paidOn: parseDay(day),
    note: text(body.note, "Note", 300, false) || null,
  }
}

export async function dispatchExpensesRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const route = /^\/institutes\/([a-f\d]{24})\/expenses(?:\/([a-f\d]{24})(\/void)?)?$/.exec(path)
  if (!route) return null
  const [, instituteId, expenseId, voiding] = route
  const method = request.method.toUpperCase()
  const user = await requireUser(request.headers)
  const { role } = await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])

  if (method === "GET" && !expenseId) return ok(await month(instituteId, new URL(request.url, "http://localhost").searchParams))
  if (method === "POST" && !expenseId) {
    // voidedAt is written as null (not left out) so the "not cancelled" filters below match it in MongoDB.
    const expense = await prisma.expense.create({ data: { instituteId, ...expenseData(body), voidedAt: null, recordedByUserId: user.id, recordedByName: user.name } })
    return ok({ id: expense.id }, 201)
  }
  if (method === "PATCH" && expenseId && !voiding) {
    const updated = await prisma.expense.updateMany({ where: { id: expenseId, instituteId, voidedAt: null }, data: expenseData(body) })
    if (!updated.count) fail(404, "Expense not found or already cancelled.")
    return ok({ ok: true })
  }
  if (method === "POST" && expenseId && voiding) {
    if (role !== MembershipRole.OWNER) fail(403, "Only the institute owner can cancel an expense.")
    const updated = await prisma.expense.updateMany({
      where: { id: expenseId, instituteId, voidedAt: null },
      data: { voidedAt: new Date(), voidReason: text(body.reason, "Reason", 200) },
    })
    if (!updated.count) fail(404, "Expense not found or already cancelled.")
    return ok({ ok: true })
  }
  fail(405, "Method not allowed.")
}
