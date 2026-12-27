<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import { BookOpenCheck, CalendarCheck, CalendarDays, Clock3, FileText, House, IndianRupee, ListChecks, Megaphone, Sparkles, Star, UserRound } from "lucide-vue-next"
import AppNav from "@/components/AppNav.vue"
import WorkspaceShell from "@/components/workspace/WorkspaceShell.vue"
import StatCard from "@/components/workspace/StatCard.vue"
import ActionTile from "@/components/workspace/ActionTile.vue"
import TodayCard from "@/components/workspace/TodayCard.vue"
import PushCard from "@/components/workspace/PushCard.vue"
import TimetablePanel from "@/components/workspace/TimetablePanel.vue"
import NoticesPanel from "@/components/workspace/NoticesPanel.vue"
import { useWorkspaceTab } from "@/components/workspace/useWorkspaceTab"
import type { NavGroup } from "@/components/workspace/types"
import BrandHeader from "@/components/workspace/BrandHeader.vue"
import { appBrand, belongsHere } from "@/lib/brand"
import LiveTests, { type LiveExam } from "@/components/workspace/LiveTests.vue"
import MyFees from "@/components/workspace/MyFees.vue"
import { platformApiUrl } from "@/lib/platformApi"
import { refreshSession, safeNextPath, SIGN_OUT_FAILED } from "@/lib/useSession"
import { forgetPushOnSignOut } from "@/lib/push"

const route = useRoute()
const router = useRouter()
// Came from Boarddeck (or Priza) to sign in? Send the student straight back once signed in.
function goToNext(): boolean {
  const next = safeNextPath(route.query.next)
  // A test is inside this app (and its institute's own address); the sibling apps are separate pages.
  if (next.startsWith("/give-exam")) void router.replace(next)
  else if (next) window.location.assign(next)
  return !!next
}

type Student = {
  id: string
  name: string
  standard: string
  batch: string | null
  academicYear: string | null
  subjects: string[]
  rollNumber: string | null
  accessCodeMasked: string
  institute: { id: string; name: string; logoUpdatedAt?: string | null; showFeesToStudents?: boolean | null }
}
type Result = {
  id: string
  attemptNumber: number
  submittedAt: string | null
  marksObtained: number | null
  maximumMarks: number | null
  percentage: number | null
  accuracy: number | null
  correctCount: number | null
  incorrectCount: number | null
  unattemptedCount: number | null
  status?: string
  exam: { id: string; title: string; subject: string; standard?: string | null; durationMinutes?: number; startsAt?: string }
}
type Performance = {
  name: string
  questionCount: number
  marksObtained: number
  maximumMarks: number
  percentage: number
  correctCount: number
  incorrectCount: number
  unattemptedCount: number
}
type Note = {
  id: string
  title: string
  description: string
  subject: string
  category: string
  standard: string
  batch: string | null
  academicYear: string | null
  pyqYear: number | null
  chapter: string | null
  tags: string[]
  fileSize: number
  allowDownload: boolean
  publishedAt: string | null
  createdAt: string
  teacher: { name: string }
  fileUrl: string
}
const groups = computed<NavGroup[]>(() => [
  { items: [{ id: "home", label: "Home", icon: House }] },
  { label: "My classes", items: [
    { id: "timetable", label: "Timetable", icon: CalendarDays }, { id: "attendance", label: "Attendance", icon: CalendarCheck },
    { id: "notices", label: "Notices", icon: Megaphone }, { id: "notes", label: "Study notes", short: "Notes", icon: FileText },
  ] },
  { label: "My tests", items: [{ id: "results", label: "My results", short: "Results", icon: ListChecks }, { id: "history", label: "Test history", icon: Clock3 }] },
  { label: "Practice", items: [{ id: "boarddeck", label: "Boarddeck", icon: BookOpenCheck, href: "/boarddeck" }, { id: "priza", label: "Priza AI tutor", icon: Sparkles, href: "/priza" }] },
  { label: "My account", items: [
    ...(student.value?.institute.showFeesToStudents === false ? [] : [{ id: "fees", label: "My fees", icon: IndianRupee }]),
    { id: "profile", label: "Profile", icon: UserRound },
  ] },
])
const student = ref<Student | null>(null)
const pages = computed(() => groups.value.flatMap((group) => group.items).filter((item) => !item.href).map((item) => item.id))
const { tab, go } = useWorkspaceTab(pages)
const accessCode = ref("")
const signedIn = ref(false)
const busy = ref(false)
const loading = ref(false)
const error = ref("")
const dashboard = ref<{
  totalTestsAttempted: number
  totalResults: number
  averageScore: number
  highestScore: number
  recentResults: Result[]
  liveExams: LiveExam[]
  upcomingExams: { id: string; title: string; subject: string; startsAt: string; endsAt: string }[]
  recentNotes: Note[]
} | null>(null)
const results = ref<Result[]>([])
const resultsCursor = ref<string | null>(null)
const history = ref<Result[]>([])
const historyCursor = ref<string | null>(null)
const upcomingExams = ref<{ id: string; title: string; subject: string; startsAt: string; endsAt: string; standard: string | null; batch: string | null }[]>([])
const liveExams = ref<LiveExam[]>([])
const notes = ref<Note[]>([])
const notesCursor = ref<string | null>(null)
const selectedResult = ref<(Result & {
  startedAt: string
  deadlineAt: string
  resultDetails: unknown
  timeSpent: unknown
  subjectPerformance: Performance[]
  sectionPerformance: Performance[]
  performanceUnavailable: boolean
}) | null>(null)
const selectedNote = ref<Note | null>(null)
const search = ref("")
const subjectFilter = ref("")
const categoryFilter = ref("")
const yearFilter = ref("")
const dateFrom = ref("")
const dateTo = ref("")

const subjects = computed(() => [...new Set([
  ...(student.value?.subjects ?? []),
  ...notes.value.map((note) => note.subject),
  ...history.value.map((attempt) => attempt.exam.subject),
])].sort())
async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(platformApiUrl(`/api/platform${path}`), {
    credentials: "same-origin",
    ...init,
  })
  const result = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

async function loadCurrentStudent() {
  try {
    // Quiet probe first: signed-out visitors get the code form without a 401 in the console.
    const session = await apiJson<{ student: { id: string; institute: { id: string } } | null }>("/session")
    if (!session.student || !belongsHere(session.student.institute.id)) return
    const result = await apiJson<{ student: Student }>("/student/me")
    student.value = result.student
    signedIn.value = true
    if (goToNext()) return
    await openTab()
  } catch (reason) {
    if (!(reason instanceof Error) || !reason.message.includes("access code")) {
      error.value = reason instanceof Error ? reason.message : String(reason)
    }
  }
}

async function verifyCode() {
  busy.value = true
  error.value = ""
  try {
    const result = await apiJson<{ student: Student }>("/student/verify-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessCode: accessCode.value }),
    })
    if (!belongsHere(result.student.institute.id)) {
      await apiJson("/student/logout", { method: "POST" })
      throw new Error(`This code is not from ${appBrand?.name}. Please check it with your institute.`)
    }
    student.value = result.student
    signedIn.value = true
    accessCode.value = ""
    void refreshSession()
    if (goToNext()) return
    await openTab()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

type AttendanceTally = { present: number; absent: number; late: number; leave: number; lectures: number; percent: number | null }
type AttendanceSummary = {
  overall: AttendanceTally
  bySubject: (AttendanceTally & { subject: string })[]
  recentAbsences: { date: string; subject: string }[]
}
const attendance = ref<AttendanceSummary | null>(null)

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })
}

async function loadDashboard() {
  if (!signedIn.value) return
  loading.value = true
  error.value = ""
  apiJson<AttendanceSummary>("/student/attendance")
    .then((summary) => { attendance.value = summary })
    .catch(() => { attendance.value = null })
  try {
    dashboard.value = await apiJson("/student/dashboard")
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function loadResults(append = false) {
  loading.value = true
  error.value = ""
  try {
    const params = new URLSearchParams({ limit: "50" })
    if (append && resultsCursor.value) params.set("cursor", resultsCursor.value)
    const result = await apiJson<{ results: Result[]; nextCursor: string | null }>(`/student/results?${params.toString()}`)
    results.value = append ? [...results.value, ...result.results] : result.results
    resultsCursor.value = result.nextCursor
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function loadHistory(append = false) {
  loading.value = true
  error.value = ""
  const params = new URLSearchParams()
  if (search.value.trim()) params.set("title", search.value.trim())
  if (subjectFilter.value) params.set("subject", subjectFilter.value)
  if (dateFrom.value) params.set("from", dateFrom.value)
  if (dateTo.value) params.set("to", `${dateTo.value}T23:59:59`)
  params.set("limit", "50")
  if (append && historyCursor.value) params.set("cursor", historyCursor.value)
  try {
    const result = await apiJson<{
      attempts: Result[]
      nextCursor: string | null
      upcomingExams: typeof upcomingExams.value
      liveExams: LiveExam[]
    }>(`/student/test-history?${params.toString()}`)
    history.value = append ? [...history.value, ...result.attempts] : result.attempts
    historyCursor.value = result.nextCursor
    upcomingExams.value = result.upcomingExams
    liveExams.value = result.liveExams
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function loadNotes(append = false) {
  loading.value = true
  error.value = ""
  const params = new URLSearchParams()
  if (search.value.trim()) params.set("search", search.value.trim())
  if (subjectFilter.value) params.set("subject", subjectFilter.value)
  if (categoryFilter.value) params.set("category", categoryFilter.value)
  if (yearFilter.value) params.set("year", yearFilter.value)
  params.set("limit", "20")
  if (append && notesCursor.value) params.set("cursor", notesCursor.value)
  try {
    const result = await apiJson<{ notes: Note[]; nextCursor: string | null }>(`/student/notes?${params.toString()}`)
    notes.value = append ? [...notes.value, ...result.notes] : result.notes
    notesCursor.value = result.nextCursor
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function openResult(result: Result) {
  error.value = ""
  try {
    const response = await apiJson<{ result: NonNullable<typeof selectedResult.value> }>(`/student/results/${encodeURIComponent(result.id)}`)
    selectedResult.value = response.result
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function openNote(note: Note) {
  error.value = ""
  try {
    const response = await apiJson<{ note: Note }>(`/student/notes/${encodeURIComponent(note.id)}`)
    selectedNote.value = response.note
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function openPdf(note: Note, download = false) {
  error.value = ""
  const previewWindow = download ? null : window.open("about:blank", "_blank")
  if (!download && !previewWindow) {
    error.value = "Your browser blocked the PDF window. Allow pop-ups for this site and try again."
    return
  }
  try {
    const query = download ? "?download=1" : ""
    const response = await fetch(platformApiUrl(`/api/platform/student/notes/${encodeURIComponent(note.id)}/file${query}`), {
      credentials: "same-origin",
    })
    if (!response.ok) {
      const result = await response.json().catch(() => null) as { error?: string } | null
      throw new Error(result?.error || `Could not open study material (${response.status}).`)
    }

    const pdf = await response.blob()
    if (!pdf.size) throw new Error("The study material file is empty.")
    const objectUrl = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }))
    if (previewWindow) {
      previewWindow.location.href = objectUrl
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
      return
    }
    const link = document.createElement("a")
    link.href = objectUrl
    if (download) link.download = `${note.title.replace(/[^a-z\d_-]+/gi, "-").replace(/^-|-$/g, "").slice(0, 80) || "study-material"}.pdf`
    document.body.append(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
  } catch (reason) {
    previewWindow?.close()
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function openTab() {
  error.value = ""
  selectedResult.value = null
  selectedNote.value = null
  search.value = ""
  subjectFilter.value = ""
  categoryFilter.value = ""
  yearFilter.value = ""
  dateFrom.value = ""
  dateTo.value = ""
  if (tab.value === "home" || tab.value === "attendance") await loadDashboard()
  if (tab.value === "results") await loadResults()
  if (tab.value === "history") await loadHistory()
  if (tab.value === "notes") await loadNotes()
}
watch(tab, () => { if (signedIn.value) void openTab() })

async function openFromHome(result: Result) {
  await go("results")
  await openResult(result)
}

async function logout() {
  await forgetPushOnSignOut("student")
  try {
    await apiJson("/student/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
  } catch {
    error.value = SIGN_OUT_FAILED
    return
  }
  signedIn.value = false
  student.value = null
  dashboard.value = null
  results.value = []
  resultsCursor.value = null
  history.value = []
  historyCursor.value = null
  upcomingExams.value = []
  liveExams.value = []
  notes.value = []
  notesCursor.value = null
  selectedNote.value = null
  selectedResult.value = null
  accessCode.value = ""
  attendance.value = null
  void go("home")
  void refreshSession()
}

/** A paper test has marks only: no answer counts, duration or time of day. */
function isPaper(result: Result): boolean {
  return (result.status ?? "SUBMITTED") === "SUBMITTED" && result.correctCount == null
}

function resultDate(result: Result): string {
  return isPaper(result) && result.submittedAt ? new Date(result.submittedAt).toLocaleDateString(undefined, { timeZone: "UTC" }) : dateTime(result.submittedAt || result.exam.startsAt)
}

function dateTime(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : "—"
}

function fileSize(value: number): string {
  return `${Math.max(1, Math.round(value / 1024))} KB`
}

function resultItems(value: unknown): { questionNumber: number; attempted: boolean; correct: boolean; marksAwarded: number; timeSpentSeconds: number }[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is { questionNumber: number; attempted: boolean; correct: boolean; marksAwarded: number; timeSpentSeconds: number } =>
    !!item && typeof item === "object" &&
    typeof item.questionNumber === "number" &&
    typeof item.attempted === "boolean" &&
    typeof item.correct === "boolean" &&
    typeof item.marksAwarded === "number" &&
    typeof item.timeSpentSeconds === "number",
  )
}

onMounted(loadCurrentStudent)
</script>

<template>
  <div v-if="!signedIn || !student" class="min-h-screen overflow-x-hidden pb-16 text-ink" :class="appBrand ? 'bg-paper' : 'paper-page pt-24 sm:pt-28'">
    <BrandHeader v-if="appBrand" back />
    <AppNav v-else />
    <main class="mx-auto max-w-6xl px-4 sm:px-5">
      <header v-if="!appBrand" class="mx-auto max-w-xl">
        <h1 class="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Student portal</h1>
        <p class="mt-2 text-sm leading-relaxed text-ink/65">Your timetable, results, attendance and notes. Sign in with the private code from your institute.</p>
      </header>
      <form class="mx-auto mt-8 max-w-xl rounded-2xl bg-white p-5 shadow-[0_14px_40px_-24px_rgba(27,30,60,0.3)] ring-1 ring-ink/[0.07] sm:p-7" @submit.prevent="verifyCode">
        
        <h2 class="mt-4 font-display text-2xl font-bold">Welcome back</h2>
        <p class="mt-2 text-sm leading-relaxed text-ink/55">Enter your Student Access Code to open your private dashboard. You’ll stay signed in securely on this device.</p>
        <label for="student-access-code" class="mt-5 block text-sm font-bold">Student Access Code</label>
        <input id="student-access-code" v-model.trim="accessCode" required maxlength="100" autocomplete="one-time-code" placeholder="EX-…" class="mt-2 min-h-12 w-full rounded-xl border border-ink/15 bg-paper px-4 font-mono text-sm uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-pen/40" />
        <button :disabled="busy || !accessCode" class="mt-3 min-h-12 w-full rounded-xl bg-pen px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-pen/90 disabled:opacity-50">{{ busy ? "Checking your code…" : "Continue to dashboard" }}</button>
        <p class="mt-3 text-xs text-ink/45">Your code is private. Never share it in a public place.</p>
      </form>


      <p v-if="error" class="mx-auto mt-5 max-w-xl rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>
      <p v-if="appBrand" class="mt-8 text-center text-xs text-ink/60">Powered by Examnix</p>
    </main>
  </div>
  <WorkspaceShell v-else :groups="groups" :active="tab" :primary="['home', 'timetable', 'results', 'notes']" portal="Student portal" :person="student.name" :place="student.institute.name" :institute-id="student.institute.id" @select="go($event)" @sign-out="logout">
      <p v-if="error" class="mt-5 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>

        <template v-if="tab === 'home'">
          <div class="mt-6 flex items-center gap-3">
            <img v-if="student.institute.logoUpdatedAt" :src="platformApiUrl(`/api/platform/public/institute-logo/${student.institute.id}?v=${new Date(student.institute.logoUpdatedAt).getTime()}`)" alt="" class="h-12 w-12 shrink-0 rounded-2xl object-contain ring-1 ring-ink/10" />
            <div class="min-w-0"><h1 class="break-words font-display text-2xl font-bold">Hello, {{ student.name.split(" ")[0] }}</h1><p class="text-sm text-ink/70">Class {{ student.standard }}<template v-if="student.batch"> · {{ student.batch }}</template> · Roll {{ student.rollNumber || "—" }}</p></div>
          </div>
          <div v-if="loading && !dashboard" class="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4"><div v-for="n in 4" :key="n" class="h-28 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" /></div>
          <template v-else-if="dashboard">
            <LiveTests :exams="dashboard.liveExams" />
            <div class="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Attendance" :value="attendance?.overall.percent != null ? `${attendance.overall.percent}%` : null" :note="attendance?.overall.lectures ? `${attendance.overall.lectures} lectures` : 'Not marked yet'" :alert="(attendance?.overall.percent ?? 100) < 75" :icon="CalendarCheck" tone="green" @open="go('attendance')" />
              <StatCard label="Average score" :value="`${dashboard.averageScore}%`" :note="`${dashboard.totalResults} results`" :icon="ListChecks" tone="blue" @open="go('results')" />
              <StatCard label="Best score" :value="`${dashboard.highestScore}%`" note="Your highest so far" :icon="Star" tone="yellow" @open="go('results')" />
              <StatCard label="Tests taken" :value="dashboard.totalTestsAttempted" :note="`${dashboard.upcomingExams.length} coming up`" :icon="Clock3" tone="pink" @open="go('history')" />
            </div>
            <div class="mt-6 grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-6">
              <ActionTile label="Timetable" :icon="CalendarDays" @open="go('timetable')" />
              <ActionTile label="Study notes" :icon="FileText" @open="go('notes')" />
              <ActionTile label="My results" :icon="ListChecks" @open="go('results')" />
              <ActionTile label="Notices" :icon="Megaphone" @open="go('notices')" />
              <ActionTile label="PYQs & mocks" :icon="BookOpenCheck" href="/boarddeck" />
              <ActionTile label="Ask Priza AI" :icon="Sparkles" href="/priza" />
            </div>
            <PushCard :owner="{ kind: 'student' }" about="Notices and cancelled lectures pop up right away." />
            <TodayCard :institute-id="null" hide-class @open="go($event)" />
            <div class="mt-5 grid gap-4 lg:grid-cols-[1.3fr_0.7fr]">
              <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
                <div class="flex items-center justify-between gap-3"><h2 class="font-display text-xl font-bold">Recent results</h2><button class="text-sm font-bold text-pen" @click="go('results')">All results →</button></div>
                <div v-if="dashboard.recentResults.length" class="mt-3 divide-y divide-ink/[0.07]">
                  <button v-for="result in dashboard.recentResults" :key="result.id" class="flex w-full items-center justify-between gap-3 py-3 text-left" @click="openFromHome(result)">
                    <span class="min-w-0"><b class="block truncate">{{ result.exam.title }}</b><small class="text-ink/50">{{ result.exam.subject }} · {{ resultDate(result) }}</small></span>
                    <span class="shrink-0 text-right"><b class="block tabular-nums">{{ result.percentage ?? 0 }}%</b><small class="text-ink/50">{{ result.marksObtained ?? 0 }} / {{ result.maximumMarks ?? 0 }}</small></span>
                  </button>
                  <div class="mt-4 flex h-24 items-end gap-2" role="img" aria-label="Recent test score percentages">
                    <div v-for="result in dashboard.recentResults" :key="`score-${result.id}`" class="flex-1 rounded-t bg-pen/70" :title="`${result.exam.title}: ${result.percentage ?? 0}%`" :style="{ height: `${Math.min(100, Math.max(4, result.percentage ?? 0))}%` }" aria-hidden="true" />
                  </div>
                </div>
                <p v-else class="mt-3 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-5 text-center text-sm text-ink/55">Your submitted test results will appear here.</p>
              </section>
              <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
                <h2 class="font-display text-xl font-bold">Upcoming tests</h2>
                <div v-if="dashboard.upcomingExams.length" class="mt-3 divide-y divide-ink/[0.07]">
                  <article v-for="exam in dashboard.upcomingExams" :key="exam.id" class="py-3"><b class="block">{{ exam.title }}</b><small class="text-ink/50">{{ exam.subject }} · {{ dateTime(exam.startsAt) }}</small></article>
                </div>
                <p v-else class="mt-3 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-5 text-center text-sm text-ink/55">No upcoming tests have been scheduled for your class.</p>
              </section>
            </div>
            <section class="mt-4 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
              <div class="flex items-center justify-between gap-3"><h2 class="font-display text-xl font-bold">Recently uploaded notes</h2><button class="text-sm font-bold text-pen" @click="go('notes')">Browse notes →</button></div>
              <div v-if="dashboard.recentNotes.length" class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <button v-for="note in dashboard.recentNotes" :key="note.id" class="rounded-xl border border-ink/[0.08] bg-paper/60 p-3 text-left hover:border-pen/30" @click="openPdf(note)">
                  <span class="font-mono text-[10px] uppercase tracking-wide text-pen">{{ note.category }} · {{ note.subject }}</span><b class="mt-1 block line-clamp-2">{{ note.title }}</b><small class="mt-1 block text-ink/50">{{ note.teacher.name }} · {{ dateTime(note.publishedAt) }}</small>
                </button>
              </div>
              <p v-else class="mt-3 text-sm text-ink/50">Published class materials will show here.</p>
            </section>
          </template>
        </template>
        <TimetablePanel v-else-if="tab === 'timetable'" :institute-id="null" hide-class />
        <NoticesPanel v-else-if="tab === 'notices'" :institute-id="null" />
        <MyFees v-else-if="tab === 'fees'" />
        <template v-else-if="tab === 'attendance'">
            <section v-if="attendance && attendance.overall.lectures" class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="my-attendance">
              <div class="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id="my-attendance" class="font-display text-xl font-bold">My attendance</h2>
                  <p class="text-xs text-ink/50">{{ attendance.overall.lectures }} lectures · {{ attendance.overall.absent }} absent<template v-if="attendance.overall.late"> · {{ attendance.overall.late }} late</template></p>
                </div>
                <p class="font-display text-4xl font-extrabold tabular-nums" :class="(attendance.overall.percent ?? 100) < 75 ? 'text-redmargin' : 'text-correct'">{{ attendance.overall.percent ?? "—" }}<span class="text-lg">%</span></p>
              </div>
              <p v-if="(attendance.overall.percent ?? 100) < 75" class="mt-2 rounded-xl bg-redmargin/10 p-3 text-sm text-redmargin">Your attendance is below 75%. Try not to miss any more lectures.</p>
              <div class="mt-4 space-y-2.5">
                <div v-for="item in attendance.bySubject" :key="item.subject">
                  <div class="flex justify-between text-sm"><span class="font-semibold">{{ item.subject }}</span><span class="tabular-nums text-ink/60">{{ item.percent ?? "—" }}%</span></div>
                  <div class="mt-1 h-2 overflow-hidden rounded-full bg-ink/[0.07]"><div class="h-full rounded-full" :class="(item.percent ?? 100) < 75 ? 'bg-redmargin' : 'bg-correct'" :style="{ width: `${item.percent ?? 0}%` }" /></div>
                </div>
              </div>
              <p v-if="attendance.recentAbsences.length" class="mt-4 text-xs text-ink/55">Recent absences: {{ attendance.recentAbsences.slice(0, 5).map((item) => `${shortDay(item.date)} (${item.subject})`).join(", ") }}</p>
            </section>
            <p v-else-if="!loading" class="mt-6 rounded-2xl bg-white p-8 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">Your attendance will show here once your teachers start marking it.</p>
        </template>
        <section v-else-if="tab === 'results'" class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-2xl font-bold">My results</h2>
          <p class="mt-1 text-sm text-ink/55">Only your submitted results are shown. Answer keys are not exposed in the student portal.</p>
          <div v-if="selectedResult" class="mt-4 rounded-xl border border-pen/15 bg-paper/60 p-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div><p class="font-mono text-[10px] uppercase tracking-wider text-pen">Result details</p><h3 class="font-display text-xl font-bold">{{ selectedResult.exam.title }}</h3><p class="text-sm text-ink/50">{{ selectedResult.exam.subject }} · {{ resultDate(selectedResult) }}</p></div>
              <button class="text-sm font-bold text-ink/50 underline" @click="selectedResult = null">Close</button>
            </div>
            <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div class="rounded-lg bg-white p-3"><small class="text-ink/50">Score</small><b class="mt-1 block">{{ selectedResult.marksObtained ?? 0 }} / {{ selectedResult.maximumMarks ?? 0 }}</b></div>
              <div class="rounded-lg bg-white p-3"><small class="text-ink/50">Percentage</small><b class="mt-1 block">{{ selectedResult.percentage ?? 0 }}%</b></div>
              <div v-if="!isPaper(selectedResult)" class="rounded-lg bg-white p-3"><small class="text-ink/50">Duration</small><b class="mt-1 block">{{ selectedResult.exam.durationMinutes }} min</b></div>
              <div v-if="!isPaper(selectedResult)" class="rounded-lg bg-white p-3"><small class="text-ink/50">Attempt</small><b class="mt-1 block">#{{ selectedResult.attemptNumber }}</b></div>
            </div>
            <p v-if="isPaper(selectedResult)" class="mt-3 text-sm text-ink/60">This test was written on paper, so only the marks are shown.</p>
            <template v-else>
            <p class="mt-3 text-sm text-ink/60">{{ selectedResult.correctCount ?? 0 }} correct · {{ selectedResult.incorrectCount ?? 0 }} incorrect · {{ selectedResult.unattemptedCount ?? 0 }} unattempted · {{ selectedResult.accuracy ?? 0 }}% accuracy</p>
            <section v-if="selectedResult.subjectPerformance.length" class="mt-5">
              <h4 class="font-display font-bold">Subject-wise performance</h4>
              <div class="mt-2 grid gap-2 sm:grid-cols-2">
                <article v-for="performance in selectedResult.subjectPerformance" :key="performance.name" class="rounded-lg bg-white p-3">
                  <div class="flex items-center justify-between gap-2 text-sm"><b>{{ performance.name }}</b><span>{{ performance.marksObtained }} / {{ performance.maximumMarks }} · {{ performance.percentage }}%</span></div>
                  <div class="mt-2 h-2 overflow-hidden rounded-full bg-paper" role="meter" :aria-valuemin="0" :aria-valuemax="100" :aria-valuenow="Math.min(100, Math.max(0, performance.percentage))" :aria-label="`${performance.name} score`"><div class="h-full rounded-full bg-pen" :style="{ width: `${Math.min(100, Math.max(0, performance.percentage))}%` }" /></div>
                  <small class="mt-1 block text-ink/50">{{ performance.correctCount }} correct · {{ performance.incorrectCount }} incorrect · {{ performance.unattemptedCount }} unanswered</small>
                </article>
              </div>
            </section>
            <p v-if="selectedResult.performanceUnavailable" class="mt-3 text-sm text-ink/50">Subject and section breakdown is unavailable for this paper; your overall result remains available.</p>
            <section v-if="selectedResult.sectionPerformance.length" class="mt-5">
              <h4 class="font-display font-bold">Section-wise performance</h4>
              <div class="mt-2 grid gap-2 sm:grid-cols-2">
                <article v-for="performance in selectedResult.sectionPerformance" :key="performance.name" class="rounded-lg bg-white p-3">
                  <div class="flex items-center justify-between gap-2 text-sm"><b>{{ performance.name }}</b><span>{{ performance.marksObtained }} / {{ performance.maximumMarks }} · {{ performance.percentage }}%</span></div>
                  <div class="mt-2 h-2 overflow-hidden rounded-full bg-paper" role="meter" :aria-valuemin="0" :aria-valuemax="100" :aria-valuenow="Math.min(100, Math.max(0, performance.percentage))" :aria-label="`${performance.name} score`"><div class="h-full rounded-full bg-hlyellow" :style="{ width: `${Math.min(100, Math.max(0, performance.percentage))}%` }" /></div>
                  <small class="mt-1 block text-ink/50">{{ performance.correctCount }} correct · {{ performance.incorrectCount }} incorrect · {{ performance.unattemptedCount }} unanswered</small>
                </article>
              </div>
            </section>
            <p v-else-if="!selectedResult.performanceUnavailable" class="mt-5 text-sm text-ink/50">Section breakdown is not available for this paper.</p>
            <h4 class="mt-5 font-display font-bold">Question review</h4>
            <div class="mt-2 grid gap-2 sm:grid-cols-2">
              <div v-for="question in resultItems(selectedResult.resultDetails)" :key="question.questionNumber" class="flex items-center justify-between rounded-lg bg-white p-3 text-sm">
                <span>Question {{ question.questionNumber }}</span><span class="font-semibold" :class="!question.attempted ? 'text-ink/45' : question.correct ? 'text-correct' : 'text-redmargin'">{{ !question.attempted ? "Unanswered" : question.correct ? "Correct" : "Incorrect" }} · {{ question.marksAwarded }} marks</span>
              </div>
            </div>
            <p v-if="!resultItems(selectedResult.resultDetails).length" class="mt-2 text-sm text-ink/50">Question-level review is not available for this result.</p>
            </template>
          </div>
          <div v-else-if="results.length" class="mt-3 divide-y divide-ink/[0.07]">
            <button v-for="result in results" :key="result.id" class="flex w-full flex-wrap items-center justify-between gap-2 py-4 text-left" @click="openResult(result)">
              <span class="min-w-0"><b class="block break-words">{{ result.exam.title }}</b><small class="text-ink/50">{{ result.exam.subject }} · {{ resultDate(result) }} · {{ isPaper(result) ? "Paper test" : `Attempt ${result.attemptNumber}` }}</small></span>
              <span class="shrink-0 text-right"><b class="block">{{ result.percentage ?? 0 }}%</b><small class="text-ink/50">{{ result.marksObtained ?? 0 }} / {{ result.maximumMarks ?? 0 }} marks</small></span>
            </button>
          </div>
          <p v-else-if="!loading" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-6 text-center text-sm text-ink/55">No published results are available yet.</p>
          <button v-if="resultsCursor && !selectedResult" :disabled="loading" class="mt-4 min-h-10 rounded-lg border border-ink/15 px-4 text-sm font-bold disabled:opacity-50" @click="loadResults(true)">{{ loading ? "Loading…" : "Load more results" }}</button>
        </section>

        <section v-else-if="tab === 'history'" class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <LiveTests :exams="liveExams" class="mb-6 !mt-0" />
          <h2 class="font-display text-2xl font-bold">Test history</h2>
          <div class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input v-model.trim="search" placeholder="Search test name" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <select v-model="subjectFilter" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All subjects</option><option v-for="subject in subjects" :key="subject">{{ subject }}</option></select>
            <input v-model="dateFrom" type="date" aria-label="From date" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model="dateTo" type="date" aria-label="To date" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <button class="min-h-10 rounded-lg bg-pen px-4 text-sm font-bold text-white sm:col-span-2 lg:col-span-1" @click="loadHistory(false)">Apply filters</button>
          </div>
          <div v-if="history.length" class="mt-4 divide-y divide-ink/[0.07]">
            <article v-for="attempt in history" :key="attempt.id" class="flex flex-wrap items-center justify-between gap-2 py-3">
              <span class="min-w-0"><b class="block">{{ attempt.exam.title }}</b><small class="text-ink/50">{{ attempt.exam.subject }} · {{ resultDate(attempt) }} · {{ isPaper(attempt) ? "Paper test" : attempt.status }}</small></span>
              <span class="font-bold">{{ attempt.percentage == null ? "Result pending" : `${attempt.percentage}%` }}</span>
            </article>
          </div>
          <p v-else-if="!loading" class="mt-4 text-sm text-ink/50">No tests match your filters.</p>
          <button v-if="historyCursor" :disabled="loading" class="mt-4 min-h-10 rounded-lg border border-ink/15 px-4 text-sm font-bold disabled:opacity-50" @click="loadHistory(true)">{{ loading ? "Loading…" : "Load more history" }}</button>
          <h3 class="mt-6 font-display text-lg font-bold">Upcoming tests</h3>
          <div v-if="upcomingExams.length" class="mt-2 divide-y divide-ink/[0.07]">
            <article v-for="exam in upcomingExams" :key="exam.id" class="flex flex-wrap items-center justify-between gap-2 py-3">
              <span><b class="block">{{ exam.title }}</b><small class="text-ink/50">{{ exam.subject }} · {{ exam.standard || student?.standard }}<span v-if="exam.batch"> · {{ exam.batch }}</span></small></span>
              <span class="text-sm text-ink/55">{{ dateTime(exam.startsAt) }}</span>
            </article>
          </div>
          <p v-else class="mt-2 text-sm text-ink/55">No upcoming tests have been scheduled for your class.</p>
        </section>

        <section v-else-if="tab === 'notes'" class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-2xl font-bold">Study materials</h2>
          <p class="mt-1 text-sm text-ink/55">Materials are limited to your institute, class, academic year and batch.</p>
          <div class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input v-model.trim="search" placeholder="Search notes" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <select v-model="subjectFilter" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All subjects</option><option v-for="subject in subjects" :key="subject">{{ subject }}</option></select>
            <select v-model="categoryFilter" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All categories</option><option v-for="category in ['Class Notes', 'DPP', 'Assignments', 'PYQs', 'Important Questions', 'Formula Sheets', 'Revision Notes', 'Practice Questions', 'Practice Papers', 'Mock Tests', 'Other']" :key="category">{{ category }}</option></select>
            <input v-model.trim="yearFilter" type="number" min="1900" max="2200" placeholder="PYQ year" aria-label="PYQ year" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <button class="min-h-10 rounded-lg bg-pen px-4 text-sm font-bold text-white" @click="loadNotes(false)">Apply filters</button>
          </div>
          <div v-if="selectedNote" class="mt-4 rounded-xl border border-pen/15 bg-paper/60 p-4">
            <div class="flex flex-wrap items-start justify-between gap-3"><div><p class="font-mono text-[10px] uppercase tracking-wide text-pen">{{ selectedNote.category }} · {{ selectedNote.subject }}</p><h3 class="font-display text-xl font-bold">{{ selectedNote.title }}</h3></div><button class="text-sm font-bold text-ink/50 underline" @click="selectedNote = null">Close</button></div>
            <p class="mt-2 whitespace-pre-wrap text-sm text-ink/65">{{ selectedNote.description }}</p>
            <p class="mt-2 text-xs text-ink/50">{{ selectedNote.teacher.name }} · {{ dateTime(selectedNote.publishedAt) }} · {{ fileSize(selectedNote.fileSize) }}</p>
            <div class="mt-3 flex flex-wrap gap-2"><button class="min-h-10 rounded-lg bg-pen px-4 text-sm font-bold text-white" @click="openPdf(selectedNote)">View PDF</button><button v-if="selectedNote.allowDownload" class="min-h-10 rounded-lg border border-ink/15 px-4 text-sm font-bold" @click="openPdf(selectedNote, true)">Download</button></div>
          </div>
          <div v-if="notes.length" class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <article v-for="note in notes" :key="note.id" class="flex min-h-48 flex-col rounded-xl border border-ink/[0.08] bg-paper/40 p-4">
              <p class="font-mono text-[10px] uppercase tracking-wide text-pen">{{ note.category }} · {{ note.subject }}</p>
              <h3 class="mt-1 font-display text-lg font-bold">{{ note.title }}</h3>
              <p class="mt-1 line-clamp-2 text-sm text-ink/55">{{ note.description }}</p>
              <p class="mt-auto pt-3 text-xs text-ink/50">{{ note.teacher.name }} · {{ dateTime(note.publishedAt) }}<span v-if="note.pyqYear"> · {{ note.pyqYear }}</span></p>
              <div class="mt-3 flex gap-2"><button class="min-h-[44px] flex-1 rounded-lg bg-pen px-3 text-xs font-bold text-white" @click="openNote(note)">Details</button><button class="min-h-[44px] flex-1 rounded-lg border border-ink/15 px-3 text-xs font-bold" @click="openPdf(note)">View PDF</button></div>
            </article>
          </div>
          <p v-else-if="!loading" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-6 text-center text-sm text-ink/55">No published notes are available for this class and academic year yet.</p>
          <button v-if="notesCursor" :disabled="loading" class="mt-4 min-h-10 rounded-lg border border-ink/15 px-4 text-sm font-bold disabled:opacity-50" @click="loadNotes(true)">{{ loading ? "Loading…" : "Load more notes" }}</button>
        </section>

        <section v-else-if="tab === 'profile'" class="mt-5 max-w-2xl rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07] sm:p-7">
          <h2 class="font-display text-2xl font-bold">My profile</h2>
          <dl class="mt-4 divide-y divide-ink/[0.07]">
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Student</dt><dd class="text-right text-sm font-bold">{{ student.name }}</dd></div>
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Institute</dt><dd class="text-right text-sm font-bold">{{ student.institute.name }}</dd></div>
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Standard / class</dt><dd class="text-right text-sm font-bold">{{ student.standard }}</dd></div>
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Batch / division</dt><dd class="text-right text-sm font-bold">{{ student.batch || "—" }}</dd></div>
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Academic year</dt><dd class="text-right text-sm font-bold">{{ student.academicYear || "—" }}</dd></div>
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Subjects</dt><dd class="text-right text-sm font-bold">{{ student.subjects.length ? student.subjects.join(", ") : "All class subjects" }}</dd></div>
            <div class="flex justify-between gap-4 py-3"><dt class="text-sm text-ink/50">Access code</dt><dd class="font-mono text-right text-sm font-bold">{{ student.accessCodeMasked }}</dd></div>
          </dl>
          <p class="mt-4 rounded-xl bg-paper p-3 text-xs leading-relaxed text-ink/55">Keep your Student Access Code private. Contact your institute admin if your code is lost or needs to be revoked.</p>
        </section>
  </WorkspaceShell>
</template>
