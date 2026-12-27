<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { ArrowLeft, Download } from "lucide-vue-next"
import { dateTime, downloadReport, errorText, initials, instituteApi, photoUrl, rupees, shortDate, type DirectoryStudent } from "./api"

// One student on one page. Managers see contacts and fees; teachers and viewers see results only.
// A missing boolean prop would be false in Vue, so attendance needs an explicit default.
const props = withDefaults(defineProps<{
  instituteId: string
  studentId: string
  /** Full details, for owners and admins. */
  student?: DirectoryStudent | null
  /** What a teacher or viewer already knows from the list. */
  basic?: { name: string; standard: string; batch: string | null; rollNumber: string | null; hasPhoto?: boolean; photoVersion?: number | null } | null
  manager?: boolean
  attendanceAllowed?: boolean
}>(), { attendanceAllowed: true })
const emit = defineEmits<{ back: [] }>()

type Attempt = { id: string; status: string; submittedAt: string | null; marksObtained: number | null; maximumMarks: number | null; percentage: number | null; correctCount: number | null; exam: { id: string; title: string; subject: string } }
type History = {
  name: string; standard: string; batch: string | null; rollNumber: string | null
  totalExamsAttempted: number; averagePercentage: number; averageMarks: number; highestMarks: number; latestMarks: number | null
  highestPercentage: number; latestPercentage: number | null
  subjectPerformance: { subject: string; attempts: number; averageMarks: number; averagePercentage: number }[]
  attempts: Attempt[]
}
type Tally = { percent: number | null; lectures: number; absent: number; present: number; late: number }
type Attendance = { overall: Tally; bySubject: (Tally & { subject: string })[]; recentAbsences: { date: string; subject: string }[] }
type Ledger = { total: { total: number; paid: number; balance: number; status: string; nextDue: { dueDate: string; amount: number } | null }; fees: unknown[] }

const history = ref<History | null>(null)
const attendance = ref<Attendance | null>(null)
const ledger = ref<Ledger | null>(null)
const loading = ref({ history: true, attendance: true, fees: true })
const historyNote = ref("")
const error = ref("")
const exporting = ref(false)
const person = computed(() => props.student || props.basic || history.value)

watch(() => [props.instituteId, props.studentId] as const, async ([institute, id]) => {
  history.value = attendance.value = ledger.value = null
  historyNote.value = error.value = ""
  loading.value = { history: true, attendance: true, fees: true }
  const current = () => props.studentId === id && props.instituteId === institute
  const path = encodeURIComponent(id)
  void instituteApi<{ student: History }>(institute, `/students/${path}`)
    .then((data) => { if (current()) history.value = data.student })
    // A teacher gets "not found" for a student who has taken none of their tests.
    .catch((reason) => { if (current()) historyNote.value = props.manager ? errorText(reason) : "No results from your tests yet." })
    .finally(() => { if (current()) loading.value.history = false })
  if (props.attendanceAllowed !== false) {
    void instituteApi<Attendance>(institute, `/attendance/students/${path}`)
      .then((data) => { if (current()) attendance.value = data }).catch(() => {}).finally(() => { if (current()) loading.value.attendance = false })
  }
  if (props.manager) {
    void instituteApi<Ledger>(institute, `/fees/students/${path}`)
      .then((data) => { if (current()) ledger.value = data }).catch(() => {}).finally(() => { if (current()) loading.value.fees = false })
  }
}, { immediate: true })

const details = computed(() => {
  const s = props.student
  if (!s) return []
  const gender = s.gender ? { MALE: "Male", FEMALE: "Female", OTHER: "Other" }[s.gender] : null
  return ([
    ["Student phone", s.phone], ["Parent", s.parentName], ["Parent phone", s.parentPhone], ["Date of birth", s.dateOfBirth ? shortDate(s.dateOfBirth) : null],
    ["Gender", gender], ["School / college", s.schoolName], ["Address", s.address], ["Admission date", s.admissionDate ? shortDate(s.admissionDate) : null],
    ["Academic year", s.academicYear], ["Student ID", s.externalId], ["Student email", s.email], ["Parent email", s.parentEmail],
    ["Subjects", s.subjects.length ? s.subjects.join(", ") : "All class subjects"],
    ["Login code", s.accessCodeMasked ? `${s.accessCodeMasked}${s.accessCodeExpiresAt ? `, valid until ${shortDate(s.accessCodeExpiresAt)}` : ""}` : "No code yet"],
    ["Last login", s.lastAccessedAt ? dateTime(s.lastAccessedAt) : "Never"],
  ] as [string, string | null][]).filter((row) => row[1])
})
const trend = computed(() => (history.value?.attempts || []).map((attempt, index, all) => {
  const previous = all[index + 1]
  return { ...attempt, change: previous?.percentage != null && attempt.percentage != null ? Math.round((attempt.percentage - previous.percentage) * 100) / 100 : null }
}))

async function exportHistory() {
  exporting.value = true
  error.value = ""
  try {
    await downloadReport(props.instituteId, { kind: "student", studentId: props.studentId })
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div class="mt-4">
    <button class="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-bold text-ink/70 hover:text-pen" @click="emit('back')"><ArrowLeft class="h-4 w-4" aria-hidden="true" />All students</button>
    <section class="mt-1 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-6">
      <div class="flex flex-wrap items-center gap-4">
        <img v-if="person && 'hasPhoto' in person && person.hasPhoto" :src="photoUrl(instituteId, studentId, person.photoVersion ?? null)" alt="" class="h-20 w-20 shrink-0 rounded-2xl object-cover" />
        <span v-else class="grid h-20 w-20 shrink-0 place-items-center rounded-2xl bg-hlyellow font-display text-2xl font-bold" aria-hidden="true">{{ initials(person?.name || "") }}</span>
        <div class="min-w-0 flex-1 basis-48">
          <h2 class="break-words font-display text-2xl font-bold">{{ person?.name || "Student" }}</h2>
          <p v-if="person" class="text-sm text-ink/70">Class {{ person.standard }}<template v-if="person.batch"> · {{ person.batch }}</template> · Roll {{ person.rollNumber || "—" }}</p>
          <p v-if="student && !student.isActive" class="mt-1 inline-block rounded-lg bg-ink/10 px-2 py-0.5 text-xs font-bold">Left the institute</p>
        </div>
      </div>
      <div v-if="$slots.actions" class="mt-4 flex flex-wrap gap-2"><slot name="actions" /></div>
      <dl v-if="details.length" class="mt-5 grid gap-x-6 gap-y-3 border-t border-ink/[0.07] pt-5 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="[label, value] in details" :key="label" class="min-w-0"><dt class="text-xs text-ink/60">{{ label }}</dt><dd class="break-words text-sm font-semibold">{{ value }}</dd></div>
      </dl>
    </section>

    <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>

    <div class="mt-4 grid items-start gap-4" :class="manager || attendanceAllowed !== false ? 'lg:grid-cols-2' : ''">
      <section v-if="manager" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="profile-fees">
        <h3 id="profile-fees" class="font-display text-lg font-bold">Fees</h3>
        <div v-if="loading.fees" class="mt-3 h-16 animate-pulse rounded-xl bg-paper" aria-busy="true" />
        <p v-else-if="!ledger" class="mt-2 text-sm text-ink/65">Fees could not be loaded.</p>
        <p v-else-if="!ledger.fees.length" class="mt-2 text-sm text-ink/65">No fee plan is set for this student.</p>
        <template v-else>
          <dl class="mt-3 grid grid-cols-3 gap-2">
            <div class="rounded-xl bg-paper p-3"><dt class="text-xs text-ink/65">Total</dt><dd class="font-bold tabular-nums">{{ rupees(ledger.total.total) }}</dd></div>
            <div class="rounded-xl bg-hlgreen/40 p-3"><dt class="text-xs text-ink/65">Paid</dt><dd class="font-bold tabular-nums">{{ rupees(ledger.total.paid) }}</dd></div>
            <div class="rounded-xl p-3" :class="ledger.total.balance > 0 ? 'bg-hlpink/60' : 'bg-paper'"><dt class="text-xs text-ink/65">Pending</dt><dd class="font-bold tabular-nums">{{ rupees(Math.max(0, ledger.total.balance)) }}</dd></div>
          </dl>
          <p v-if="ledger.total.status === 'OVERDUE'" class="mt-3 text-sm font-bold text-redmargin">Payment is overdue.</p>
          <p v-else-if="ledger.total.nextDue" class="mt-3 text-sm text-ink/70">Next: {{ rupees(ledger.total.nextDue.amount) }} by {{ shortDate(ledger.total.nextDue.dueDate) }}</p>
        </template>
      </section>
      <section v-if="attendanceAllowed !== false" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="profile-attendance">
        <div class="flex items-baseline justify-between gap-3">
          <h3 id="profile-attendance" class="font-display text-lg font-bold">Attendance</h3>
          <b v-if="attendance?.overall.percent != null" class="font-display text-2xl tabular-nums" :class="attendance.overall.percent < 75 ? 'text-redmargin' : 'text-correct'">{{ attendance.overall.percent }}%</b>
        </div>
        <div v-if="loading.attendance" class="mt-3 h-16 animate-pulse rounded-xl bg-paper" aria-busy="true" />
        <p v-else-if="!attendance?.overall.lectures" class="mt-2 text-sm text-ink/65">No attendance marked yet.</p>
        <template v-else>
          <p class="text-sm text-ink/70">{{ attendance.overall.lectures }} lectures, {{ attendance.overall.absent }} absent</p>
          <ul class="mt-3 space-y-2">
            <li v-for="item in attendance.bySubject" :key="item.subject">
              <div class="flex justify-between text-sm"><span>{{ item.subject }}</span><span class="font-bold tabular-nums">{{ item.percent ?? "—" }}%</span></div>
              <div class="mt-1 h-2 overflow-hidden rounded-full bg-paper" aria-hidden="true"><div class="h-full rounded-full" :class="(item.percent ?? 100) < 75 ? 'bg-redmargin' : 'bg-correct'" :style="{ width: `${item.percent ?? 0}%` }" /></div>
            </li>
          </ul>
          <p v-if="attendance.recentAbsences.length" class="mt-3 text-xs text-ink/65">Last absent: {{ attendance.recentAbsences.slice(0, 5).map((item) => `${shortDate(item.date)} (${item.subject})`).join(", ") }}</p>
        </template>
      </section>
    </div>

    <section class="mt-4 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="profile-tests">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 id="profile-tests" class="font-display text-lg font-bold">Test results</h3>
        <button v-if="history?.attempts.length" class="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-bold ring-1 ring-ink/15 disabled:opacity-50" :disabled="exporting" @click="exportHistory"><Download class="h-4 w-4" aria-hidden="true" />Excel</button>
      </div>
      <div v-if="loading.history" class="mt-3 h-28 animate-pulse rounded-xl bg-paper" aria-busy="true" />
      <p v-else-if="!history" class="mt-2 text-sm text-ink/65">{{ historyNote }}</p>
      <p v-else-if="!history.attempts.length" class="mt-2 text-sm text-ink/65">No tests taken yet.</p>
      <template v-else>
        <dl class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div v-for="[label, value] in ([['Tests taken', history.totalExamsAttempted], ['Average', `${history.averagePercentage}%`], ['Best', `${history.highestPercentage}%`], ['Latest', history.latestPercentage == null ? '—' : `${history.latestPercentage}%`], ['Average marks', history.averageMarks], ['Highest marks', history.highestMarks], ['Latest marks', history.latestMarks ?? '—']] as const)" :key="label" class="rounded-xl bg-paper p-3"><dt class="text-xs text-ink/65">{{ label }}</dt><dd class="font-bold tabular-nums">{{ value }}</dd></div>
        </dl>
        <div class="mt-5 grid items-start gap-6 lg:grid-cols-[2fr_3fr]">
          <div>
            <h4 class="text-sm font-bold">By subject</h4>
            <ul class="mt-2 space-y-3">
              <li v-for="item in history.subjectPerformance" :key="item.subject">
                <div class="flex justify-between gap-2 text-sm"><span class="min-w-0 break-words">{{ item.subject }} <small class="text-ink/60">({{ item.attempts }}, avg {{ item.averageMarks }} marks)</small></span><b class="tabular-nums">{{ item.averagePercentage }}%</b></div>
                <div class="mt-1 h-2 overflow-hidden rounded-full bg-paper" aria-hidden="true"><div class="h-full rounded-full bg-pen" :style="{ width: `${Math.min(100, Math.max(0, item.averagePercentage))}%` }" /></div>
              </li>
            </ul>
          </div>
          <div>
            <h4 class="text-sm font-bold">All tests</h4>
            <ul class="mt-1 divide-y divide-ink/[0.07]">
              <li v-for="attempt in trend" :key="attempt.id" class="flex items-center justify-between gap-3 py-3 text-sm">
                <span class="min-w-0"><b class="block break-words">{{ attempt.exam.title }}</b><small class="text-ink/65">{{ attempt.exam.subject }} · {{ attempt.status === "SUBMITTED" && attempt.correctCount == null ? shortDate(attempt.submittedAt) : dateTime(attempt.submittedAt) }}</small></span>
                <span class="shrink-0 text-right"><b class="block tabular-nums">{{ attempt.percentage == null ? attempt.status : `${attempt.percentage}%` }}</b><small class="text-ink/65">{{ attempt.marksObtained ?? "—" }} / {{ attempt.maximumMarks ?? "—" }}</small><small v-if="attempt.change != null" class="block font-bold" :class="attempt.change >= 0 ? 'text-correct' : 'text-redmargin'">{{ attempt.change >= 0 ? "+" : "" }}{{ attempt.change }} from last</small></span>
              </li>
            </ul>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
