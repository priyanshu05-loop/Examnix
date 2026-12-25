<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { platformApiUrl } from "@/lib/platformApi"

type PlanId = "TRIAL" | "BASIC" | "PRO"
type Plan = {
  id: PlanId
  name: string
  pricePaise: number
  maxStudents: number
  maxExamsPerMonth: number | null
  highlights: string[]
}
type Billing = {
  plan: PlanId
  status: "TRIAL" | "ACTIVE" | "EXPIRED"
  endsAt: string
  daysLeft: number
  limits: Plan
  usage: { students: number; examsThisMonth: number }
  enforced: boolean
  subscriptionStatus: string | null
  canManage: boolean
  onlinePayment: boolean
  plans: Plan[]
  payments: { id: string; plan: string; amountPaise: number; status: string; paidAt: string; razorpayPaymentId: string }[]
}
type CheckoutStart = { keyId: string; subscriptionId: string; plan: PlanId; instituteName: string; email: string; name: string }
type RazorpayResponse = { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }
type RazorpayInstance = { open(): void; on(event: string, handler: (response: { error?: { description?: string } }) => void): void }
declare global {
  interface Window { Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance }
}

const props = defineProps<{ instituteId: string }>()

const billing = ref<Billing | null>(null)
const off = ref(false)
const loading = ref(false)
const error = ref("")
const message = ref("")
const busyPlan = ref<PlanId | "">("")
const cancelBusy = ref(false)
const expanded = ref(false)

const paidPlans = computed(() => billing.value?.plans.filter((plan) => plan.id !== "TRIAL") || [])
const needsAttention = computed(() => !!billing.value && (billing.value.status === "EXPIRED" || (billing.value.status === "TRIAL" && billing.value.daysLeft <= 3)))
const statusLabel = computed(() => {
  const value = billing.value
  if (!value) return ""
  if (value.status === "EXPIRED") return value.plan === "TRIAL" ? "Trial ended" : "Plan ended"
  if (value.status === "TRIAL") return `${value.daysLeft} ${value.daysLeft === 1 ? "day" : "days"} of trial left`
  return value.subscriptionStatus === "cancelled" ? `Active until ${shortDate(value.endsAt)} · won't renew` : `Active · renews by ${shortDate(value.endsAt)}`
})
const studentPercent = computed(() => percent(billing.value?.usage.students, billing.value?.limits.maxStudents))
const examPercent = computed(() => percent(billing.value?.usage.examsThisMonth, billing.value?.limits.maxExamsPerMonth ?? null))

function percent(used = 0, limit: number | null = 0): number {
  if (!limit) return 0
  return Math.min(100, Math.round((used / limit) * 100))
}

function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
}

function shortDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(platformApiUrl(`/api/platform/institutes/${encodeURIComponent(props.instituteId)}/billing${path}`), {
    credentials: "same-origin",
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  })
  const result = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

async function load() {
  if (!props.instituteId) return
  loading.value = true
  error.value = ""
  try {
    const loaded = await api<Billing & { enabled?: boolean }>("")
    // The server has online plans switched off: show nothing.
    off.value = loaded.enabled === false
    billing.value = off.value ? null : loaded
    expanded.value = needsAttention.value
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

function loadCheckoutScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error("Could not load the payment window. Check your internet connection and try again."))
    document.head.appendChild(script)
  })
}

async function choosePlan(plan: PlanId) {
  busyPlan.value = plan
  error.value = ""
  message.value = ""
  try {
    const [start] = await Promise.all([
      api<CheckoutStart>("/subscribe", { method: "POST", body: JSON.stringify({ plan }) }),
      loadCheckoutScript(),
    ])
    if (!window.Razorpay) throw new Error("The payment window is unavailable. Please try again.")
    const checkout = new window.Razorpay({
      key: start.keyId,
      subscription_id: start.subscriptionId,
      name: "Examnix",
      description: `${plan === "PRO" ? "Pro" : "Basic"} plan · ${start.instituteName}`,
      prefill: { name: start.name, email: start.email },
      notes: { instituteId: props.instituteId },
      theme: { color: "#2F5FE0" },
      handler: async (response: RazorpayResponse) => {
        busyPlan.value = plan
        try {
          billing.value = await api<Billing>("/verify", { method: "POST", body: JSON.stringify(response) })
          message.value = "Payment received — thank you! Your plan is active."
          expanded.value = false
        } catch (reason) {
          error.value = reason instanceof Error ? reason.message : String(reason)
        } finally {
          busyPlan.value = ""
        }
      },
      modal: { ondismiss: () => { busyPlan.value = "" } },
    })
    checkout.on("payment.failed", (response) => {
      error.value = response.error?.description || "The payment did not go through. No money was taken; please try again."
      busyPlan.value = ""
    })
    checkout.open()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
    busyPlan.value = ""
  }
}

async function cancelRenewal() {
  if (!window.confirm("Stop automatic renewal? Your plan stays active until the end of the period you have paid for.")) return
  cancelBusy.value = true
  error.value = ""
  try {
    billing.value = await api<Billing>("/cancel", { method: "POST", body: "{}" })
    message.value = "Automatic renewal stopped. You can choose a plan again any time."
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    cancelBusy.value = false
  }
}

watch(() => props.instituteId, load, { immediate: true })
defineExpose({ reload: load })
</script>

<template>
  <section
    v-if="!off"
    class="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1"
    :class="needsAttention ? 'ring-2 ring-redmargin/40' : 'ring-ink/[0.07]'"
    aria-labelledby="plan-billing-heading"
  >
    <div v-if="loading && !billing" class="space-y-3" aria-busy="true">
      <div class="h-4 w-40 animate-pulse rounded bg-ink/10" />
      <div class="h-3 w-64 animate-pulse rounded bg-ink/[0.06]" />
    </div>

    <template v-else-if="billing">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">Examnix plan</p>
          <h2 id="plan-billing-heading" class="mt-1 flex flex-wrap items-center gap-2 font-display text-2xl font-bold">
            {{ billing.limits.name }}
            <span
              class="rounded-full px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider"
              :class="billing.status === 'EXPIRED' ? 'bg-redmargin/15 text-redmargin' : billing.status === 'TRIAL' ? 'bg-hlyellow/60 text-ink' : 'bg-hlgreen/60 text-ink'"
            >{{ statusLabel }}</span>
          </h2>
          <p v-if="billing.status === 'EXPIRED'" class="mt-1 max-w-xl text-sm text-redmargin">
            Your institute is read-only for now: results and reports still work, but you can't add students or publish exams until you choose a plan.
          </p>
          <p v-else-if="billing.status === 'TRIAL'" class="mt-1 max-w-xl text-sm text-ink/55">
            Everything is unlocked during your free trial. Pick a plan any time to keep going without a break.
          </p>
        </div>
        <button
          class="min-h-[44px] rounded-xl px-4 py-2 text-sm font-bold"
          :class="billing.status === 'ACTIVE' ? 'border-2 border-ink/12 text-ink/70 hover:border-ink/30' : 'bg-pen text-white hover:bg-pen/90'"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >{{ expanded ? "Hide plans" : billing.status === "ACTIVE" ? "View plans" : "Choose a plan" }}</button>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <div class="rounded-xl bg-paper/70 p-3">
          <div class="flex items-baseline justify-between text-sm">
            <span class="font-bold">Active students</span>
            <span class="tabular-nums text-ink/60">{{ billing.usage.students }} / {{ billing.limits.maxStudents }}</span>
          </div>
          <div class="mt-2 h-2 overflow-hidden rounded-full bg-ink/[0.08]" role="progressbar" :aria-valuenow="studentPercent" aria-valuemin="0" aria-valuemax="100" aria-label="Students used">
            <div class="h-full rounded-full transition-all" :class="studentPercent >= 90 ? 'bg-redmargin' : 'bg-pen'" :style="{ width: `${studentPercent}%` }" />
          </div>
        </div>
        <div class="rounded-xl bg-paper/70 p-3">
          <div class="flex items-baseline justify-between text-sm">
            <span class="font-bold">Exams this month</span>
            <span class="tabular-nums text-ink/60">{{ billing.usage.examsThisMonth }} / {{ billing.limits.maxExamsPerMonth ?? "∞" }}</span>
          </div>
          <div class="mt-2 h-2 overflow-hidden rounded-full bg-ink/[0.08]" role="progressbar" :aria-valuenow="examPercent" aria-valuemin="0" aria-valuemax="100" aria-label="Exams used this month">
            <div class="h-full rounded-full transition-all" :class="examPercent >= 90 ? 'bg-redmargin' : 'bg-pen'" :style="{ width: `${examPercent}%` }" />
          </div>
        </div>
      </div>

      <p v-if="message" class="mt-4 rounded-xl bg-hlgreen/40 p-3 text-sm font-bold" role="status">{{ message }}</p>
      <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>

      <div v-if="expanded" class="mt-5">
        <div class="grid gap-4 md:grid-cols-2">
          <article
            v-for="plan in paidPlans"
            :key="plan.id"
            class="relative flex flex-col rounded-2xl border-2 p-5"
            :class="plan.id === 'PRO' ? 'border-pen bg-pen/[0.03]' : 'border-ink/10 bg-white'"
          >
            <span v-if="plan.id === 'PRO'" class="absolute -top-3 right-4 rounded-full bg-hlyellow px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-wider">Most popular</span>
            <h3 class="font-display text-xl font-bold">{{ plan.name }}</h3>
            <p class="mt-1"><span class="font-display text-3xl font-extrabold">{{ rupees(plan.pricePaise) }}</span><span class="text-sm text-ink/55"> / month</span></p>
            <ul class="mt-3 flex-1 space-y-1.5 text-sm text-ink/70">
              <li v-for="item in plan.highlights" :key="item" class="flex gap-2"><span class="font-bold text-correct" aria-hidden="true">✓</span>{{ item }}</li>
            </ul>
            <button
              v-if="billing.canManage && billing.onlinePayment"
              class="mt-4 min-h-[48px] rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50"
              :class="plan.id === 'PRO' ? 'bg-pen text-white hover:bg-pen/90' : 'border-2 border-pen text-pen hover:bg-pen/5'"
              :disabled="!!busyPlan || (billing.status === 'ACTIVE' && billing.plan === plan.id && billing.subscriptionStatus !== 'cancelled')"
              @click="choosePlan(plan.id)"
            >
              {{ busyPlan === plan.id ? "Opening payment…" : billing.status === "ACTIVE" && billing.plan === plan.id && billing.subscriptionStatus !== "cancelled" ? "Your current plan" : `Choose ${plan.name}` }}
            </button>
          </article>
        </div>
        <p v-if="!billing.canManage" class="mt-3 text-sm text-ink/55">Only the institute owner can change the plan.</p>
        <p v-else-if="!billing.onlinePayment" class="mt-3 text-sm text-ink/55">Online payment is being set up. To upgrade now, contact the Examnix team and we'll activate your plan.</p>
        <p v-else class="mt-3 text-xs text-ink/45">Pay securely by UPI, card or net banking through Razorpay. Renews monthly; cancel any time.</p>

        <div v-if="billing.payments.length" class="mt-5">
          <h3 class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">Payment history</h3>
          <ul class="mt-2 divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.07]">
            <li v-for="payment in billing.payments" :key="payment.id" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
              <span>{{ shortDate(payment.paidAt) }} · {{ payment.plan }}</span>
              <span class="font-bold tabular-nums">{{ rupees(payment.amountPaise) }}</span>
            </li>
          </ul>
        </div>

        <button
          v-if="billing.canManage && billing.status === 'ACTIVE' && billing.subscriptionStatus && billing.subscriptionStatus !== 'cancelled'"
          class="mt-4 text-sm font-bold text-ink/50 underline decoration-ink/20 underline-offset-4 hover:text-redmargin disabled:opacity-50"
          :disabled="cancelBusy"
          @click="cancelRenewal"
        >{{ cancelBusy ? "Stopping renewal…" : "Stop automatic renewal" }}</button>
      </div>
    </template>

    <p v-else-if="error" class="text-sm text-redmargin" role="alert">{{ error }}</p>
  </section>
</template>
