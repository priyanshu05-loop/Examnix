<script setup lang="ts">
import { onMounted, ref } from "vue"
import { platformApiUrl } from "@/lib/platformApi"
import { inr, PAYMENT_MODE_LABEL, type PaymentMode } from "@/config/money"

// The student's own fees: what is left, the next date and the last payments. Only to look at.
type Fees = {
  total: number; paid: number; balance: number; dueNow: number; status: string; overdueSince: string | null
  nextDue: { dueDate: string; amount: number; label: string } | null
  payments: { receiptNo: number; amount: number; mode: string; paidOn: string; planName: string }[]
}
const fees = ref<Fees | null>(null)
const state = ref<"loading" | "ready" | "error">("loading")
const error = ref("")
const day = (value: string | null) => value ? new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : ""

async function load() {
  state.value = "loading"
  try {
    const response = await fetch(platformApiUrl("/api/platform/student/fees"), { credentials: "same-origin" })
    const result = await response.json().catch(() => ({})) as { fees?: Fees | null; error?: string }
    if (!response.ok) throw new Error(result.error || "Your fees could not be loaded.")
    fees.value = result.fees ?? null
    state.value = "ready"
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
    state.value = "error"
  }
}
onMounted(load)
</script>

<template>
  <div v-if="state === 'loading'" class="mt-6 h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" aria-label="Loading your fees" />
  <div v-else-if="state === 'error'" class="mt-6 rounded-2xl bg-white p-5 ring-1 ring-redmargin/30" role="alert"><p class="text-sm text-redmargin">{{ error }}</p><button class="mt-3 min-h-[44px] rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="load">Try again</button></div>
  <p v-else-if="!fees" class="mt-6 rounded-2xl bg-white p-8 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">Your institute has not added your fees yet.</p>
  <section v-else class="mt-6 max-w-2xl rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="my-fees">
    <h2 id="my-fees" class="font-display text-2xl font-bold">My fees</h2>
    <p class="mt-3 text-sm text-ink/65">Left to pay</p>
    <p class="font-display text-4xl font-extrabold tabular-nums" :class="fees.status === 'OVERDUE' ? 'text-redmargin' : fees.balance ? '' : 'text-correct'">{{ inr(fees.balance) }}</p>
    <p class="mt-1 text-sm text-ink/65">{{ inr(fees.paid) }} paid of {{ inr(fees.total) }}</p>
    <p v-if="fees.status === 'OVERDUE'" class="mt-3 rounded-xl bg-redmargin/[0.07] p-3 text-sm font-bold text-redmargin">{{ inr(fees.dueNow) }} was due on {{ day(fees.overdueSince) }}. Please tell your parents.</p>
    <p v-else-if="fees.dueNow > 0" class="mt-3 rounded-xl bg-hlyellow/40 p-3 text-sm font-bold">{{ inr(fees.dueNow) }} is due now.</p>
    <p v-else-if="fees.nextDue" class="mt-3 rounded-xl bg-paper p-3 text-sm">Next: <b>{{ inr(fees.nextDue.amount) }}</b> ({{ fees.nextDue.label }}) on {{ day(fees.nextDue.dueDate) }}</p>
    <p v-else class="mt-3 rounded-xl bg-hlgreen/40 p-3 text-sm font-bold">All fees paid.</p>
    <h3 class="mt-6 font-bold">Last payments</h3>
    <p v-if="!fees.payments.length" class="mt-1 text-sm text-ink/65">No payments yet.</p>
    <ul v-else class="mt-1 divide-y divide-ink/[0.07] text-sm">
      <li v-for="payment in fees.payments" :key="payment.receiptNo" class="flex justify-between gap-3 py-3">
        <span>{{ day(payment.paidOn) }} <small class="block text-ink/65">{{ PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode }} · receipt #{{ payment.receiptNo }}</small></span>
        <b class="tabular-nums">{{ inr(payment.amount) }}</b>
      </li>
    </ul>
  </section>
</template>
