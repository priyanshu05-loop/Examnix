<script setup lang="ts">
import { ref, watch } from "vue"
import { Printer, Wallet } from "lucide-vue-next"
import { instituteApi, rupees } from "./api"
import { printPaySlip, type PaySlipData } from "./printDocs"
import { cachedBrand, loadBrand } from "./profile"
import { PAYMENT_MODE_LABEL, type PaymentMode } from "@/config/money"

// A teacher's own pay: this month's lectures and payments received. Nothing about other teachers.
const props = defineProps<{ instituteId: string }>()

watch(() => props.instituteId, (id) => void loadBrand(id), { immediate: true })

type MyPay = {
  month: string
  profile: { name: string; payType: string | null; payRate: number | null } | null
  thisMonth: { lectures: number; hours: number; amount: number | null; paid: number } | null
  payments: { id: string; month: string; amount: number; mode: string; paidOn: string; slip: PaySlipData }[]
}

const data = ref<MyPay | null>(null)
const blocked = ref(false)
const failed = ref(false)

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
}
function prettyDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })
}

function print(slip: PaySlipData) {
  blocked.value = !printPaySlip({ ...slip, brand: cachedBrand(props.instituteId) })
}

watch(() => props.instituteId, async (id) => {
  data.value = null
  failed.value = false
  if (!id) return
  try {
    data.value = await instituteApi<MyPay>(id, "/teacher-pay/mine")
  } catch {
    failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <section v-if="data?.profile" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="my-pay-heading">
    <div class="flex items-center gap-3">
      <span class="grid h-10 w-10 place-items-center rounded-xl bg-hlgreen/50"><Wallet class="h-5 w-5" aria-hidden="true" /></span>
      <div>
        <h2 id="my-pay-heading" class="font-display text-xl font-bold">My pay</h2>
        <p class="text-xs text-ink/55">{{ monthLabel(data.month) }}</p>
      </div>
    </div>
    <div v-if="data.thisMonth" class="mt-3 grid grid-cols-3 gap-2 text-center">
      <div class="rounded-xl bg-paper p-2.5"><p class="text-[11px] text-ink/50">Lectures</p><b class="font-display text-xl">{{ data.thisMonth.lectures }}</b></div>
      <div class="rounded-xl bg-paper p-2.5"><p class="text-[11px] text-ink/50">Expected</p><b class="font-display text-xl">{{ data.thisMonth.amount !== null ? rupees(data.thisMonth.amount) : "—" }}</b></div>
      <div class="rounded-xl bg-paper p-2.5"><p class="text-[11px] text-ink/50">Received</p><b class="font-display text-xl text-correct">{{ rupees(data.thisMonth.paid) }}</b></div>
    </div>
    <p class="mt-2 text-xs text-ink/45">Lectures are counted from the attendance you take. Expected pay is an estimate; your institute decides the final amount.</p>
    <ul v-if="data.payments.length" class="mt-3 divide-y divide-ink/[0.06]">
      <li v-for="payment in data.payments.slice(0, 6)" :key="payment.id" class="flex items-center gap-2 py-2 text-sm">
        <span class="flex-1"><b>{{ rupees(payment.amount) }}</b> <small class="text-ink/50">· {{ monthLabel(payment.month) }} · {{ PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode }} · {{ prettyDate(payment.paidOn) }}</small></span>
        <button class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Print pay slip of ${prettyDate(payment.paidOn)}`" @click="print(payment.slip)"><Printer class="h-4 w-4" /></button>
      </li>
    </ul>
    <p v-else class="mt-3 text-sm text-ink/50">No payments recorded yet.</p>
    <p v-if="blocked" class="mt-2 text-xs text-redmargin">Allow pop-ups for this site to print the slip.</p>
  </section>
  <p v-else class="rounded-2xl bg-white p-5 text-sm text-ink/65 ring-1 ring-ink/[0.07]">{{ failed ? "Your pay could not be loaded. Please refresh the page." : data ? "Your institute has not set up your pay details yet." : "Loading your pay…" }}</p>
</template>
