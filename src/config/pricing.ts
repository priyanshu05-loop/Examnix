// Examnix plans, shared by the server (limits) and the app (pricing pages).
// Prices must match the Razorpay plans set in RAZORPAY_PLAN_BASIC / RAZORPAY_PLAN_PRO.

export type PlanId = "TRIAL" | "BASIC" | "PRO"

export type PlanDefinition = {
  id: PlanId
  name: string
  /** Monthly price in paise. */
  pricePaise: number
  maxStudents: number
  /** Exams published per calendar month; null means unlimited. */
  maxExamsPerMonth: number | null
  highlights: string[]
}

export const TRIAL_DAYS = 14

export const PLANS: Record<PlanId, PlanDefinition> = {
  TRIAL: {
    id: "TRIAL",
    name: "Free trial",
    pricePaise: 0,
    maxStudents: 50,
    maxExamsPerMonth: 5,
    highlights: [`${TRIAL_DAYS} days free`, "Up to 50 students", "5 exams a month", "All core features"],
  },
  BASIC: {
    id: "BASIC",
    name: "Basic",
    pricePaise: 99_900,
    maxStudents: 200,
    maxExamsPerMonth: 30,
    highlights: ["Up to 200 students", "30 exams a month", "Student & teacher portals", "Results, reports & Excel exports", "Priza AI tutor & Boarddeck"],
  },
  PRO: {
    id: "PRO",
    name: "Pro",
    pricePaise: 249_900,
    maxStudents: 1000,
    maxExamsPerMonth: null,
    highlights: ["Up to 1,000 students", "Unlimited exams", "Everything in Basic", "Priority support"],
  },
}

export function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
}
