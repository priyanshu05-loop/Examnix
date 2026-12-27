<script setup lang="ts">
import { ref, watch } from "vue"
import { Printer, Wallet } from "lucide-vue-next"
import HoursPayCard from "./HoursPayCard.vue"
import { errorText, instituteApi, rupees } from "./api"
import { printPaySlip, type PaySlipData } from "./printDocs"
import { cachedBrand, loadBrand } from "./profile"
import { PAYMENT_MODE_LABEL, type PaymentMode } from "@/config/money"

// A teacher's own hours and pay for a month, and the payments received. Nothing about other teachers.
const props = defineProps<{ instituteId: string }>()

watch(() => props.instituteId, (id) => void loadBrand(id), { immediate: true })

type MyPay = {
  month: string
  profile: { name: string; payType: string | null; payRate: number | null } | null
  summary: { lectures: number; hours: number; amount: number | null; paid: number } | null
  days: { date: string; source: "MANUAL" | "ATTENDANCE"; lectures: number; hours: number; classes: string[] }[]
  payments: { id: string; month: string; amount: number; mode: string; paidOn: string; slip: PaySlipData }[]
}

const data = ref<MyPay | null>(null)
const blocked = ref(false)
const error = ref("")
const loading = ref(false)
const thisMonth = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7)
const month = ref(thisMonth())

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
}
function prettyDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })
}

function weekday(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

function print(slip: PaySlipData) {
  blocked.value = !printPaySlip({ ...slip, brand: cachedBrand(props.instituteId) })
}

async function load() {
  const { instituteId } = props
  const wanted = month.value
  if (!instituteId || !wanted) return
  const stillWanted = () => props.instituteId === instituteId && month.value === wanted
  loading.value = true
  error.value = ""
  try {
    const result = await instituteApi<MyPay>(instituteId, `/teacher-pay/mine?month=${wanted}`)
    if (stillWanted()) data.value = result
  } catch (reason) {
    if (stillWanted()) error.value = errorText(reason)
  } finally {
    if (stillWanted()) loading.value = false
  }
}
watch(() => props.instituteId, () => { data.value = null })
watch([() => props.instituteId, month], () => void load(), { immediate: true })
</script>

<template>
  <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="my-pay-heading">
    <div class="flex flex-wrap items-center gap-3">
      <span class="grid h-10 w-10 place-items-center rounded-xl bg-hlgreen/50"><Wallet class="h-5 w-5" aria-hidden="true" /></span>
      <h2 id="my-pay-heading" class="flex-1 font-display text-xl font-bold">My hours &amp; pay</h2>
      <label><span class="sr-only">Month</span><input v-model="month" type="month" required :max="thisMonth()" class="min-h-[44px] rounded-xl border border-ink/15 bg-white px-3 text-sm font-semibold" /></label>
    </div>

    <p v-if="error" class="mt-3 rounded-xl border border-redmargin/30 p-3 text-sm text-redmargin" role="alert">{{ error }} <button class="ml-1 min-h-[44px] font-bold underline" @click="load">Try again</button></p>
    <div v-else-if="!data" class="mt-3 h-40 animate-pulse rounded-2xl bg-paper" aria-busy="true" aria-label="Loading your hours" />
    <p v-else-if="!data.profile || !data.summary" class="mt-3 text-sm text-ink/65">Your institute has not set up your pay details yet.</p>

    <div v-else class="transition-opacity" :class="loading ? 'opacity-50' : ''" :aria-busy="loading">
      <HoursPayCard class="mt-3" :hours="data.summary.hours" :lectures="data.summary.lectures" :pay-type="data.profile.payType" :pay-rate="data.profile.payRate" :total="data.summary.amount" :paid="data.summary.paid" />
      <p class="mt-2 text-xs text-ink/65">Hours come from the attendance you take, or are typed in by your institute. If something looks wrong, tell your institute; they decide the final amount.</p>

      <h3 class="mt-5 font-display text-lg font-bold">Hours in {{ monthLabel(data.month) }}</h3>
      <ul v-if="data.days.length" class="mt-1 divide-y divide-ink/[0.07]">
        <li v-for="day in data.days" :key="day.date" class="flex items-center gap-3 py-2.5 text-sm">
          <span class="min-w-0 flex-1">
            <b class="block">{{ weekday(day.date) }}</b>
            <small class="block text-ink/65">{{ [`${day.lectures} lecture${day.lectures === 1 ? "" : "s"}`, ...day.classes].join(", ") }}<template v-if="day.source === 'MANUAL'">, typed in by institute</template></small>
          </span>
          <b class="shrink-0 font-display text-base">{{ day.hours }} h</b>
        </li>
      </ul>
      <p v-else class="mt-1 text-sm text-ink/65">No hours in this month.</p>

      <h3 class="mt-5 font-display text-lg font-bold">Payments received</h3>
      <ul v-if="data.payments.length" class="mt-1 divide-y divide-ink/[0.07]">
        <li v-for="payment in data.payments" :key="payment.id" class="flex items-center gap-2 py-2 text-sm">
          <span class="flex-1"><b>{{ rupees(payment.amount) }}</b> <small class="text-ink/65">· {{ monthLabel(payment.month) }} · {{ PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode }} · {{ prettyDate(payment.paidOn) }}</small></span>
          <button class="grid h-11 w-11 place-items-center rounded-full text-ink/65 hover:bg-paper" :aria-label="`Print pay slip of ${prettyDate(payment.paidOn)}`" @click="print(payment.slip)"><Printer class="h-4 w-4" /></button>
        </li>
      </ul>
      <p v-else class="mt-1 text-sm text-ink/65">No payments recorded yet.</p>
      <p v-if="blocked" class="mt-2 text-xs text-redmargin">Allow pop-ups for this site to print the slip.</p>
    </div>
  </section>
</template>
