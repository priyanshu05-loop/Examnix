<script setup lang="ts">
import { computed, ref, watch } from "vue"
import ExcelJS from "exceljs"
import { Check, Download, MessageCircle, Printer } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import HoursPayCard from "./HoursPayCard.vue"
import TeacherWorkLog from "./TeacherWorkLog.vue"
import { errorText, instituteApi, rupees, whatsappLink } from "./api"
import { printPaySlip, type PaySlipData } from "./printDocs"
import { cachedBrand, loadBrand } from "./profile"
import { amountInWords, PAYMENT_MODE_LABEL, PAYMENT_MODES, type PaymentMode } from "@/config/money"

const props = defineProps<{ instituteId: string; instituteName: string; isOwner: boolean }>()

watch(() => props.instituteId, (id) => void loadBrand(id), { immediate: true })

type Payment = {
  id: string; month: string; lectures: number | null; hours: number | null; amount: number; mode: string; reference: string | null
  paidOn: string; note: string | null; recordedByName: string; voidedAt: string | null
}
type Teacher = {
  id: string; name: string; phone: string | null; isActive: boolean; payType: string | null; payRate: number | null
  suggestion: { lectures: number; hours: number; amount: number | null }; manualDays: number; paid: number; status: "PAID" | "PART" | "UNPAID"; payments: Payment[]
}
type MonthData = { month: string; totalPaid: number; totalSuggested: number; teachers: Teacher[] }
type PayResult = { slip: PaySlipData; teacherPhone: string | null; whatsappMessage: string }

const PAY_TYPE: Record<string, string> = { MONTHLY: "per month", PER_LECTURE: "per lecture", PER_HOUR: "per hour" }
const STATUS: Record<Teacher["status"], { label: string; chip: string }> = {
  PAID: { label: "Paid", chip: "bg-hlgreen" },
  PART: { label: "Part paid", chip: "bg-hlyellow" },
  UNPAID: { label: "Unpaid", chip: "bg-ink/10" },
}

const indiaNow = () => new Date(Date.now() + 5.5 * 3600_000).toISOString()
const month = ref(indiaNow().slice(0, 7))
const data = ref<MonthData | null>(null)
const loading = ref(false)
const error = ref("")
const toast = ref("")
let toastTimer: ReturnType<typeof setTimeout> | undefined
function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3500)
}

function monthLabel(value: string): string {
  return new Date(`${value}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
}
function prettyDate(day: string): string {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })
}
function suggestionText(teacher: Teacher): string {
  if (!teacher.payType || !teacher.payRate) return "No pay rate set. Add one in the Teachers tab."
  if (teacher.payType === "MONTHLY") return `${rupees(teacher.payRate)} monthly salary`
  const manual = teacher.manualDays ? ` (${teacher.manualDays} day${teacher.manualDays === 1 ? "" : "s"} entered manually)` : ""
  if (teacher.payType === "PER_LECTURE") return `${teacher.suggestion.lectures} lectures${manual} × ${rupees(teacher.payRate)} = ${rupees(teacher.suggestion.amount || 0)}`
  return `${teacher.suggestion.hours} hours${manual} × ${rupees(teacher.payRate)} = ${rupees(teacher.suggestion.amount || 0)}`
}

async function load() {
  loading.value = true
  error.value = ""
  try {
    data.value = await instituteApi<MonthData>(props.instituteId, `/fees/teacher-pay?month=${month.value}`)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

// ── Pay ──────────────────────────────────────────────────────────────────────
const payOpen = ref(false)
const payTeacher = ref<Teacher | null>(null)
const form = ref({ amount: "", lectures: "", hours: "", mode: "UPI" as PaymentMode, paidOn: "", reference: "", note: "" })
const saving = ref(false)
const payError = ref("")
const result = ref<PayResult | null>(null)

function openPay(teacher: Teacher) {
  payTeacher.value = teacher
  const left = teacher.suggestion.amount !== null ? Math.max(0, teacher.suggestion.amount - teacher.paid) : 0
  form.value = {
    amount: left ? String(left) : "",
    lectures: teacher.payType === "PER_LECTURE" || teacher.payType === "PER_HOUR" ? String(teacher.suggestion.lectures) : "",
    hours: teacher.payType === "PER_HOUR" ? String(teacher.suggestion.hours) : "",
    mode: "UPI", paidOn: indiaNow().slice(0, 10), reference: "", note: "",
  }
  payError.value = ""
  result.value = null
  payOpen.value = true
}

async function savePay() {
  if (!payTeacher.value) return
  saving.value = true
  payError.value = ""
  try {
    result.value = await instituteApi<PayResult>(props.instituteId, "/fees/teacher-pay", {
      method: "POST",
      body: { teacherProfileId: payTeacher.value.id, month: month.value, ...form.value, reference: form.value.mode === "CASH" ? "" : form.value.reference },
    })
    void load()
  } catch (reason) {
    payError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

function slipFor(teacher: Teacher, payment: Payment): PaySlipData {
  return {
    instituteName: props.instituteName, teacherName: teacher.name, email: "", payType: teacher.payType, payRate: teacher.payRate,
    month: payment.month, monthLabel: monthLabel(payment.month), lectures: payment.lectures, hours: payment.hours,
    amount: payment.amount, amountWords: amountInWords(payment.amount), mode: payment.mode, reference: payment.reference,
    paidOn: payment.paidOn, recordedByName: payment.recordedByName, note: payment.note,
  }
}

function tellTeacher() {
  if (result.value?.teacherPhone) window.open(whatsappLink(result.value.teacherPhone, result.value.whatsappMessage), "_blank", "noopener")
}

function print(slip: PaySlipData) {
  if (!printPaySlip({ ...slip, brand: cachedBrand(props.instituteId) })) showToast("Allow pop-ups for this site to print pay slips.")
}

async function cancel(payment: Payment) {
  if (!window.confirm(`Cancel this payment of ${rupees(payment.amount)}?`)) return
  try {
    await instituteApi(props.instituteId, `/fees/teacher-pay/${payment.id}/void`, { method: "POST", body: {} })
    showToast("Payment cancelled")
    await load()
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function downloadExcel() {
  if (!data.value) return
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(`Teacher pay ${data.value.month}`)
  sheet.addRow([`${props.instituteName} · Teacher pay · ${monthLabel(data.value.month)}`]).font = { bold: true, size: 13 }
  sheet.addRow([])
  sheet.addRow(["Teacher", "Pay type", "Rate", "Lectures", "Hours", "Suggested", "Paid", "Status", "Payments"]).font = { bold: true }
  for (const teacher of data.value.teachers) {
    sheet.addRow([
      teacher.name, PAY_TYPE[teacher.payType || ""] || "", teacher.payRate ?? "", teacher.suggestion.lectures, teacher.suggestion.hours,
      teacher.suggestion.amount ?? "", teacher.paid, STATUS[teacher.status].label,
      teacher.payments.filter((payment) => !payment.voidedAt).map((payment) => `${payment.paidOn} ${rupees(payment.amount)} ${PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode}`).join("; "),
    ])
  }
  sheet.columns.forEach((column, index) => { column.width = index === 0 ? 24 : index === 8 ? 40 : 12 })
  const buffer = await workbook.xlsx.writeBuffer()
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  link.download = `examnix-teacher-pay-${data.value.month}.xlsx`
  link.click()
  URL.revokeObjectURL(link.href)
}

const workLog = ref<InstanceType<typeof TeacherWorkLog> | null>(null)

const totalHours = computed(() => Math.round((data.value?.teachers.reduce((sum, teacher) => sum + teacher.suggestion.hours, 0) ?? 0) * 100) / 100)
const unpaidCount = computed(() => data.value?.teachers.filter((teacher) => teacher.status !== "PAID" && teacher.isActive).length ?? 0)

watch([() => props.instituteId, month], () => { void load() }, { immediate: true })
</script>

<template>
  <div class="mt-4">
    <div class="flex flex-wrap items-center gap-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-ink/[0.07]">
      <label class="block"><span class="sr-only">Month</span><input v-model="month" type="month" :max="indiaNow().slice(0, 7)" class="field !min-h-[42px]" /></label>
      <p class="order-last w-full text-sm sm:order-none sm:w-auto sm:flex-1">
        <template v-if="data"><b>{{ totalHours }} h</b> taught · </template><b>{{ data ? rupees(data.totalPaid) : "…" }}</b> paid
        <template v-if="data?.totalSuggested"> of about {{ rupees(data.totalSuggested) }}</template>
        <template v-if="unpaidCount"> · <b class="text-redmargin">{{ unpaidCount }} to pay</b></template>
      </p>
      <button class="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border-2 border-ink/10 px-3 text-sm font-bold" :disabled="!data?.teachers.length" @click="downloadExcel"><Download class="h-4 w-4" aria-hidden="true" />Excel</button>
    </div>

    <TeacherWorkLog ref="workLog" :institute-id="instituteId" :month="month" @changed="load" />

    <p v-if="error" class="mt-3 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
    <div v-else-if="loading && !data" class="mt-3 h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" />
    <p v-else-if="!data?.teachers.length" class="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No teachers yet. Add teachers (with their pay rate) in the Teachers tab.</p>

    <div v-else class="mt-3 grid gap-3 sm:grid-cols-2">
      <article v-for="teacher in data.teachers" :key="teacher.id" class="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="truncate font-display text-lg font-bold">{{ teacher.name }}</h3>
            <p class="text-xs text-ink/65">{{ monthLabel(data.month) }}<template v-if="!teacher.isActive"> · inactive</template></p>
          </div>
          <span class="shrink-0 rounded-md px-2 py-1 text-xs font-bold" :class="STATUS[teacher.status].chip">{{ STATUS[teacher.status].label }}</span>
        </div>
        <HoursPayCard class="mt-3" :hours="teacher.suggestion.hours" :lectures="teacher.suggestion.lectures" :pay-type="teacher.payType" :pay-rate="teacher.payRate" :total="teacher.suggestion.amount" :paid="teacher.paid" :manual-days="teacher.manualDays" />
        <p v-if="!teacher.payRate" class="mt-2 text-sm text-ink/65">Add a pay rate in the Teachers tab.</p>
        <button class="mt-1 min-h-[44px] text-sm font-bold text-pen" @click="workLog?.openDays(teacher.id)">See hours day by day →</button>
        <ul v-if="teacher.payments.length" class="mt-2 divide-y divide-ink/[0.05] text-sm">
          <li v-for="payment in teacher.payments" :key="payment.id" class="flex items-center gap-2 py-1.5" :class="payment.voidedAt ? 'opacity-50' : ''">
            <span class="flex-1" :class="payment.voidedAt ? 'line-through' : ''">{{ rupees(payment.amount) }} <small class="text-ink/50">· {{ PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode }} · {{ prettyDate(payment.paidOn) }}</small></span>
            <button v-if="!payment.voidedAt" class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Print pay slip of ${prettyDate(payment.paidOn)}`" @click="print(slipFor(teacher, payment))"><Printer class="h-4 w-4" /></button>
            <button v-if="isOwner && !payment.voidedAt" class="rounded-lg px-2 py-1 text-xs font-bold text-redmargin hover:bg-redmargin/10" @click="cancel(payment)">Cancel</button>
          </li>
        </ul>
        <button v-if="teacher.isActive || teacher.status !== 'PAID'" class="mt-3 min-h-[46px] w-full rounded-xl text-sm font-bold" :class="teacher.status === 'PAID' ? 'border-2 border-ink/10 bg-white' : 'bg-pen text-white'" @click="openPay(teacher)">{{ teacher.status === "PAID" ? "Pay extra" : "Pay" }}</button>
      </article>
    </div>

    <AppSheet :open="payOpen" :title="result ? 'Payment saved' : `Pay ${payTeacher?.name || ''}`" :subtitle="monthLabel(month)" @close="payOpen = false">
      <div v-if="result" class="space-y-3">
        <div class="rounded-2xl bg-hlgreen/40 p-5 text-center">
          <Check class="mx-auto h-8 w-8 text-correct" aria-hidden="true" />
          <p class="mt-1 font-display text-3xl font-bold">{{ rupees(result.slip.amount) }}</p>
          <p class="text-sm text-ink/65">{{ result.slip.amountWords }}</p>
        </div>
        <button v-if="result.teacherPhone" class="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1FA45C] text-base font-bold text-white" @click="tellTeacher"><MessageCircle class="h-5 w-5" aria-hidden="true" />Tell teacher on WhatsApp</button>
        <button class="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="print(result.slip)"><Printer class="h-4 w-4" aria-hidden="true" />Print pay slip</button>
        <button class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white" @click="payOpen = false">Done</button>
      </div>
      <form v-else class="space-y-4" @submit.prevent="savePay">
        <p v-if="payTeacher" class="rounded-xl bg-white p-3 text-sm ring-1 ring-ink/[0.07]">{{ suggestionText(payTeacher) }}<template v-if="payTeacher.paid"> · already paid {{ rupees(payTeacher.paid) }}</template></p>
        <label class="block"><span class="field-label">Amount (₹)</span><input v-model="form.amount" inputmode="numeric" required class="field !min-h-[56px] !text-2xl !font-bold" placeholder="0" /></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="field-label">Lectures (optional)</span><input v-model="form.lectures" inputmode="numeric" class="field" /></label>
          <label class="block"><span class="field-label">Hours (optional)</span><input v-model="form.hours" inputmode="decimal" class="field" /></label>
        </div>
        <div>
          <span class="field-label">Paid by</span>
          <div class="flex flex-wrap gap-2">
            <button v-for="mode in PAYMENT_MODES" :key="mode" type="button" class="min-h-[44px] rounded-xl border-2 px-4 text-sm font-bold" :class="form.mode === mode ? 'border-pen bg-pen text-white' : 'border-ink/10 bg-white'" :aria-pressed="form.mode === mode" @click="form.mode = mode">{{ PAYMENT_MODE_LABEL[mode] }}</button>
          </div>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block"><span class="field-label">Date</span><input v-model="form.paidOn" type="date" :max="indiaNow().slice(0, 10)" required class="field" /></label>
          <label v-if="form.mode !== 'CASH'" class="block"><span class="field-label">Reference (optional)</span><input v-model="form.reference" maxlength="60" class="field" /></label>
        </div>
        <label class="block"><span class="field-label">Note (optional)</span><input v-model="form.note" maxlength="200" placeholder="e.g. advance" class="field" /></label>
        <p v-if="payError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ payError }}</p>
        <button type="submit" class="min-h-[52px] w-full rounded-xl bg-pen text-base font-bold text-white disabled:opacity-50" :disabled="saving || !form.amount">{{ saving ? "Saving…" : `Save ${form.amount ? rupees(Number(form.amount) || 0) : "payment"}` }}</button>
      </form>
    </AppSheet>

    <Transition name="toast">
      <p v-if="toast" class="fixed inset-x-4 bottom-24 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg sm:bottom-8" role="status">{{ toast }}</p>
    </Transition>
  </div>
</template>

<style scoped src="./form.css"></style>
