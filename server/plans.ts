import { getEnv } from "./core.js"
import { prisma } from "./db.js"

export type { PlanDefinition, PlanId } from "../src/config/pricing.js"
export { PLANS, TRIAL_DAYS } from "../src/config/pricing.js"
import { PLANS, TRIAL_DAYS, type PlanId } from "../src/config/pricing.js"

export type BillingStatus = "TRIAL" | "ACTIVE" | "EXPIRED"
export type LimitKind = "students" | "exams"

const DAY_MS = 24 * 60 * 60 * 1000

export const PAID_PLANS: PlanId[] = ["BASIC", "PRO"]

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

/** The Examnix plan/payment gateway (Razorpay). Off unless BILLING_ENABLED=true; while off, nothing is charged or limited. */
export function billingEnabled(): boolean {
  return getEnv("BILLING_ENABLED").trim().toLowerCase() === "true"
}

/** Limits are only enforced once billing is on and BILLING_ENFORCED=true, so turning billing on is a deliberate step. */
export function billingEnforced(): boolean {
  return billingEnabled() && getEnv("BILLING_ENFORCED").trim().toLowerCase() === "true"
}

export function isPlanId(value: unknown): value is PlanId {
  return value === "TRIAL" || value === "BASIC" || value === "PRO"
}

type InstituteBillingFields = {
  plan: string | null
  trialEndsAt: Date | null
  paidUntil: Date | null
  createdAt: Date
}

export function billingState(institute: InstituteBillingFields, now = new Date()) {
  const storedPlan: PlanId = isPlanId(institute.plan) ? institute.plan : "TRIAL"
  const trialEndsAt = institute.trialEndsAt ?? new Date(institute.createdAt.getTime() + TRIAL_DAYS * DAY_MS)
  let plan: PlanId = storedPlan
  let status: BillingStatus
  let endsAt: Date

  if (storedPlan !== "TRIAL" && institute.paidUntil && institute.paidUntil > now) {
    status = "ACTIVE"
    endsAt = institute.paidUntil
  } else if (storedPlan !== "TRIAL" && institute.paidUntil) {
    status = "EXPIRED"
    endsAt = institute.paidUntil
  } else {
    plan = "TRIAL"
    status = trialEndsAt > now ? "TRIAL" : "EXPIRED"
    endsAt = trialEndsAt
  }

  const daysLeft = Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS))
  return { plan, status, endsAt, daysLeft, limits: PLANS[plan] }
}

function startOfMonth(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

export async function instituteUsage(instituteId: string) {
  const thisMonth = { instituteId, createdAt: { gte: startOfMonth() } }
  // Paper tests are free. They are subtracted because older exams have no mode at all.
  const [students, exams, paperTests] = await Promise.all([
    prisma.studentProfile.count({ where: { instituteId, isActive: true } }),
    prisma.exam.count({ where: thisMonth }),
    prisma.exam.count({ where: { ...thisMonth, mode: "PAPER" } }),
  ])
  return { students, examsThisMonth: exams - paperTests }
}

export async function loadInstituteBilling(instituteId: string) {
  const institute = await prisma.institute.findUnique({
    where: { id: instituteId },
    select: {
      id: true, name: true, plan: true, trialEndsAt: true, paidUntil: true, createdAt: true,
      razorpaySubscriptionId: true, razorpaySubscriptionStatus: true,
    },
  })
  if (!institute) fail(404, "Institute not found.")
  return { institute, state: billingState(institute) }
}

/**
 * Call before adding a student or publishing an exam. Expired institutes become read-only:
 * existing exams, attempts and reports keep working, but nothing new can be added.
 */
export async function assertCanAdd(instituteId: string, kind: LimitKind, adding = 1): Promise<void> {
  if (!billingEnforced()) return
  const { state } = await loadInstituteBilling(instituteId)
  if (state.status === "EXPIRED") {
    fail(402, state.plan === "TRIAL"
      ? "Your free trial has ended. Choose a plan in Plan & billing to add students or publish exams. Your existing data is safe."
      : "Your Examnix plan has ended. Renew it in Plan & billing to add students or publish exams. Your existing data is safe.")
  }
  const usage = await instituteUsage(instituteId)
  const limits = state.limits
  if (kind === "students" && usage.students + adding > limits.maxStudents) {
    fail(402, `Your ${limits.name} plan allows up to ${limits.maxStudents} active students. Upgrade in Plan & billing, or deactivate students who have left.`)
  }
  if (kind === "exams" && limits.maxExamsPerMonth !== null && usage.examsThisMonth + adding > limits.maxExamsPerMonth) {
    fail(402, `Your ${limits.name} plan allows ${limits.maxExamsPerMonth} exams a month. Upgrade in Plan & billing to publish more this month.`)
  }
}

export function newInstituteTrialFields(now = new Date()) {
  return { plan: "TRIAL", trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY_MS) }
}
