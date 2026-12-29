import { createHmac, timingSafeEqual } from "node:crypto"
import { MembershipRole } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"
import { prisma } from "./db.js"
import {
  billingEnabled,
  billingEnforced,
  instituteUsage,
  isPlanId,
  loadInstituteBilling,
  PAID_PLANS,
  PLANS,
  type PlanId,
} from "./plans.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

type JsonRecord = Record<string, unknown>
type RazorpaySubscription = {
  id: string
  plan_id: string
  status: string
  current_end?: number | null
  notes?: Record<string, string> | null
}

const RAZORPAY_API = "https://api.razorpay.com/v1"
/** Extra time after a billing period ends, so a late webhook or retry never locks an institute out. */
const GRACE_MS = 2 * 24 * 60 * 60 * 1000
const MONTH_MS = 31 * 24 * 60 * 60 * 1000

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function noStore(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

function razorpayKeys() {
  const keyId = getEnv("RAZORPAY_KEY_ID").trim()
  const keySecret = getEnv("RAZORPAY_KEY_SECRET").trim()
  return keyId && keySecret ? { keyId, keySecret } : null
}

function razorpayPlanId(plan: PlanId): string {
  return plan === "BASIC" ? getEnv("RAZORPAY_PLAN_BASIC").trim() : plan === "PRO" ? getEnv("RAZORPAY_PLAN_PRO").trim() : ""
}

function planForRazorpayPlanId(planId: string): PlanId | null {
  for (const plan of PAID_PLANS) if (razorpayPlanId(plan) && razorpayPlanId(plan) === planId) return plan
  return null
}

async function razorpay<T>(method: "GET" | "POST", path: string, body?: JsonRecord): Promise<T> {
  const keys = razorpayKeys()
  if (!keys) fail(503, "Online payment is not set up yet. Please contact Examnix support.")
  const response = await fetch(`${RAZORPAY_API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const result = await response.json().catch(() => ({})) as T & { error?: { description?: string } }
  if (!response.ok) {
    console.error("Razorpay request failed.", method, path, response.status, result.error?.description)
    fail(502, "The payment service did not respond correctly. Please try again in a minute.")
  }
  return result
}

function hmacHex(secret: string, value: string | Buffer): string {
  return createHmac("sha256", secret).update(value).digest("hex")
}

function sameHex(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(provided, "utf8")
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Applies a subscription's paid period to the institute that owns it. */
async function applySubscription(instituteId: string, subscription: RazorpaySubscription) {
  const plan = planForRazorpayPlanId(subscription.plan_id)
    ?? (isPlanId(subscription.notes?.plan) && subscription.notes?.plan !== "TRIAL" ? subscription.notes.plan as PlanId : null)
  if (!plan) {
    console.error("Razorpay subscription has an unknown plan.", subscription.id, subscription.plan_id)
    return
  }
  const periodEnd = subscription.current_end ? subscription.current_end * 1000 : Date.now() + MONTH_MS
  const paidUntil = new Date(periodEnd + GRACE_MS)
  const institute = await prisma.institute.findUnique({ where: { id: instituteId }, select: { paidUntil: true } })
  if (!institute) return
  await prisma.institute.update({
    where: { id: instituteId },
    data: {
      plan,
      // Never shorten time that was already paid for.
      paidUntil: institute.paidUntil && institute.paidUntil > paidUntil ? institute.paidUntil : paidUntil,
      razorpaySubscriptionId: subscription.id,
      razorpaySubscriptionStatus: subscription.status,
    },
  })
}

async function recordPayment(input: {
  instituteId: string
  paymentId: string
  subscriptionId: string | null
  plan: string
  amountPaise: number
  status: string
}) {
  await prisma.subscriptionPayment.upsert({
    where: { razorpayPaymentId: input.paymentId },
    create: {
      instituteId: input.instituteId,
      razorpayPaymentId: input.paymentId,
      razorpaySubscriptionId: input.subscriptionId,
      plan: input.plan,
      amountPaise: input.amountPaise,
      status: input.status,
    },
    update: { status: input.status },
  })
}

async function billingSummary(instituteId: string, role: MembershipRole) {
  const [{ institute, state }, usage, payments] = await Promise.all([
    loadInstituteBilling(instituteId),
    instituteUsage(instituteId),
    role === MembershipRole.OWNER || role === MembershipRole.ADMIN
      ? prisma.subscriptionPayment.findMany({
        where: { instituteId },
        orderBy: { paidAt: "desc" },
        take: 12,
        select: { id: true, plan: true, amountPaise: true, status: true, paidAt: true, razorpayPaymentId: true },
      })
      : Promise.resolve([]),
  ])
  const keys = razorpayKeys()
  return {
    plan: state.plan,
    status: state.status,
    endsAt: state.endsAt,
    daysLeft: state.daysLeft,
    limits: state.limits,
    usage,
    enforced: billingEnforced(),
    subscriptionStatus: institute.razorpaySubscriptionStatus,
    canManage: role === MembershipRole.OWNER,
    onlinePayment: Boolean(keys && PAID_PLANS.every((plan) => razorpayPlanId(plan))),
    plans: [PLANS.TRIAL, PLANS.BASIC, PLANS.PRO],
    payments,
  }
}

export async function dispatchBillingRequest(
  request: PlatformRequest,
  path: string,
  body: JsonRecord,
): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  const route = /^\/institutes\/([a-f\d]{24})\/billing(?:\/(subscribe|verify|cancel))?$/.exec(path)
  if (!route) return null
  const instituteId = route[1]
  const action = route[2] || ""
  const user = await requireUser(request.headers)

  if (!action && method === "GET") {
    const membership = await requireMembership(user.id, instituteId, [
      MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
    ])
    if (!billingEnabled()) return noStore({ enabled: false })
    return noStore({ enabled: true, ...await billingSummary(instituteId, membership.role) })
  }
  if (method !== "POST" || !action) fail(405, "This billing action is not supported.")
  if (!billingEnabled()) fail(503, "Online plan payments are turned off for now.")

  // Only the institute owner can start, confirm or cancel payments.
  const membership = await requireMembership(user.id, instituteId, [MembershipRole.OWNER])
  const keys = razorpayKeys()
  if (!keys) fail(503, "Online payment is not set up yet. Please contact Examnix support.")

  if (action === "subscribe") {
    const plan = body.plan
    if (plan !== "BASIC" && plan !== "PRO") fail(400, "Choose the Basic or Pro plan.")
    const planId = razorpayPlanId(plan)
    if (!planId) fail(503, "This plan is not available for online payment yet. Please contact Examnix support.")
    const subscription = await razorpay<RazorpaySubscription & { short_url?: string }>("POST", "/subscriptions", {
      plan_id: planId,
      total_count: 120,
      quantity: 1,
      customer_notify: 1,
      notes: { instituteId, plan, institute: membership.institute.name.slice(0, 200) },
    })
    return noStore({
      keyId: keys.keyId,
      subscriptionId: subscription.id,
      plan,
      instituteName: membership.institute.name,
      email: user.email,
      name: user.name,
    })
  }

  if (action === "verify") {
    const paymentId = typeof body.razorpay_payment_id === "string" ? body.razorpay_payment_id : ""
    const subscriptionId = typeof body.razorpay_subscription_id === "string" ? body.razorpay_subscription_id : ""
    const signature = typeof body.razorpay_signature === "string" ? body.razorpay_signature : ""
    if (!paymentId || !subscriptionId || !signature) fail(400, "The payment confirmation is incomplete.")
    if (!sameHex(hmacHex(keys.keySecret, `${paymentId}|${subscriptionId}`), signature)) {
      fail(400, "We could not confirm this payment. If money was deducted, it will be confirmed automatically shortly.")
    }
    // Read the subscription from Razorpay instead of trusting the browser for plan and period.
    const subscription = await razorpay<RazorpaySubscription>("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}`)
    if (subscription.notes?.instituteId !== instituteId) fail(400, "This payment belongs to a different institute.")
    const previous = await prisma.institute.findUnique({
      where: { id: instituteId },
      select: { razorpaySubscriptionId: true, razorpaySubscriptionStatus: true },
    })
    await applySubscription(instituteId, subscription)
    const plan = planForRazorpayPlanId(subscription.plan_id) ?? String(subscription.notes?.plan || "")
    const payment = await razorpay<{ amount?: number; status?: string }>("GET", `/payments/${encodeURIComponent(paymentId)}`)
      .catch(() => ({ amount: 0, status: "captured" }))
    await recordPayment({
      instituteId,
      paymentId,
      subscriptionId,
      plan,
      amountPaise: payment.amount ?? 0,
      status: payment.status ?? "captured",
    })
    // Switching plans: stop the old subscription so the institute is never charged twice.
    if (previous?.razorpaySubscriptionId && previous.razorpaySubscriptionId !== subscriptionId &&
      ["active", "authenticated", "pending"].includes(previous.razorpaySubscriptionStatus || "")) {
      await razorpay("POST", `/subscriptions/${encodeURIComponent(previous.razorpaySubscriptionId)}/cancel`, { cancel_at_cycle_end: 0 })
        .catch((error) => console.error("Could not cancel the previous Razorpay subscription.", error))
    }
    return noStore(await billingSummary(instituteId, membership.role))
  }

  // cancel: stop renewing at the end of the period that is already paid for.
  const institute = await prisma.institute.findUnique({ where: { id: instituteId }, select: { razorpaySubscriptionId: true } })
  if (!institute?.razorpaySubscriptionId) fail(400, "There is no active subscription to cancel.")
  const cancelled = await razorpay<RazorpaySubscription>(
    "POST",
    `/subscriptions/${encodeURIComponent(institute.razorpaySubscriptionId)}/cancel`,
    { cancel_at_cycle_end: 1 },
  )
  await prisma.institute.update({
    where: { id: instituteId },
    data: { razorpaySubscriptionStatus: cancelled.status || "cancelled" },
  })
  return noStore(await billingSummary(instituteId, membership.role))
}

/** Stops a subscription at once, for an institute that is being deleted. */
export async function endSubscriptionNow(subscriptionId: string): Promise<void> {
  const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`
  const { status } = await razorpay<RazorpaySubscription>("GET", path)
  if (["cancelled", "completed", "expired"].includes(status ?? "")) return
  await razorpay<RazorpaySubscription>("POST", `${path}/cancel`, { cancel_at_cycle_end: 0 })
}

/** Razorpay webhook: keeps plans in step with renewals, failures and cancellations. */
export async function handleRazorpayWebhook(rawBody: Buffer, signature: string): Promise<{ status: number; json: unknown }> {
  const secret = getEnv("RAZORPAY_WEBHOOK_SECRET").trim()
  if (!secret) return { status: 503, json: { error: "Webhook secret is not configured." } }
  if (!signature || !sameHex(hmacHex(secret, rawBody), signature)) {
    return { status: 400, json: { error: "Invalid signature." } }
  }
  let event: {
    event?: string
    payload?: {
      subscription?: { entity?: RazorpaySubscription }
      payment?: { entity?: { id?: string; amount?: number; status?: string } }
    }
  }
  try {
    event = JSON.parse(rawBody.toString("utf8"))
  } catch {
    return { status: 400, json: { error: "Invalid JSON." } }
  }
  const subscription = event.payload?.subscription?.entity
  if (!subscription?.id) return { status: 200, json: { ok: true, ignored: true } }

  const institute = await prisma.institute.findFirst({
    where: { razorpaySubscriptionId: subscription.id },
    select: { id: true },
  }) ?? (subscription.notes?.instituteId && /^[a-f\d]{24}$/.test(subscription.notes.instituteId)
    ? await prisma.institute.findUnique({ where: { id: subscription.notes.instituteId }, select: { id: true } })
    : null)
  if (!institute) return { status: 200, json: { ok: true, ignored: true } }

  switch (event.event) {
    case "subscription.activated":
    case "subscription.charged": {
      await applySubscription(institute.id, subscription)
      const payment = event.payload?.payment?.entity
      if (payment?.id) {
        await recordPayment({
          instituteId: institute.id,
          paymentId: payment.id,
          subscriptionId: subscription.id,
          plan: planForRazorpayPlanId(subscription.plan_id) ?? String(subscription.notes?.plan || ""),
          amountPaise: payment.amount ?? 0,
          status: payment.status ?? "captured",
        })
      }
      break
    }
    default: {
      // pending, halted, cancelled, completed, paused…: record the status; paid time simply runs out.
      const current = await prisma.institute.findUnique({ where: { id: institute.id }, select: { razorpaySubscriptionId: true } })
      if (current?.razorpaySubscriptionId === subscription.id) {
        await prisma.institute.update({
          where: { id: institute.id },
          data: { razorpaySubscriptionStatus: subscription.status },
        })
      }
    }
  }
  return { status: 200, json: { ok: true } }
}
