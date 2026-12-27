<script setup lang="ts">
import { computed, ref, watch } from "vue"
import ExcelJS from "exceljs"
import { BellRing, Check, Download, IndianRupee, ListChecks, MessageCircle, Plus, Printer, Receipt, RotateCcw, Search, Users, Wallet } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import FeePlansSheet from "./FeePlansSheet.vue"
import TeacherPayPanel from "./TeacherPayPanel.vue"
import { errorText, instituteApi, rupees, whatsappLink } from "./api"
import { printReceipt, type ReceiptData } from "./printDocs"
import { cachedBrand, loadBrand } from "./profile"
import { PAYMENT_MODE_LABEL, PAYMENT_MODES, type PaymentMode } from "@/config/money"

const props = defineProps<{ instituteId: string; instituteName: string; isOwner: boolean; studentId?: string; startPart?: "students" | "teachers" }>()

watch(() => props.instituteId, (id) => void loadBrand(id), { immediate: true })
const emit = defineEmits<{ changed: [] }>()

type FeeState = "PAID" | "DUE" | "OVERDUE" | "UPCOMING"
type NextDue = { dueDate: string; amount: number; label: string } | null
type DueRow = {
  studentId: string; name: string; rollNumber: string | null; standard: string; batch: string | null
  parentName: string | null; parentPhone: string | null; left: boolean; plans: string[]
  total: number; paid: number; balance: number; dueNow: number; overdueSince: string | null; firstUnpaidDue: string | null
  nextDue: NextDue; status: FeeState; lastRemindedAt: string | null; canPush: boolean; reminderMessage: string | null
}
type Summary = { month: string; collected: number; collectedToday: number; payments: number; pending: number; overdueCount: number; dueCount: number; students: number }
type LedgerLine = { label: string; dueDate: string; amount: number; paid: number }
type LedgerFee = {
  id: string; planId: string; planName: string; kind: string; discount: number; startMonth: string | null; endMonth: string | null
  total: number; paid: number; balance: number; dueNow: number; overdueSince: string | null; nextDue: NextDue; status: FeeState; lines: LedgerLine[]
}
type LedgerPayment = {
  id: string; amount: number; mode: string; reference: string | null; receiptNo: number; paidOn: string; planName: string
  recordedByName: string; voidedAt: string | null; voidReason: string | null
}
type Ledger = {
  today: string
  student: { id: string; name: string; rollNumber: string | null; standard: string; batch: string | null; parentName: string | null; parentPhone: string | null; isActive: boolean }
  total: { total: number; paid: number; balance: number; dueNow: number; status: FeeState }
  fees: LedgerFee[]; payments: LedgerPayment[]
}
type PlanOption = { id: string; name: string; kind: string; isActive: boolean }
type Claim = {
  id: string; amount: number; reference: string; createdAt: string; day: string; studentId: string; name: string; standard: string; batch: string | null
  parentPhone: string | null; receiptNo: number | null
}
type SaveResult = { receipt: ReceiptData; parentPhone: string | null; whatsappMessage: string; studentBalance: number }

const STATE_INFO: Record<FeeState, { label: string; chip: string }> = {
  OVERDUE: { label: "Overdue", chip: "bg-redmargin text-white" },
  DUE: { label: "Due", chip: "bg-hlyellow text-ink" },
  UPCOMING: { label: "Upcoming", chip: "bg-hlblue/60 text-ink" },
  PAID: { label: "Paid", chip: "bg-hlgreen text-ink" },
}

const part = ref<"students" | "teachers">(props.startPart || "students")
const toast = ref("")
let toastTimer: ReturnType<typeof setTimeout> | undefined
function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3500)
}

function prettyDate(day: string | null): string {
  if (!day) return "—"
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}
function classLabel(row: { standard: string; batch: string | null }): string {
  return `Class ${row.standard}${row.batch ? ` · ${row.batch}` : ""}`
}
function daysAgo(value: string | null): string {
  if (!value) return ""
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000)
  return days <= 0 ? "reminded today" : `reminded ${days}d ago`
}

// ── Dues list ────────────────────────────────────────────────────────────────
const summary = ref<Summary | null>(null)
const rows = ref<DueRow[]>([])
const loading = ref(false)
const loadError = ref("")
const filter = ref<"due" | "overdue" | "all">("due")
const classFilter = ref("all")
const query = ref("")
const plans = ref<PlanOption[]>([])
const claims = ref<Claim[]>([])

async function loadAll() {
  loading.value = true
  loadError.value = ""
  try {
    const [dues, sum, planList, claimList] = await Promise.all([
      instituteApi<{ students: DueRow[] }>(props.instituteId, "/fees/dues"),
      instituteApi<Summary>(props.instituteId, "/fees/summary"),
      instituteApi<{ plans: PlanOption[] }>(props.instituteId, "/fees/plans"),
      instituteApi<{ claims: Claim[] }>(props.instituteId, "/fees/claims"),
    ])
    rows.value = dues.students
    summary.value = sum
    plans.value = planList.plans
    claims.value = claimList.claims
  } catch (reason) {
    loadError.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

const classes = computed(() => [...new Set(rows.value.map((row) => row.standard))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  return rows.value
    .filter((row) => filter.value === "overdue" ? row.status === "OVERDUE" : filter.value === "due" ? row.dueNow > 0 : true)
    .filter((row) => classFilter.value === "all" || row.standard === classFilter.value)
    .filter((row) => !q || row.name.toLowerCase().includes(q) || (row.rollNumber || "").toLowerCase() === q || (row.parentPhone || "").includes(q))
})

// ── Ledger ───────────────────────────────────────────────────────────────────
const ledger = ref<Ledger | null>(null)
const ledgerOpen = ref(false)
const ledgerError = ref("")
const assignPlanId = ref("")
const discountDraft = ref<Record<string, string>>({})

async function openLedger(studentId: string) {
  ledgerOpen.value = true
  ledgerError.value = ""
  if (ledger.value?.student.id !== studentId) ledger.value = null
  try {
    ledger.value = await instituteApi<Ledger>(props.instituteId, `/fees/students/${studentId}`)
    discountDraft.value = Object.fromEntries(ledger.value.fees.map((fee) => [fee.id, String(fee.discount || "")]))
  } catch (reason) {
    ledgerError.value = errorText(reason)
  }
}

async function assignToStudent() {
  if (!ledger.value || !assignPlanId.value) return
  try {
    const result = await instituteApi<{ assigned: number; skipped: number }>(props.instituteId, "/fees/assign", {
      method: "POST", body: { planId: assignPlanId.value, studentIds: [ledger.value.student.id] },
    })
    showToast(result.assigned ? "Fee plan added" : "This student already has that plan")
    assignPlanId.value = ""
    await Promise.all([openLedger(ledger.value.student.id), loadAll()])
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function saveDiscount(fee: LedgerFee) {
  try {
    await instituteApi(props.instituteId, `/fees/student-fees/${fee.id}`, { method: "PATCH", body: { discount: discountDraft.value[fee.id] || 0 } })
    showToast("Discount saved")
    if (ledger.value) await Promise.all([openLedger(ledger.value.student.id), loadAll()])
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function removeFee(fee: LedgerFee) {
  if (!window.confirm(`Remove "${fee.planName}" from this student? Payments already recorded stay in the history.`)) return
  try {
    await instituteApi(props.instituteId, `/fees/student-fees/${fee.id}`, { method: "DELETE", body: {} })
    showToast("Fee plan removed")
    if (ledger.value) await Promise.all([openLedger(ledger.value.student.id), loadAll()])
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function reprint(payment: LedgerPayment) {
  try {
    const { receipt } = await instituteApi<{ receipt: ReceiptData }>(props.instituteId, `/fees/payments/${payment.id}/receipt`)
    if (!printReceipt({ ...receipt, brand: cachedBrand(props.instituteId) })) showToast("Allow pop-ups for this site to print receipts.")
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function voidPayment(payment: LedgerPayment) {
  const reason = window.prompt(`Cancel receipt #${payment.receiptNo} (${rupees(payment.amount)})? Type the reason:`)
  if (!reason?.trim()) return
  try {
    await instituteApi(props.instituteId, `/fees/payments/${payment.id}/void`, { method: "POST", body: { reason } })
    showToast(`Receipt #${payment.receiptNo} cancelled`)
    if (ledger.value) await Promise.all([openLedger(ledger.value.student.id), loadAll()])
    emit("changed")
  } catch (reason) {
    showToast(errorText(reason))
  }
}

// ── Record payment ───────────────────────────────────────────────────────────
const payOpen = ref(false)
const payQuery = ref("")
const payStudent = ref<Ledger | null>(null)
const payLoading = ref(false)
const payForm = ref({ feeId: "", amount: "", mode: "CASH" as PaymentMode, paidOn: "", reference: "", allowAdvance: false })
const paySaving = ref(false)
const payError = ref("")
const saved = ref<SaveResult | null>(null)

// "I have paid" from a parent: check the bank app, then save it as a payment. Nothing is counted before that.
const payClaim = ref<Claim | null>(null)
async function checkClaim(claim: Claim) {
  openPay()
  payClaim.value = claim
  await pickPayStudent(claim.studentId)
  // Closed, or another one opened, while this student was loading.
  if (payClaim.value?.id !== claim.id) return
  Object.assign(payForm.value, { amount: String(claim.amount), mode: "UPI", reference: claim.reference, paidOn: claim.day })
}
async function rejectClaim(claim: Claim) {
  if (!window.confirm(`Mark ${rupees(claim.amount)} from ${claim.name}'s parent as not received? The parent will see this on their page.`)) return
  try {
    await instituteApi(props.instituteId, `/fees/claims/${claim.id}/reject`, { method: "POST", body: {} })
    showToast("Marked as not received")
  } catch (reason) {
    showToast(errorText(reason))
  }
  await loadAll()
}

const payMatches = computed(() => {
  const q = payQuery.value.trim().toLowerCase()
  const list = q
    ? rows.value.filter((row) => row.name.toLowerCase().includes(q) || (row.rollNumber || "").toLowerCase() === q || (row.parentPhone || "").includes(q))
    : rows.value.filter((row) => row.dueNow > 0)
  return list.slice(0, 30)
})
const payFee = computed(() => payStudent.value?.fees.find((fee) => fee.id === payForm.value.feeId) ?? null)
const overBalance = computed(() => {
  const amount = Number(payForm.value.amount)
  return payFee.value && amount > payFee.value.balance ? amount - payFee.value.balance : 0
})

function suggestedAmount(fee: LedgerFee): number {
  if (fee.dueNow > 0) return fee.dueNow
  return fee.nextDue?.amount ?? Math.max(0, fee.balance)
}

function chooseFee(fee: LedgerFee) {
  payForm.value.feeId = fee.id
  payForm.value.amount = String(suggestedAmount(fee) || "")
  payForm.value.allowAdvance = false
}

// Opened from a student's page: show that student's fees straight away.
watch(() => props.studentId, (id) => { if (id) void openLedger(id) }, { immediate: true })

function openPay(studentId?: string) {
  payClaim.value = null
  saved.value = null
  payError.value = ""
  payQuery.value = ""
  payStudent.value = null
  payForm.value = { feeId: "", amount: "", mode: "CASH", paidOn: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10), reference: "", allowAdvance: false }
  payOpen.value = true
  if (studentId) void pickPayStudent(studentId)
}

async function pickPayStudent(studentId: string) {
  payLoading.value = true
  payError.value = ""
  try {
    const loaded = ledger.value?.student.id === studentId ? ledger.value : await instituteApi<Ledger>(props.instituteId, `/fees/students/${studentId}`)
    payStudent.value = loaded
    payForm.value.paidOn = loaded.today
    const first = loaded.fees.find((fee) => fee.dueNow > 0) ?? loaded.fees.find((fee) => fee.balance > 0) ?? loaded.fees[0]
    if (first) chooseFee(first)
  } catch (reason) {
    payError.value = errorText(reason)
  } finally {
    payLoading.value = false
  }
}

async function savePayment() {
  if (!payFee.value) return
  paySaving.value = true
  payError.value = ""
  try {
    saved.value = await instituteApi<SaveResult>(props.instituteId, "/fees/payments", {
      method: "POST",
      body: {
        studentFeeId: payFee.value.id, amount: payForm.value.amount, mode: payForm.value.mode, paidOn: payForm.value.paidOn,
        reference: payForm.value.mode === "CASH" ? "" : payForm.value.reference, allowAdvance: payForm.value.allowAdvance,
        ...(payClaim.value ? { claimId: payClaim.value.id } : {}),
      },
    })
    void loadAll()
    if (ledgerOpen.value && ledger.value) void openLedger(ledger.value.student.id)
    emit("changed")
  } catch (reason) {
    payError.value = errorText(reason)
  } finally {
    paySaving.value = false
  }
}

function printSaved() {
  if (saved.value && !printReceipt({ ...saved.value.receipt, brand: cachedBrand(props.instituteId) })) showToast("Allow pop-ups for this site to print receipts.")
}

function sendReceipt() {
  if (!saved.value?.parentPhone) return
  window.open(whatsappLink(saved.value.parentPhone, saved.value.whatsappMessage), "_blank", "noopener")
}

// ── Reminder queue ───────────────────────────────────────────────────────────
const remindOpen = ref(false)
const remindList = ref<DueRow[]>([])
const remindSent = ref<Set<string>>(new Set())
const remindSkipped = ref<Set<string>>(new Set())
const overdueWithPhone = computed(() => rows.value.filter((row) => row.status === "OVERDUE" && row.parentPhone && row.reminderMessage))
const nextReminder = computed(() => remindList.value.find((row) => !remindSent.value.has(row.studentId) && !remindSkipped.value.has(row.studentId)) ?? null)

function openReminders() {
  remindList.value = [...overdueWithPhone.value]
  remindSent.value = new Set()
  remindSkipped.value = new Set()
  remindOpen.value = true
}

function sendReminder(row: DueRow) {
  if (!row.parentPhone || !row.reminderMessage) return
  window.open(whatsappLink(row.parentPhone, row.reminderMessage), "_blank", "noopener")
  const first = !remindSent.value.has(row.studentId)
  remindSent.value = new Set([...remindSent.value, row.studentId])
  if (first) {
    row.lastRemindedAt = new Date().toISOString()
    instituteApi(props.instituteId, "/fees/reminded", { method: "POST", body: { studentIds: [row.studentId] } })
      .catch(() => showToast("Sent, but couldn't save the ✓."))
  }
}

// ── Phone notifications (free, all parents at once) ──────────────────────────
const canNotify = computed(() => rows.value.filter((row) => row.status === "OVERDUE" && row.canPush))
const notifying = ref(false)
async function notifyAll() {
  const count = canNotify.value.length
  if (!window.confirm(`Send a fee reminder to the phones of ${count} parent${count === 1 ? "" : "s"} now?`)) return
  notifying.value = true
  try {
    const { studentIds } = await instituteApi<{ studentIds: string[] }>(props.instituteId, "/fees/notify", { method: "POST", body: {} })
    const done = new Set(studentIds)
    for (const row of rows.value) if (done.has(row.studentId)) Object.assign(row, { canPush: false, lastRemindedAt: new Date().toISOString() })
    for (const row of remindList.value) if (done.has(row.studentId)) row.lastRemindedAt = new Date().toISOString()
    remindSent.value = new Set([...remindSent.value, ...remindList.value.filter((row) => done.has(row.studentId)).map((row) => row.studentId)])
    showToast(done.size ? `Reminder sent to ${done.size} parent${done.size === 1 ? "" : "s"}.` : "No phone could be reached. Please use WhatsApp.")
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    notifying.value = false
  }
}

// ── Excel ────────────────────────────────────────────────────────────────────
const downloading = ref(false)
async function downloadExcel() {
  downloading.value = true
  try {
    const month = summary.value?.month || new Date().toISOString().slice(0, 7)
    const { payments } = await instituteApi<{ payments: (LedgerPayment & { studentName: string; rollNumber: string | null; standard: string; batch: string | null })[] }>(props.instituteId, `/fees/payments?month=${month}`)
    const workbook = new ExcelJS.Workbook()
    const duesSheet = workbook.addWorksheet("Dues")
    duesSheet.addRow([`${props.instituteName} · Fee dues`]).font = { bold: true, size: 13 }
    duesSheet.addRow([])
    duesSheet.addRow(["Name", "Roll no.", "Class", "Batch", "Parent", "Parent phone", "Plans", "Total", "Paid", "Balance", "Due now", "Status", "Overdue since"]).font = { bold: true }
    for (const row of rows.value) {
      duesSheet.addRow([row.name, row.rollNumber || "", row.standard, row.batch || "", row.parentName || "", row.parentPhone || "", row.plans.join(", "),
        row.total, row.paid, row.balance, row.dueNow, STATE_INFO[row.status].label, row.overdueSince || ""])
    }
    duesSheet.columns.forEach((column, index) => { column.width = index === 0 ? 26 : index === 6 ? 28 : 13 })
    const paySheet = workbook.addWorksheet(`Collections ${month}`)
    paySheet.addRow(["Receipt no.", "Date", "Name", "Roll no.", "Class", "Plan", "Amount", "Mode", "Reference", "Recorded by", "Cancelled"]).font = { bold: true }
    for (const payment of payments) {
      paySheet.addRow([payment.receiptNo, payment.paidOn, payment.studentName, payment.rollNumber || "", `${payment.standard}${payment.batch ? ` ${payment.batch}` : ""}`,
        payment.planName, payment.amount, PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode, payment.reference || "", payment.recordedByName,
        payment.voidedAt ? `Yes: ${payment.voidReason || ""}` : ""])
    }
    paySheet.columns.forEach((column) => { column.width = 15 })
    const buffer = await workbook.xlsx.writeBuffer()
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
    link.download = `examnix-fees-${month}.xlsx`
    link.click()
    URL.revokeObjectURL(link.href)
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    downloading.value = false
  }
}

const plansOpen = ref(false)
function plansChanged() {
  void loadAll()
}

watch(() => props.instituteId, () => {
  rows.value = []
  summary.value = null
  ledger.value = null
  claims.value = []
  void loadAll()
}, { immediate: true })
</script>

<template>
  <section class="mt-6" aria-labelledby="fees-heading">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="fees-heading" class="font-display text-2xl font-bold">Fees</h2>
      </div>
      <div class="inline-flex rounded-xl bg-white p-1 shadow-sm ring-1 ring-ink/[0.07]" role="tablist" aria-label="Fees sections">
        <button role="tab" :aria-selected="part === 'students'" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-bold" :class="part === 'students' ? 'bg-pen text-white' : 'text-ink/60 hover:bg-paper'" @click="part = 'students'"><Users class="h-4 w-4" aria-hidden="true" />Student fees</button>
        <button role="tab" :aria-selected="part === 'teachers'" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-bold" :class="part === 'teachers' ? 'bg-pen text-white' : 'text-ink/60 hover:bg-paper'" @click="part = 'teachers'"><Wallet class="h-4 w-4" aria-hidden="true" />Teacher pay</button>
      </div>
    </div>

    <TeacherPayPanel v-if="part === 'teachers'" :institute-id="instituteId" :institute-name="instituteName" :is-owner="isOwner" />

    <template v-else>
      <!-- Stats -->
      <div class="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
        <div class="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-ink/[0.07] sm:p-4">
          <p class="text-[11px] font-bold uppercase tracking-wide text-ink/50">Collected</p>
          <p class="mt-1 font-display text-lg font-bold sm:text-2xl">{{ summary ? rupees(summary.collected) : "…" }}</p>
          <p class="text-[11px] text-ink/45">this month<template v-if="summary?.collectedToday"> · {{ rupees(summary.collectedToday) }} today</template></p>
        </div>
        <button class="rounded-2xl bg-white p-3 text-left shadow-sm ring-1 ring-ink/[0.07] sm:p-4" @click="filter = 'due'">
          <p class="text-[11px] font-bold uppercase tracking-wide text-ink/50">Pending</p>
          <p class="mt-1 font-display text-lg font-bold sm:text-2xl">{{ summary ? rupees(summary.pending) : "…" }}</p>
          <p class="text-[11px] text-ink/45">{{ summary?.dueCount ?? 0 }} students</p>
        </button>
        <button class="rounded-2xl p-3 text-left shadow-sm ring-1 sm:p-4" :class="summary?.overdueCount ? 'bg-redmargin/[0.07] ring-redmargin/20' : 'bg-white ring-ink/[0.07]'" @click="filter = 'overdue'">
          <p class="text-[11px] font-bold uppercase tracking-wide text-ink/50">Overdue</p>
          <p class="mt-1 font-display text-lg font-bold sm:text-2xl" :class="summary?.overdueCount ? 'text-redmargin' : ''">{{ summary?.overdueCount ?? "…" }}</p>
          <p class="text-[11px] text-ink/45">students</p>
        </button>
      </div>

      <!-- Actions -->
      <div class="mt-3 flex flex-wrap gap-2">
        <button class="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white sm:flex-none" @click="openPay()"><IndianRupee class="h-4 w-4" aria-hidden="true" />Record payment</button>
        <button v-if="overdueWithPhone.length || canNotify.length" class="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#1FA45C] px-4 text-sm font-bold text-white" @click="openReminders"><MessageCircle class="h-4 w-4" aria-hidden="true" />Remind overdue ({{ overdueWithPhone.length || canNotify.length }})</button>
        <button class="inline-flex min-h-[48px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold" @click="plansOpen = true"><ListChecks class="h-4 w-4" aria-hidden="true" />Fee plans</button>
        <button class="inline-flex min-h-[48px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold" :disabled="downloading || !rows.length" @click="downloadExcel"><Download class="h-4 w-4" aria-hidden="true" />{{ downloading ? "Preparing…" : "Excel" }}</button>
      </div>

      <section v-if="claims.length" class="mt-4 rounded-2xl bg-hlyellow/40 p-4" aria-labelledby="claims-heading">
        <h3 id="claims-heading" class="font-display text-lg font-bold">Check these payments ({{ claims.length }})</h3>
        <p class="text-sm text-ink/75">Parents say they have paid by UPI. Find the reference number in your bank or UPI app, then confirm.</p>
        <ul class="mt-3 space-y-2">
          <li v-for="claim in claims" :key="claim.id" class="rounded-xl bg-white p-3">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0"><b class="block break-words">{{ claim.name }}</b><small class="text-ink/65">{{ classLabel(claim) }} · {{ prettyDate(claim.day) }}</small></div>
              <b class="shrink-0 tabular-nums">{{ rupees(claim.amount) }}</b>
            </div>
            <p class="mt-1 text-sm">UPI ref. <span class="select-all font-mono font-bold">{{ claim.reference }}</span></p>
            <p v-if="claim.receiptNo" class="mt-1 text-sm font-bold text-redmargin">Receipt #{{ claim.receiptNo }} already has this number. Don't save it twice.</p>
            <div class="mt-2 flex gap-2">
              <button class="min-h-[44px] flex-1 rounded-xl bg-pen px-4 text-sm font-bold text-white" @click="checkClaim(claim)">Money received</button>
              <button class="min-h-[44px] flex-1 rounded-xl border-2 border-ink/10 px-4 text-sm font-bold" @click="rejectClaim(claim)">Not received</button>
            </div>
          </li>
        </ul>
      </section>

      <p v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }} <button class="font-bold underline" @click="loadAll">Try again</button></p>

      <!-- Empty: no plans yet -->
      <div v-else-if="!loading && !plans.length" class="mt-4 rounded-2xl border-2 border-dashed border-ink/15 bg-white/70 p-8 text-center">
        <p class="font-display text-xl font-bold">Set up your first fee plan</p>
        <p class="mx-auto mt-1 max-w-md text-sm text-ink/55">Make a plan like "12th Science 2026-27" (₹30,000 in 3 installments) or "10th Monthly" (₹2,500 every month), then give it to a class.</p>
        <button class="mt-4 inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="plansOpen = true"><Plus class="h-4 w-4" aria-hidden="true" />Create fee plan</button>
      </div>

      <template v-else>
        <!-- Filters -->
        <div class="mt-4 flex flex-wrap items-center gap-2 rounded-2xl bg-white p-2 shadow-sm ring-1 ring-ink/[0.07]">
          <div class="inline-flex rounded-lg bg-paper p-0.5">
            <button v-for="item in ([['due', 'Due'], ['overdue', 'Overdue'], ['all', 'All']] as const)" :key="item[0]" class="min-h-[38px] rounded-md px-3 text-sm font-bold" :class="filter === item[0] ? 'bg-white text-ink shadow-sm' : 'text-ink/55'" :aria-pressed="filter === item[0]" @click="filter = item[0]">{{ item[1] }}</button>
          </div>
          <select v-model="classFilter" aria-label="Class" class="field !min-h-[40px] !w-auto"><option value="all">All classes</option><option v-for="item in classes" :key="item" :value="item">Class {{ item }}</option></select>
          <label class="relative min-w-[160px] flex-1">
            <span class="sr-only">Search students</span>
            <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
            <input v-model="query" type="search" placeholder="Name, roll no. or phone" class="field !min-h-[40px] !pl-9" />
          </label>
        </div>

        <div v-if="loading && !rows.length" class="mt-3 h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" />
        <p v-else-if="!rows.length" class="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No student has a fee plan yet. Open <button class="font-bold text-pen underline" @click="plansOpen = true">Fee plans</button> and give a plan to a class.</p>
        <p v-else-if="!visible.length" class="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">{{ filter === "all" ? "No students match." : filter === "overdue" ? "Nobody is overdue. 🎉" : "Nothing due right now. 🎉" }}</p>
        <ul v-else class="mt-3 divide-y divide-ink/[0.06] overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-ink/[0.07]">
          <li v-for="row in visible" :key="row.studentId">
            <button class="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-paper/60" @click="openLedger(row.studentId)">
              <span class="min-w-0 flex-1">
                <b class="block truncate">{{ row.name }}<span v-if="row.left" class="ml-1.5 rounded bg-ink/10 px-1.5 py-0.5 text-[10px] font-bold uppercase">Left</span></b>
                <small class="block truncate text-ink/50">{{ classLabel(row) }} · Roll {{ row.rollNumber || "—" }}<template v-if="row.lastRemindedAt"> · {{ daysAgo(row.lastRemindedAt) }}</template></small>
                <small v-if="row.status === 'OVERDUE'" class="font-bold text-redmargin">Overdue since {{ prettyDate(row.overdueSince) }}</small>
                <small v-else-if="row.nextDue && row.status !== 'PAID'" class="text-ink/55">Next: {{ rupees(row.nextDue.amount) }} on {{ prettyDate(row.nextDue.dueDate) }}</small>
              </span>
              <span class="shrink-0 text-right">
                <b class="block" :class="row.status === 'OVERDUE' ? 'text-redmargin' : ''">{{ rupees(row.dueNow > 0 ? row.dueNow : Math.max(0, row.balance)) }}</b>
                <span class="inline-block rounded-md px-1.5 py-0.5 text-[10px] font-bold" :class="STATE_INFO[row.status].chip">{{ STATE_INFO[row.status].label }}</span>
              </span>
            </button>
          </li>
        </ul>
      </template>
    </template>

    <!-- Student ledger -->
    <AppSheet :open="ledgerOpen" :title="ledger?.student.name || 'Fees'" :subtitle="ledger ? `${classLabel(ledger.student)} · Roll ${ledger.student.rollNumber || '—'}` : undefined" wide @close="ledgerOpen = false">
      <p v-if="ledgerError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ ledgerError }}</p>
      <div v-else-if="!ledger" class="h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" />
      <div v-else class="space-y-4">
        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="rounded-xl bg-white p-3 ring-1 ring-ink/[0.07]"><p class="text-[11px] font-bold uppercase text-ink/50">Total</p><b>{{ rupees(ledger.total.total) }}</b></div>
          <div class="rounded-xl bg-white p-3 ring-1 ring-ink/[0.07]"><p class="text-[11px] font-bold uppercase text-ink/50">Paid</p><b class="text-correct">{{ rupees(ledger.total.paid) }}</b></div>
          <div class="rounded-xl bg-white p-3 ring-1 ring-ink/[0.07]"><p class="text-[11px] font-bold uppercase text-ink/50">Balance</p><b :class="ledger.total.status === 'OVERDUE' ? 'text-redmargin' : ''">{{ rupees(Math.max(0, ledger.total.balance)) }}</b></div>
        </div>

        <article v-for="fee in ledger.fees" :key="fee.id" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h3 class="truncate font-display text-lg font-bold">{{ fee.planName }}</h3>
              <p class="text-xs text-ink/55">{{ fee.kind === "MONTHLY" ? `Monthly from ${fee.startMonth}${fee.endMonth ? ` to ${fee.endMonth}` : ""}` : "Installments" }} · paid {{ rupees(fee.paid) }} of {{ rupees(fee.total) }}</p>
            </div>
            <span class="shrink-0 rounded-md px-2 py-1 text-xs font-bold" :class="STATE_INFO[fee.status].chip">{{ STATE_INFO[fee.status].label }}</span>
          </div>
          <ul class="mt-3 divide-y divide-ink/[0.05] text-sm">
            <li v-for="line in fee.lines" :key="line.dueDate + line.label" class="flex items-center justify-between gap-2 py-1.5">
              <span><b>{{ line.label }}</b> <small class="text-ink/50">due {{ prettyDate(line.dueDate) }}</small></span>
              <span class="text-right">
                {{ rupees(line.amount) }}
                <small v-if="line.paid >= line.amount" class="ml-1 font-bold text-correct">✓ paid</small>
                <small v-else-if="line.paid > 0" class="ml-1 font-bold text-ink/60">{{ rupees(line.paid) }} paid</small>
                <small v-else-if="line.dueDate <= ledger.today" class="ml-1 font-bold text-redmargin">unpaid</small>
              </span>
            </li>
            <li v-if="!fee.lines.length" class="py-1.5 text-ink/50">Nothing billed yet.</li>
          </ul>
          <div class="mt-3 flex flex-wrap items-end gap-2">
            <label class="block w-36"><span class="field-label">Discount {{ fee.kind === "MONTHLY" ? "(₹ per month)" : "(₹ total)" }}</span><input v-model="discountDraft[fee.id]" inputmode="numeric" class="field !min-h-[40px]" placeholder="0" /></label>
            <button class="min-h-[40px] rounded-lg border-2 border-ink/10 px-3 text-sm font-bold" @click="saveDiscount(fee)">Save</button>
            <button class="min-h-[40px] rounded-lg px-3 text-sm font-bold text-redmargin hover:bg-redmargin/10" @click="removeFee(fee)">Remove plan</button>
            <button v-if="fee.balance > 0" class="ml-auto min-h-[40px] rounded-lg bg-pen px-4 text-sm font-bold text-white" @click="openPay(ledger.student.id)">Record payment</button>
          </div>
        </article>

        <div class="flex flex-wrap items-end gap-2 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]">
          <label class="block min-w-[200px] flex-1"><span class="field-label">Add a fee plan</span>
            <select v-model="assignPlanId" class="field"><option value="">Choose a plan…</option><option v-for="plan in plans.filter((item) => item.isActive)" :key="plan.id" :value="plan.id">{{ plan.name }}</option></select>
          </label>
          <button class="min-h-[46px] rounded-xl bg-ink px-4 text-sm font-bold text-white disabled:opacity-40" :disabled="!assignPlanId" @click="assignToStudent">Add</button>
        </div>

        <div>
          <h3 class="font-display text-lg font-bold">Payments</h3>
          <p v-if="!ledger.payments.length" class="mt-1 text-sm text-ink/50">No payments yet.</p>
          <ul v-else class="mt-2 divide-y divide-ink/[0.06] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
            <li v-for="payment in ledger.payments" :key="payment.id" class="flex items-center gap-3 px-4 py-2.5" :class="payment.voidedAt ? 'opacity-50' : ''">
              <span class="min-w-0 flex-1">
                <b :class="payment.voidedAt ? 'line-through' : ''">{{ rupees(payment.amount) }}</b> <small class="text-ink/55">· {{ PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode }} · {{ prettyDate(payment.paidOn) }}</small>
                <small class="block truncate text-ink/45">#{{ payment.receiptNo }} · {{ payment.planName }} · by {{ payment.recordedByName }}<template v-if="payment.voidedAt"> · cancelled: {{ payment.voidReason }}</template></small>
              </span>
              <button class="grid h-10 w-10 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Print receipt ${payment.receiptNo}`" @click="reprint(payment)"><Printer class="h-4 w-4" /></button>
              <button v-if="isOwner && !payment.voidedAt" class="rounded-lg px-2 py-1 text-xs font-bold text-redmargin hover:bg-redmargin/10" @click="voidPayment(payment)">Cancel</button>
            </li>
          </ul>
        </div>
      </div>
    </AppSheet>

    <!-- Record payment -->
    <AppSheet :open="payOpen" :title="saved ? 'Payment saved' : 'Record payment'" :subtitle="saved ? `Receipt #${saved.receipt.receiptNo}` : payStudent?.student.name" @close="payOpen = false">
      <!-- Receipt -->
      <div v-if="saved" class="space-y-3">
        <div class="rounded-2xl bg-hlgreen/40 p-5 text-center">
          <Check class="mx-auto h-8 w-8 text-correct" aria-hidden="true" />
          <p class="mt-1 font-display text-3xl font-bold">{{ rupees(saved.receipt.amount) }}</p>
          <p class="text-sm text-ink/65">{{ saved.receipt.amountWords }}</p>
          <p class="mt-2 text-sm"><b>{{ saved.receipt.studentName }}</b> · {{ saved.receipt.planName }} · {{ PAYMENT_MODE_LABEL[saved.receipt.mode as PaymentMode] }}</p>
          <p class="mt-1 text-sm font-bold">{{ saved.receipt.balanceAfter && saved.receipt.balanceAfter > 0 ? `Balance due: ${rupees(saved.receipt.balanceAfter)}` : "All fees on this plan are paid 🎉" }}</p>
        </div>
        <button v-if="saved.parentPhone" class="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1FA45C] text-base font-bold text-white" @click="sendReceipt"><MessageCircle class="h-5 w-5" aria-hidden="true" />Send receipt on WhatsApp</button>
        <p v-else class="rounded-xl bg-hlyellow/40 p-3 text-center text-sm">No parent phone saved, so WhatsApp isn't available. Add it in the Students tab.</p>
        <button class="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="printSaved"><Printer class="h-4 w-4" aria-hidden="true" />Print / Save PDF</button>
        <div class="grid grid-cols-2 gap-2">
          <button class="min-h-[48px] rounded-xl bg-pen text-sm font-bold text-white" @click="openPay()"><Receipt class="mr-1 inline h-4 w-4" aria-hidden="true" />Record another</button>
          <button class="min-h-[48px] rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="payOpen = false">Done</button>
        </div>
      </div>

      <!-- Step 1: student -->
      <div v-else-if="!payStudent" class="space-y-3">
        <label class="relative block">
          <span class="sr-only">Find student</span>
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
          <input v-model="payQuery" type="search" placeholder="Search name, roll no. or parent phone" class="field !pl-9" />
        </label>
        <p v-if="payError" class="text-sm text-redmargin" role="alert">{{ payError }}</p>
        <p class="text-xs text-ink/50">{{ payQuery ? "Matching students" : "Students with fees due now" }} · only students with a fee plan appear here.</p>
        <div v-if="payLoading" class="h-24 animate-pulse rounded-xl bg-white" aria-busy="true" />
        <ul v-else class="divide-y divide-ink/[0.06] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
          <li v-for="row in payMatches" :key="row.studentId">
            <button class="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-paper/60" @click="pickPayStudent(row.studentId)">
              <span class="min-w-0"><b class="block truncate">{{ row.name }}</b><small class="text-ink/50">{{ classLabel(row) }} · Roll {{ row.rollNumber || "—" }}</small></span>
              <b class="shrink-0" :class="row.status === 'OVERDUE' ? 'text-redmargin' : ''">{{ rupees(Math.max(0, row.dueNow > 0 ? row.dueNow : row.balance)) }}</b>
            </button>
          </li>
          <li v-if="!payMatches.length" class="px-4 py-6 text-center text-sm text-ink/50">{{ payQuery ? "No student found with a fee plan." : "Nobody has fees due now. Search to take an advance." }}</li>
        </ul>
      </div>

      <!-- Step 2: amount + mode -->
      <form v-else class="space-y-4" @submit.prevent="savePayment">
        <button v-if="!payClaim" type="button" class="text-sm font-bold text-pen" @click="payStudent = null">← Change student</button>
        <p v-if="!payStudent.fees.length" class="rounded-xl bg-hlyellow/40 p-3 text-sm">This student has no fee plan. Add one from their fee page first.</p>
        <div v-if="payStudent.fees.length > 1">
          <span class="field-label">Fee plan</span>
          <div class="flex flex-wrap gap-2">
            <button v-for="fee in payStudent.fees" :key="fee.id" type="button" class="min-h-[44px] rounded-xl border-2 px-3 text-left text-sm font-bold" :class="payForm.feeId === fee.id ? 'border-pen bg-pen/[0.06]' : 'border-ink/10 bg-white'" @click="chooseFee(fee)">
              {{ fee.planName }} <small class="block font-normal text-ink/55">balance {{ rupees(Math.max(0, fee.balance)) }}</small>
            </button>
          </div>
        </div>
        <template v-if="payFee">
          <p class="rounded-xl bg-white p-3 text-sm ring-1 ring-ink/[0.07]">
            <b>{{ payFee.planName }}</b> · balance {{ rupees(Math.max(0, payFee.balance)) }}
            <template v-if="payFee.dueNow > 0"> · <b class="text-redmargin">{{ rupees(payFee.dueNow) }} due now</b></template>
            <template v-else-if="payFee.nextDue"> · next {{ rupees(payFee.nextDue.amount) }} on {{ prettyDate(payFee.nextDue.dueDate) }}</template>
          </p>
          <label class="block"><span class="field-label">Amount (₹)</span>
            <input v-model="payForm.amount" inputmode="numeric" required class="field !min-h-[56px] !text-2xl !font-bold" placeholder="0" />
          </label>
          <label v-if="overBalance" class="flex items-start gap-2 rounded-xl bg-hlyellow/40 p-3 text-sm">
            <input v-model="payForm.allowAdvance" type="checkbox" class="mt-1 h-4 w-4" />
            <span>That's {{ rupees(overBalance) }} more than the balance. Tick to keep it as an advance.</span>
          </label>
          <div>
            <span class="field-label">Paid by</span>
            <div class="flex flex-wrap gap-2">
              <button v-for="mode in PAYMENT_MODES" :key="mode" type="button" class="min-h-[44px] rounded-xl border-2 px-4 text-sm font-bold" :class="payForm.mode === mode ? 'border-pen bg-pen text-white' : 'border-ink/10 bg-white'" :aria-pressed="payForm.mode === mode" @click="payForm.mode = mode">{{ PAYMENT_MODE_LABEL[mode] }}</button>
            </div>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="block"><span class="field-label">Date</span><input v-model="payForm.paidOn" type="date" :max="payStudent.today" required class="field" /></label>
            <label v-if="payForm.mode !== 'CASH'" class="block"><span class="field-label">{{ payForm.mode === "CHEQUE" ? "Cheque no." : "UPI / transaction ref." }} (optional)</span><input v-model="payForm.reference" maxlength="60" class="field" /></label>
          </div>
        </template>
        <p v-if="payError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ payError }}</p>
      </form>
      <template v-if="payStudent && !saved && payFee" #footer>
        <button class="min-h-[52px] w-full rounded-xl bg-pen text-base font-bold text-white disabled:opacity-50" :disabled="paySaving || !payForm.amount || (overBalance > 0 && !payForm.allowAdvance)" @click="savePayment">
          {{ paySaving ? "Saving…" : `Save ${payForm.amount ? rupees(Number(payForm.amount) || 0) : "payment"}` }}
        </button>
      </template>
    </AppSheet>

    <!-- Reminder queue -->
    <AppSheet :open="remindOpen" title="Remind parents" :subtitle="`${remindSent.size} of ${remindList.length} sent`" @close="remindOpen = false">
      <div v-if="canNotify.length" class="mb-4 rounded-2xl bg-hlblue p-4">
        <p class="text-sm text-ink/80">{{ canNotify.length }} parent{{ canNotify.length === 1 ? " has" : "s have" }} notifications on. Remind them all at once; the amount is not shown on the locked phone.</p>
        <button class="mt-3 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-60" :disabled="notifying" @click="notifyAll"><BellRing class="h-4 w-4" aria-hidden="true" />{{ notifying ? "Sending…" : `Notify all (${canNotify.length})` }}</button>
      </div>
      <div class="h-2 overflow-hidden rounded-full bg-ink/[0.07]" role="progressbar" :aria-valuenow="remindSent.size" :aria-valuemax="remindList.length" aria-label="Reminders sent">
        <div class="h-full rounded-full bg-[#1FA45C] transition-all" :style="{ width: `${remindList.length ? (remindSent.size / remindList.length) * 100 : 0}%` }" />
      </div>
      <div v-if="nextReminder" class="mt-4 rounded-2xl border-2 border-[#1FA45C]/30 bg-[#1FA45C]/[0.05] p-4">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="truncate font-display text-xl font-bold">{{ nextReminder.name }}</p>
            <p class="text-sm text-ink/60">{{ classLabel(nextReminder) }} · to {{ nextReminder.parentName || "Parent" }} · {{ nextReminder.parentPhone }}</p>
          </div>
          <b class="shrink-0 text-redmargin">{{ rupees(nextReminder.dueNow) }}</b>
        </div>
        <p v-if="nextReminder.lastRemindedAt" class="mt-1 text-xs font-bold text-ink/50">Last {{ daysAgo(nextReminder.lastRemindedAt) }}</p>
        <p class="mt-3 rounded-xl bg-white p-3 text-sm text-ink/75 ring-1 ring-ink/[0.06]">{{ nextReminder.reminderMessage }}</p>
        <button class="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1FA45C] text-base font-bold text-white" @click="sendReminder(nextReminder)"><MessageCircle class="h-5 w-5" aria-hidden="true" />Send on WhatsApp</button>
        <button class="mt-2 w-full py-1 text-center text-sm font-bold text-ink/45 hover:underline" @click="remindSkipped = new Set([...remindSkipped, nextReminder.studentId])">Skip for now</button>
      </div>
      <p v-else-if="remindList.length && remindSent.size === remindList.length" class="mt-4 rounded-xl bg-hlgreen/40 p-4 text-center font-display text-lg font-bold">All reminders sent 🎉</p>
      <p v-else-if="remindList.length" class="mt-4 rounded-xl bg-hlyellow/50 p-3 text-center text-sm font-bold">{{ remindList.length - remindSent.size }} skipped. Tap the icon in the list below to send them.</p>
      <ul class="mt-4 divide-y divide-ink/[0.06]">
        <li v-for="row in remindList" :key="row.studentId" class="flex items-center gap-3 py-2">
          <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold" :class="remindSent.has(row.studentId) ? 'bg-[#1FA45C] text-white' : 'bg-ink/[0.07] text-ink/40'">
            <Check v-if="remindSent.has(row.studentId)" class="h-4 w-4" aria-hidden="true" /><template v-else>•</template>
          </span>
          <span class="min-w-0 flex-1"><b class="block truncate text-sm">{{ row.name }}</b><small class="text-ink/50">{{ rupees(row.dueNow) }} · since {{ prettyDate(row.overdueSince) }}</small></span>
          <button class="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#1FA45C] hover:bg-[#1FA45C]/10" :aria-label="`Remind parent of ${row.name}`" @click="sendReminder(row)">
            <RotateCcw v-if="remindSent.has(row.studentId)" class="h-4 w-4" aria-hidden="true" /><MessageCircle v-else class="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </AppSheet>

    <FeePlansSheet :open="plansOpen" :institute-id="instituteId" @close="plansOpen = false" @changed="plansChanged" />

    <Transition name="toast">
      <p v-if="toast" class="fixed inset-x-4 bottom-24 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg sm:bottom-8" role="status">{{ toast }}</p>
    </Transition>
  </section>
</template>

<style scoped src="./form.css"></style>
