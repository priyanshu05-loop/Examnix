<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { useRoute } from "vue-router"
import { useHead } from "@vueuse/head"
import { CalendarCheck, GraduationCap, IndianRupee, Megaphone, MessageSquareQuote, Printer, Trophy } from "lucide-vue-next"
import InstallCard from "@/components/workspace/InstallCard.vue"
import { appBase, appBrand, brand, brandLogo, clearBrand, forgetParentReport, rememberBrand, rememberParentReport, showBrand, type Brand } from "@/lib/brand"
import { isInstalled, isIos } from "@/lib/push"
import { platformApiUrl } from "@/lib/platformApi"
import PushCard from "@/components/workspace/PushCard.vue"
import UpiPayCard, { type UpiInfo } from "@/components/workspace/UpiPayCard.vue"
import { inr, PAYMENT_MODE_LABEL, type PaymentMode } from "@/config/money"

// Public page a parent opens from WhatsApp. No login: the link itself is the key.

type Tally = { percent: number | null; lectures: number; present: number; absent: number; late: number; leave: number }
type Report = {
  instituteName: string
  institute: { name: string; logoUrl: string | null; address: string | null; phone: string | null; app: Brand } | null
  student: { name: string; standard: string; batch: string | null; rollNumber: string | null }
  tests: {
    count: number; averagePercent: number | null; rank: { position: number; of: number } | null
    recent: { title: string; subject: string; date: string | null; marks: number | null; maxMarks: number | null; percent: number | null }[]
    subjects: { subject: string; tests: number; averagePercent: number }[]
  }
  attendance: { overall: Tally; bySubject: (Tally & { subject: string })[]; recentAbsences: { date: string; subject: string }[] }
  fees: {
    total: number; paid: number; balance: number; dueNow: number; status: string; overdueSince: string | null
    nextDue: { dueDate: string; amount: number; label: string } | null; plans: string[]
    payments: { receiptNo: number; amount: number; mode: string; paidOn: string; planName: string }[]
  } | null
  upi: UpiInfo | null
  notices: { id: string; title: string; body: string; createdAt: string }[]
  remark: { text: string; at: string | null; by: string | null } | null
  generatedAt: string
}

const route = useRoute()
const report = ref<Report | null>(null)
const token = String(route.params.token || "")
const error = ref("")
const loading = ref(true)

useHead(() => ({
  title: report.value ? `${report.value.student.name} · Progress report` : "Progress report",
  meta: [{ name: "robots", content: "noindex, nofollow" }, { name: "referrer", content: "no-referrer" }],
}))

function prettyDate(day: string | null): string {
  if (!day) return "—"
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}
function percentColor(value: number | null): string {
  if (value === null) return "bg-ink/15"
  return value >= 75 ? "bg-correct" : value >= 50 ? "bg-hlyellow" : "bg-redmargin"
}

// Oldest → newest, so the bars read left to right like a timeline.
const trend = computed(() => [...(report.value?.tests.recent ?? [])].slice(0, 10).reverse())
const attendanceLow = computed(() => {
  const percent = report.value?.attendance.overall.percent
  return percent !== null && percent !== undefined && percent < 75
})

function printPage() {
  window.print()
}

// The Home Screen icon (needed for notifications on iPhone) must open this report, not the first page. Android remembers the report instead.
let siteManifest: { link: HTMLLinkElement; href: string | null } | null = null
function useReportManifest() {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]') || document.head.appendChild(Object.assign(document.createElement("link"), { rel: "manifest" }))
  siteManifest = { link, href: link.getAttribute("href") }
  link.href = platformApiUrl(`/api/platform/public/parent-report/${encodeURIComponent(token)}/manifest`)
}
onBeforeUnmount(() => {
  clearBrand()
  if (!siteManifest) return
  if (siteManifest.href) siteManifest.link.setAttribute("href", siteManifest.href)
  else siteManifest.link.remove()
})

onMounted(async () => {
  try {
    const response = await fetch(platformApiUrl(`/api/platform/public/parent-report/${encodeURIComponent(token)}`), { credentials: "omit", referrerPolicy: "no-referrer" })
    const data = await response.json().catch(() => ({})) as Report & { error?: string }
    if (response.status === 404) forgetParentReport(token)
    if (!response.ok) throw new Error(data.error || "This report could not be opened.")
    const app = data.institute?.app
    // Links sent before the institute had an app, or opened in another institute's app.
    if (app?.path && app.path !== appBase && !isInstalled()) {
      window.location.replace(`${app.path}/parent/report/${encodeURIComponent(token)}`)
      return
    }
    if (app) {
      rememberBrand(app)
      void showBrand(app.id)
      if (app.id === appBrand?.id) rememberParentReport(token)
    }
    report.value = data
    if (!appBrand || isIos()) useReportManifest()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="min-h-screen bg-paper text-ink">
    <header class="bg-pen text-white print:bg-white print:text-ink">
      <div class="mx-auto flex max-w-3xl items-center justify-between gap-3 px-5 py-4">
        <div class="min-w-0">
          <p class="flex min-h-10 items-center gap-3 font-display text-xl font-extrabold leading-tight tracking-tight sm:text-2xl"><img v-if="brandLogo" :src="brandLogo" alt="" class="h-10 w-10 shrink-0 rounded-xl bg-white object-contain" /><span class="min-w-0 break-words">{{ brand?.name || report?.instituteName }}</span></p>
        </div>
        <p class="shrink-0 text-xs font-semibold text-white/85 print:text-ink/50">Progress report</p>
      </div>
    </header>

    <main class="mx-auto max-w-3xl px-4 pb-16 pt-6 sm:px-5">
      <div v-if="loading" class="space-y-3" aria-busy="true">
        <div class="h-20 animate-pulse rounded-2xl bg-white" />
        <div class="h-40 animate-pulse rounded-2xl bg-white" />
      </div>

      <div v-else-if="error" class="mx-auto mt-10 max-w-md rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-ink/[0.07]" role="alert">
        <p class="font-display text-2xl font-bold">Report not available</p>
        <p class="mt-2 text-sm text-ink/60">{{ error }}</p>
        <RouterLink v-if="appBrand" to="/?choose=1" class="mt-4 inline-flex min-h-[44px] items-center font-bold text-pen">Go to sign in</RouterLink>
      </div>

      <template v-else-if="report">
        <section class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 class="font-display text-3xl font-bold">{{ report.student.name }}</h1>
            <p class="text-sm text-ink/60">Class {{ report.student.standard }}<template v-if="report.student.batch"> · {{ report.student.batch }}</template><template v-if="report.student.rollNumber"> · Roll {{ report.student.rollNumber }}</template></p>
          </div>
          <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold print:hidden" @click="printPage"><Printer class="h-4 w-4" aria-hidden="true" />Print / Save PDF</button>
        </section>
        <InstallCard v-if="!isIos()" />
        <PushCard :owner="{ kind: 'parent', token }" about="Absences, notices and fee reminders pop up right away." />
        <section v-if="report.notices.length" class="mt-5 rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07] print:hidden" aria-labelledby="report-notices">
          <h2 id="report-notices" class="flex items-center gap-2 font-display text-xl font-bold"><Megaphone class="h-5 w-5 text-pen" aria-hidden="true" />Notices</h2>
          <ul class="mt-2 divide-y divide-ink/[0.07]">
            <li v-for="notice in report.notices" :key="notice.id" class="py-3 last:pb-0">
              <p class="break-words font-bold">{{ notice.title }}</p>
              <p class="mt-0.5 whitespace-pre-line break-words text-sm text-ink/75">{{ notice.body }}</p>
              <p class="mt-1 text-xs text-ink/60">{{ prettyDate(notice.createdAt) }}</p>
            </li>
          </ul>
        </section>

        <!-- Summary tiles -->
        <section class="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3" aria-label="Summary">
          <div class="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
            <CalendarCheck class="h-5 w-5 text-ink/40" aria-hidden="true" />
            <p class="mt-2 font-display text-2xl font-bold" :class="attendanceLow ? 'text-redmargin' : ''">{{ report.attendance.overall.percent ?? "—" }}{{ report.attendance.overall.percent !== null ? "%" : "" }}</p>
            <p class="text-xs text-ink/55">Attendance</p>
          </div>
          <div class="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
            <GraduationCap class="h-5 w-5 text-ink/40" aria-hidden="true" />
            <p class="mt-2 font-display text-2xl font-bold">{{ report.tests.averagePercent ?? "—" }}{{ report.tests.averagePercent !== null ? "%" : "" }}</p>
            <p class="text-xs text-ink/55">Average in {{ report.tests.count }} test{{ report.tests.count === 1 ? "" : "s" }}</p>
          </div>
          <div class="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
            <Trophy class="h-5 w-5 text-ink/40" aria-hidden="true" />
            <p class="mt-2 font-display text-2xl font-bold">{{ report.tests.rank ? `#${report.tests.rank.position}` : "—" }}</p>
            <p class="text-xs text-ink/55">{{ report.tests.rank ? `Rank in class of ${report.tests.rank.of}` : "Class rank" }}</p>
          </div>
          <div class="rounded-2xl p-4 shadow-sm ring-1" :class="report.fees?.status === 'OVERDUE' ? 'bg-redmargin/[0.06] ring-redmargin/25' : 'bg-white ring-ink/[0.07]'">
            <IndianRupee class="h-5 w-5 text-ink/40" aria-hidden="true" />
            <p class="mt-2 font-display text-2xl font-bold" :class="report.fees?.status === 'OVERDUE' ? 'text-redmargin' : ''">{{ report.fees ? inr(report.fees.balance) : "—" }}</p>
            <p class="text-xs text-ink/55">Fee balance</p>
          </div>
        </section>

        <!-- Remark -->
        <section v-if="report.remark" class="mt-4 rounded-2xl border-l-4 border-pen bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
          <p class="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-ink/50"><MessageSquareQuote class="h-4 w-4" aria-hidden="true" />Teacher's remark</p>
          <p class="mt-2 text-[15px] leading-relaxed">{{ report.remark.text }}</p>
          <p v-if="report.remark.by || report.remark.at" class="mt-1 text-xs text-ink/45">— {{ report.remark.by }}<template v-if="report.remark.at">, {{ prettyDate(report.remark.at) }}</template></p>
        </section>

        <!-- Tests -->
        <section class="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-xl font-bold">Tests</h2>
          <p v-if="!report.tests.count" class="mt-2 text-sm text-ink/55">No tests taken yet.</p>
          <template v-else>
            <div class="mt-4 flex h-32 items-end gap-1.5" role="img" :aria-label="`Last ${trend.length} test scores, oldest to newest: ${trend.map((test) => `${test.percent ?? 0}%`).join(', ')}`">
              <div v-for="(test, index) in trend" :key="index" class="flex h-full flex-1 flex-col justify-end">
                <span class="mb-1 text-center text-[10px] font-bold text-ink/60">{{ test.percent ?? "—" }}</span>
                <span class="block w-full rounded-t-md" :class="percentColor(test.percent)" :style="{ height: `${Math.max(4, test.percent ?? 0)}%` }" />
              </div>
            </div>
            <p class="mt-1 text-center text-[11px] text-ink/45">Last {{ trend.length }} tests, oldest → newest (% score)</p>

            <div v-if="report.tests.subjects.length" class="mt-5 space-y-2">
              <h3 class="text-sm font-bold text-ink/70">By subject</h3>
              <div v-for="subject in report.tests.subjects" :key="subject.subject" class="text-sm">
                <div class="flex justify-between"><span>{{ subject.subject }} <small class="text-ink/45">({{ subject.tests }})</small></span><b>{{ subject.averagePercent }}%</b></div>
                <div class="mt-1 h-2 overflow-hidden rounded-full bg-ink/[0.07]"><div class="h-full rounded-full" :class="percentColor(subject.averagePercent)" :style="{ width: `${subject.averagePercent}%` }" /></div>
              </div>
            </div>

            <ul class="mt-5 divide-y divide-ink/[0.06] text-sm">
              <li v-for="(test, index) in report.tests.recent" :key="index" class="flex items-center justify-between gap-3 py-2">
                <span class="min-w-0"><b class="block truncate">{{ test.title }}</b><small class="text-ink/50">{{ test.subject }} · {{ prettyDate(test.date) }}</small></span>
                <span class="shrink-0 text-right"><b>{{ test.marks ?? "—" }}</b><small class="text-ink/50"> / {{ test.maxMarks ?? "—" }}</small><small class="block text-ink/55">{{ test.percent ?? "—" }}%</small></span>
              </li>
            </ul>
          </template>
        </section>

        <!-- Attendance -->
        <section class="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-xl font-bold">Attendance</h2>
          <p v-if="!report.attendance.overall.lectures" class="mt-2 text-sm text-ink/55">No attendance recorded yet.</p>
          <template v-else>
            <p class="mt-1 text-sm text-ink/65">{{ report.attendance.overall.present + report.attendance.overall.late }} attended of {{ report.attendance.overall.lectures - report.attendance.overall.leave }} lectures<template v-if="report.attendance.overall.late"> ({{ report.attendance.overall.late }} late)</template> · {{ report.attendance.overall.absent }} absent<template v-if="report.attendance.overall.leave"> · {{ report.attendance.overall.leave }} on leave</template></p>
            <p v-if="attendanceLow" class="mt-2 rounded-lg bg-redmargin/[0.07] px-3 py-2 text-sm font-bold text-redmargin">Attendance is below 75%.</p>
            <div class="mt-4 space-y-2">
              <div v-for="subject in report.attendance.bySubject" :key="subject.subject" class="text-sm">
                <div class="flex justify-between"><span>{{ subject.subject }}</span><b>{{ subject.percent ?? "—" }}{{ subject.percent !== null ? "%" : "" }}</b></div>
                <div class="mt-1 h-2 overflow-hidden rounded-full bg-ink/[0.07]"><div class="h-full rounded-full" :class="percentColor(subject.percent)" :style="{ width: `${subject.percent ?? 0}%` }" /></div>
              </div>
            </div>
            <div v-if="report.attendance.recentAbsences.length" class="mt-4">
              <h3 class="text-sm font-bold text-ink/70">Recent absences</h3>
              <p class="mt-1 text-sm text-ink/65">{{ report.attendance.recentAbsences.map((item) => `${prettyDate(item.date)} (${item.subject})`).join(" · ") }}</p>
            </div>
          </template>
        </section>

        <!-- Fees -->
        <section v-if="report.fees" class="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-xl font-bold">Fees</h2>
          <div class="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
            <div class="rounded-xl bg-paper p-2.5"><p class="text-[11px] text-ink/50">Total</p><b>{{ inr(report.fees.total) }}</b></div>
            <div class="rounded-xl bg-paper p-2.5"><p class="text-[11px] text-ink/50">Paid</p><b class="text-correct">{{ inr(report.fees.paid) }}</b></div>
            <div class="rounded-xl bg-paper p-2.5"><p class="text-[11px] text-ink/50">Balance</p><b :class="report.fees.status === 'OVERDUE' ? 'text-redmargin' : ''">{{ inr(report.fees.balance) }}</b></div>
          </div>
          <p v-if="report.fees.status === 'OVERDUE'" class="mt-3 rounded-lg bg-redmargin/[0.07] px-3 py-2 text-sm font-bold text-redmargin">{{ inr(report.fees.dueNow) }} was due on {{ prettyDate(report.fees.overdueSince) }}. Please pay at the earliest.</p>
          <p v-else-if="report.fees.dueNow > 0" class="mt-3 rounded-lg bg-hlyellow/40 px-3 py-2 text-sm font-bold">{{ inr(report.fees.dueNow) }} is due now.</p>
          <p v-else-if="report.fees.nextDue" class="mt-3 text-sm text-ink/65">Next: {{ inr(report.fees.nextDue.amount) }} ({{ report.fees.nextDue.label }}) on {{ prettyDate(report.fees.nextDue.dueDate) }}</p>
          <p v-else class="mt-3 text-sm font-bold text-correct">All fees paid. Thank you!</p>
          <UpiPayCard v-if="report.upi && (report.fees.balance > 0 || report.upi.claims.length)" :token="token" :upi="report.upi" :balance="report.fees.balance" :suggested="report.fees.dueNow || report.fees.nextDue?.amount || report.fees.balance" :payee="report.instituteName" :student="report.student.name" class="print:hidden" />
          <ul v-if="report.fees.payments.length" class="mt-3 divide-y divide-ink/[0.06] text-sm">
            <li v-for="payment in report.fees.payments" :key="payment.receiptNo" class="flex justify-between gap-3 py-2">
              <span>{{ prettyDate(payment.paidOn) }} <small class="text-ink/50">· {{ PAYMENT_MODE_LABEL[payment.mode as PaymentMode] || payment.mode }} · receipt #{{ payment.receiptNo }}</small></span>
              <b>{{ inr(payment.amount) }}</b>
            </li>
          </ul>
        </section>

        <p class="mt-8 text-center text-xs text-ink/45">Updated {{ new Date(report.generatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) }} · This link is private to {{ report.student.name }}'s family. Please don't forward it.</p>
        <p v-if="report.institute && (report.institute.phone || report.institute.address)" class="mt-3 text-center text-sm text-ink/60">
          Questions? Contact {{ report.institute.name }}<template v-if="report.institute.phone"> · <a :href="`tel:${report.institute.phone}`" class="font-bold text-pen underline">{{ report.institute.phone }}</a></template><template v-if="report.institute.address"> · {{ report.institute.address }}</template>
        </p>
        <p class="mt-1 text-center text-xs font-bold text-ink/40">Powered by Examnix</p>
        <RouterLink v-if="appBrand" to="/?choose=1" class="mx-auto mt-4 flex min-h-[44px] w-fit items-center text-sm font-bold text-pen print:hidden">Student or teacher sign in</RouterLink>
      </template>
    </main>
  </div>
</template>
