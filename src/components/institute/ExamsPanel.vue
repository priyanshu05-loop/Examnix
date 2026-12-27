<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import PortalToast from "@/components/workspace/PortalToast.vue"
import PaperTestSheet from "./PaperTestSheet.vue"
import { dateTime, downloadReport, errorText, instituteApi, shortDate } from "./api"
import { useToast } from "./useToast"

// Every published exam with its results and Excel reports. Teachers only get the exams they created.
const props = defineProps<{ instituteId: string; canPublish: boolean; /** Opens the paper test form right away. */ startAdd?: boolean }>()
const emit = defineEmits<{ started: [] }>()

type ExamSummary = {
  id: string
  title: string
  subject: string
  standard: string | null
  batch: string | null
  conductorName: string
  conductorEmail: string
  durationMinutes: number
  startsAt: string
  endsAt: string
  maxAttempts: number
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED"
  archivedAt: string | null
  createdAt: string
  /** "PAPER" = marks typed by staff; empty = online test. */
  mode: string | null
  maximumMarks: number | null
  _count: { attempts: number }
}
type AttemptSummary = {
  id: string
  studentProfileId: string | null
  studentName: string
  standard: string
  rollNumber: string
  batch: string | null
  email: string | null
  attemptNumber: number
  status: string
  submittedAt: string | null
  marksObtained: number | null
  maximumMarks: number | null
  percentage: number | null
  accuracy: number | null
  correctCount: number | null
  incorrectCount: number | null
  unattemptedCount: number | null
  resultPushedAt: string | null
}

const error = ref("")
const exams = ref<ExamSummary[]>([])
const instituteSubjects = ref<string[]>([])
const examCursor = ref<string | null>(null)
const loadingExams = ref(false)
const selectedExam = ref<ExamSummary | null>(null)
const resultsSection = ref<HTMLElement | null>(null)
const examAttempts = ref<AttemptSummary[]>([])
const loadingDetails = ref(false)
const selectedSubject = ref("all")
const filterTitle = ref("")
const filterBatch = ref("")
const filterStandard = ref("")
const filterConductor = ref("")
const filterDateFrom = ref("")
const filterDateTo = ref("")
const exportBusy = ref(false)
const fixedSubjects = [
  { label: "All Exams", value: "all" },
  { label: "Physics", value: "__category__:physics" },
  { label: "Chemistry", value: "__category__:chemistry" },
  { label: "Mathematics", value: "__category__:math" },
  { label: "Biology", value: "__category__:biology" },
  { label: "Full Mock Tests", value: "__category__:mock" },
]
const subjectTabs = computed(() => {
  const known = new Set(fixedSubjects.map((subject) => subject.label.toLowerCase()))
  const custom = [...new Set(instituteSubjects.value)]
    .filter((subject) => !known.has(subject.toLowerCase()))
    .map((subject) => ({ label: subject, value: subject }))
  return [...fixedSubjects, ...custom]
})

function filterParams(cursor?: string | null): URLSearchParams {
  const params = new URLSearchParams({ limit: "100" })
  if (selectedSubject.value !== "all") params.set("subject", selectedSubject.value)
  if (filterTitle.value.trim()) params.set("title", filterTitle.value.trim())
  if (filterBatch.value.trim()) params.set("batch", filterBatch.value.trim())
  if (filterStandard.value.trim()) params.set("standard", filterStandard.value.trim())
  if (filterConductor.value.trim()) params.set("conductor", filterConductor.value.trim())
  if (filterDateFrom.value) params.set("dateFrom", filterDateFrom.value)
  if (filterDateTo.value) params.set("dateTo", filterDateTo.value)
  if (cursor) params.set("cursor", cursor)
  return params
}

async function loadExams(append = false) {
  loadingExams.value = true
  error.value = ""
  try {
    const result = await instituteApi<{ exams: ExamSummary[]; nextCursor: string | null }>(props.instituteId, `/exams?${filterParams(append ? examCursor.value : null)}`)
    exams.value = append ? [...exams.value, ...result.exams] : result.exams
    examCursor.value = result.nextCursor
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loadingExams.value = false
  }
}

async function loadSubjects() {
  try {
    instituteSubjects.value = (await instituteApi<{ subjects: string[] }>(props.instituteId, "/subjects")).subjects
  } catch {
    // Only extra filter buttons; the fixed subjects still work.
  }
}

function applyFilters() {
  examCursor.value = null
  return loadExams()
}

function selectSubject(value: string) {
  selectedSubject.value = value
  return applyFilters()
}

async function selectExam(exam: ExamSummary) {
  selectedExam.value = exam
  examAttempts.value = []
  loadingDetails.value = true
  error.value = ""
  void nextTick(() => resultsSection.value?.scrollIntoView({ behavior: "smooth", block: "start" }))
  try {
    const result = await instituteApi<{ attempts: AttemptSummary[] }>(props.instituteId, `/exams/${encodeURIComponent(exam.id)}/results`)
    if (selectedExam.value?.id === exam.id) examAttempts.value = result.attempts
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loadingDetails.value = false
  }
}

async function archiveExam(exam: ExamSummary) {
  if (!window.confirm(`Archive "${exam.title}"? Its results stay in the history.`)) return
  try {
    await instituteApi(props.instituteId, `/exams/${encodeURIComponent(exam.id)}/archive`, { method: "POST", body: {} })
    await loadExams()
  } catch (reason) {
    error.value = errorText(reason)
  }
}

// ── Paper tests and result alerts ────────────────────────────────────────────
const { toast, showToast } = useToast()
const paperOpen = ref(false)
const paperExamId = ref<string | null>(null)
const sendingResults = ref(false)
const isPaper = (exam: ExamSummary) => exam.mode === "PAPER"
const examDay = (exam: ExamSummary) => isPaper(exam) ? shortDate(exam.startsAt) : dateTime(exam.startsAt)
const unsentCount = computed(() => new Set(examAttempts.value.filter((attempt) => attempt.status === "SUBMITTED" && attempt.studentProfileId && !attempt.resultPushedAt).map((attempt) => attempt.studentProfileId)).size)

function openPaper(examId: string | null = null) {
  paperExamId.value = examId
  paperOpen.value = true
}

async function paperSaved(message: string) {
  paperOpen.value = false
  showToast(message)
  await Promise.all([loadExams(), loadSubjects()])
  const open = selectedExam.value && exams.value.find((exam) => exam.id === selectedExam.value?.id)
  if (open) await selectExam(open)
}

async function deletePaper(exam: ExamSummary) {
  if (!window.confirm(`Delete "${exam.title}" and all its marks? This can't be undone.`)) return
  error.value = ""
  try {
    await instituteApi(props.instituteId, `/paper-tests/${exam.id}`, { method: "DELETE" })
    if (selectedExam.value?.id === exam.id) selectedExam.value = null
    showToast("Paper test deleted.")
    await loadExams()
  } catch (reason) {
    error.value = errorText(reason)
  }
}

async function sendResults(exam: ExamSummary) {
  sendingResults.value = true
  error.value = ""
  try {
    const { told, notReached } = await instituteApi<{ told: number; notReached: number }>(props.instituteId, `/exams/${exam.id}/notify-results`, { method: "POST", body: {} })
    showToast(told
      ? `Sent for ${told} student${told === 1 ? "" : "s"}.${notReached ? ` ${notReached} have notifications off.` : ""}`
      : "Not sent. No student or parent here has notifications on.")
    if (told && selectedExam.value?.id === exam.id) await selectExam(exam)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    sendingResults.value = false
  }
}

watch(() => props.startAdd, (start) => {
  if (!start) return
  if (props.canPublish) openPaper()
  emit("started")
}, { immediate: true })

async function exportReport(params: Record<string, string>) {
  exportBusy.value = true
  error.value = ""
  try {
    await downloadReport(props.instituteId, params)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    exportBusy.value = false
  }
}

watch(() => props.instituteId, (_id, previous) => {
  // Not on the first run: the form may have just been opened by startAdd.
  if (previous) paperOpen.value = false
  selectedExam.value = null
  exams.value = []
  selectedSubject.value = "all"
  void loadExams()
  void loadSubjects()
}, { immediate: true })
</script>

<template>
  <div>
        <p v-if="error" class="mt-6 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>
        <section class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <h2 class="font-display text-2xl font-bold">Exams & results</h2>
            <div class="flex flex-wrap gap-2">
              <button :disabled="exportBusy" class="min-h-[44px] rounded-xl border-2 border-ink/12 px-3 py-2 text-xs font-bold disabled:opacity-50" @click="exportReport({ kind: 'history' })">Export all results</button>
              <button v-if="selectedSubject !== 'all'" :disabled="exportBusy" class="min-h-[44px] rounded-xl border-2 border-ink/12 px-3 py-2 text-xs font-bold disabled:opacity-50" @click="exportReport({ kind: 'subject', subject: selectedSubject })">Export this subject</button>
              <button v-if="canPublish" class="min-h-[44px] rounded-xl border-2 border-pen/30 px-4 py-2 text-xs font-bold text-pen" @click="openPaper()">Add paper test marks</button>
              <RouterLink v-if="canPublish" to="/extract" class="inline-flex min-h-[44px] items-center rounded-xl bg-pen px-4 py-2 text-xs font-bold text-white">Create exam from paper</RouterLink>
            </div>
          </div>

          <div class="mt-5 flex flex-wrap gap-2">
            <button v-for="subject in subjectTabs" :key="subject.value" class="rounded-full border px-3.5 py-2 text-xs font-bold transition-colors" :class="selectedSubject === subject.value ? 'border-pen bg-pen text-white' : 'border-ink/10 bg-paper text-ink/65 hover:border-pen/40'" @click="selectSubject(subject.value)">{{ subject.label }}</button>
          </div>

          <form class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-6" @submit.prevent="applyFilters">
            <input v-model.trim="filterTitle" placeholder="Exam title" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model.trim="filterBatch" placeholder="Batch" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model.trim="filterStandard" placeholder="Standard" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model.trim="filterConductor" placeholder="Conductor" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model="filterDateFrom" type="date" aria-label="From date" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model="filterDateTo" type="date" aria-label="To date" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <button class="min-h-[44px] rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white sm:col-span-2 lg:col-span-1">Apply filters</button>
            <button type="button" class="min-h-[44px] rounded-lg border border-ink/15 px-4 py-2 text-sm font-semibold text-ink/60" @click="filterTitle = ''; filterBatch = ''; filterStandard = ''; filterConductor = ''; filterDateFrom = ''; filterDateTo = ''; selectedSubject = 'all'; applyFilters()">Clear</button>
          </form>

          <div v-if="loadingExams && !exams.length" class="py-8 text-center text-sm text-ink/50">Loading exam history…</div>
          <div v-else-if="!exams.length" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-6 text-center text-sm text-ink/55">No exams match these filters yet. Published institute exams will appear here and remain in history.</div>
          <div v-else class="mt-4 divide-y divide-ink/[0.07]">
            <article v-for="exam in exams" :key="exam.id" class="flex flex-wrap items-center justify-between gap-3 py-4">
              <button class="min-w-0 flex-1 basis-60 text-left" @click="selectExam(exam)">
                <span class="block truncate font-display text-lg font-bold">{{ exam.title }}</span>
                <span class="mt-1 block text-xs text-ink/55">{{ exam.subject }} · {{ exam.standard || "Any standard" }} · {{ exam.batch || "Any batch" }}</span>
                <span class="mt-1 block text-xs text-ink/45">{{ examDay(exam) }} · {{ exam.conductorName }} · {{ exam._count.attempts }} {{ isPaper(exam) ? "students" : "attempts" }}</span>
              </button>
              <div class="flex flex-wrap items-center gap-2">
                <span v-if="isPaper(exam)" class="rounded-full bg-hlblue/40 px-3 py-1 text-[11px] font-bold">Paper test</span>
                <span v-else class="rounded-full px-3 py-1 font-mono text-[10px] font-bold" :class="exam.status === 'ARCHIVED' ? 'bg-ink/10 text-ink/55' : exam.status === 'PUBLISHED' ? 'bg-correct/10 text-correct' : 'bg-hlyellow/30 text-ink/70'">{{ exam.status }}</span>
                <button class="rounded-lg border border-ink/10 px-3 py-2 text-xs font-bold text-ink/60 hover:border-pen hover:text-pen" @click="exportReport({ kind: 'exam', examId: exam.id })">Excel</button>
                <template v-if="isPaper(exam) && canPublish">
                  <button class="min-h-[44px] rounded-lg border border-ink/10 px-3 text-xs font-bold text-ink/70 hover:border-pen hover:text-pen" @click="openPaper(exam.id)">Edit marks</button>
                  <button class="min-h-[44px] rounded-lg border border-redmargin/20 px-3 text-xs font-bold text-redmargin" @click="deletePaper(exam)">Delete</button>
                </template>
                <button v-else-if="exam.status !== 'ARCHIVED' && canPublish" class="rounded-lg border border-redmargin/20 px-3 py-2 text-xs font-bold text-redmargin" @click="archiveExam(exam)">Archive</button>
              </div>
            </article>
          </div>
          <button v-if="examCursor" :disabled="loadingExams" class="mt-3 min-h-[44px] rounded-lg border border-ink/15 px-4 py-2 text-sm font-semibold disabled:opacity-50" @click="loadExams(true)">{{ loadingExams ? "Loading…" : "Load older exams" }}</button>
        </section>

        <section v-if="selectedExam" ref="resultsSection" class="mt-6 scroll-mt-20 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 class="font-display text-2xl font-bold">Results: {{ selectedExam.title }}</h2>
            <button class="text-sm font-bold text-ink/45 underline" @click="selectedExam = null">Close</button>
          </div>
          <div v-if="canPublish && !loadingDetails && examAttempts.length" class="mt-3 flex flex-wrap items-center gap-3">
            <button :disabled="sendingResults || !unsentCount" class="min-h-[44px] rounded-xl bg-pen px-4 text-sm font-bold text-white disabled:opacity-50" @click="sendResults(selectedExam)">{{ sendingResults ? "Sending…" : unsentCount ? "Send results to parents" : "Results sent" }}</button>
            <p class="min-w-0 flex-1 basis-52 text-xs text-ink/65">Parents and students with notifications on get an alert that the result is ready. Marks are not shown in the alert.</p>
          </div>
          <p v-if="loadingDetails" class="py-5 text-sm text-ink/55">Loading submitted attempts…</p>
          <div v-else-if="examAttempts.length" class="mt-4 overflow-x-auto">
            <table class="w-full min-w-[850px] text-left text-sm">
              <thead class="border-b border-ink/10 font-mono text-[10px] uppercase text-ink/45"><tr><th class="py-2 pr-3">Student</th><th class="py-2 pr-3">Standard / roll</th><th class="py-2 pr-3">Batch</th><th class="py-2 pr-3">Marks</th><th class="py-2 pr-3">Percentage</th><th v-if="!isPaper(selectedExam)" class="py-2 pr-3">Accuracy</th><th v-if="!isPaper(selectedExam)" class="py-2 pr-3">Status</th><th class="py-2">{{ isPaper(selectedExam) ? "Test date" : "Submitted" }}</th></tr></thead>
              <tbody><tr v-for="attempt in examAttempts" :key="attempt.id" class="border-b border-ink/[0.06]">
                <td class="py-3 pr-3 font-semibold">{{ attempt.studentName }}</td><td class="py-3 pr-3">{{ attempt.standard }} / {{ attempt.rollNumber }}</td><td class="py-3 pr-3">{{ attempt.batch || "—" }}</td>
                <td class="py-3 pr-3">{{ attempt.marksObtained ?? "—" }} / {{ attempt.maximumMarks ?? "—" }}</td><td class="py-3 pr-3">{{ attempt.percentage == null ? "—" : `${attempt.percentage}%` }}</td><td v-if="!isPaper(selectedExam)" class="py-3 pr-3">{{ attempt.accuracy == null ? "—" : `${attempt.accuracy}%` }}</td><td v-if="!isPaper(selectedExam)" class="py-3 pr-3">{{ attempt.status }}</td><td class="py-3">{{ isPaper(selectedExam) ? shortDate(attempt.submittedAt) : dateTime(attempt.submittedAt) }}</td>
              </tr></tbody>
            </table>
          </div>
          <p v-else-if="!loadingDetails" class="mt-4 text-sm text-ink/55">No student attempts have been submitted for this exam.</p>
        </section>
        <PaperTestSheet :open="paperOpen" :institute-id="instituteId" :exam-id="paperExamId" @close="paperOpen = false" @saved="paperSaved" />
        <PortalToast :message="toast" />
  </div>
</template>
