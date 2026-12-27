<script setup lang="ts">
import { ref } from "vue"
import AppNav from "@/components/AppNav.vue"
import { platformApiUrl } from "@/lib/platformApi"

type StudentResult = {
  id: string
  attemptNumber: number
  submittedAt: string
  marksObtained: number | null
  maximumMarks: number | null
  percentage: number | null
  accuracy: number | null
  correctCount: number | null
  incorrectCount: number | null
  unattemptedCount: number | null
  exam: { id: string; title: string; subject: string }
}
type StudentHistory = {
  name: string
  standard: string
  batch: string | null
  rollNumber: string | null
  points: number
  leaderboardRank: number | null
  leaderboardSize: number
  pointsToNextRank: number
  leaderboard: { rank: number; name: string; points: number; completedExams: number }[]
  totalExamsAttempted: number
  totalAttempts: number
  averagePercentage: number
  averageMarks: number
  highestMarks: number
  latestMarks: number | null
  highestPercentage: number
  subjectPerformance: { subject: string; attempts: number; averageMarks: number; averagePercentage: number }[]
  attempts: StudentResult[]
}

const accessCode = ref("")
const history = ref<StudentHistory | null>(null)
const busy = ref(false)
const error = ref("")

async function loadHistory() {
  busy.value = true
  error.value = ""
  history.value = null
  try {
    const response = await fetch(platformApiUrl("/api/platform/public/student-history"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ accessCode: accessCode.value }),
    })
    const result = await response.json() as { student?: StudentHistory; error?: string }
    if (!response.ok) throw new Error(result.error || `Could not load student history (${response.status}).`)
    if (!result.student) throw new Error("The result service returned an incomplete student history.")
    history.value = result.student
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

/** A paper test has marks only: no answer counts and no time of day. */
const isPaper = (result: StudentResult) => result.correctCount == null
function resultDate(result: StudentResult): string {
  return isPaper(result) ? new Date(result.submittedAt).toLocaleDateString(undefined, { timeZone: "UTC" }) : new Date(result.submittedAt).toLocaleString()
}
</script>

<template>
  <div class="paper-page min-h-screen overflow-x-hidden pb-16 pt-24 text-ink sm:pt-28">
    <AppNav />
    <main class="mx-auto max-w-4xl px-4 sm:px-5">
      <header>
        <p class="font-mono text-[11px] uppercase tracking-[0.25em] text-pen">Student performance</p>
        <h1 class="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Your progress, at a glance <span class="paper-sticker ml-1 text-2xl" aria-hidden="true">📈</span></h1>
        <p class="mt-3 max-w-2xl text-sm leading-relaxed text-ink/60">Enter the private access code issued by your institute to see your submitted results, XP and class leaderboard. Keep this code private; anyone with it can view this profile's history.</p>
      </header>

      <form class="mt-6 flex flex-col gap-3 rounded-2xl bg-white/95 p-4 shadow-[0_14px_40px_-24px_rgba(27,30,60,0.3)] ring-1 ring-ink/[0.07] sm:flex-row sm:p-5" @submit.prevent="loadHistory">
        <label class="sr-only" for="student-access-code">Student access code</label>
        <input id="student-access-code" v-model.trim="accessCode" required maxlength="100" autocomplete="off" placeholder="EX-…" class="min-h-[46px] flex-1 rounded-lg border border-ink/15 bg-paper px-3 font-mono text-sm uppercase focus:outline-none focus:ring-2 focus:ring-pen/40" />
        <button :disabled="busy || !accessCode" class="min-h-[46px] rounded-lg bg-pen px-5 py-2 text-sm font-bold text-white transition-colors hover:bg-pen/90 disabled:opacity-50 sm:shrink-0">{{ busy ? "Loading…" : "View my results" }}</button>
      </form>

      <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>
      <template v-if="history">
        <div class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <article class="min-w-0 rounded-xl bg-white p-3 ring-1 ring-ink/[0.07] sm:p-4"><span class="block text-xs leading-snug text-ink/55">Exams attempted</span><strong class="mt-1 block font-display text-xl tabular-nums sm:text-2xl">{{ history.totalExamsAttempted }}</strong></article>
          <article class="min-w-0 rounded-xl bg-white p-3 ring-1 ring-ink/[0.07] sm:p-4"><span class="block text-xs leading-snug text-ink/55">Average marks</span><strong class="mt-1 block font-display text-xl tabular-nums sm:text-2xl">{{ history.averageMarks }}</strong></article>
          <article class="min-w-0 rounded-xl bg-white p-3 ring-1 ring-ink/[0.07] sm:p-4"><span class="block text-xs leading-snug text-ink/55">Highest marks</span><strong class="mt-1 block font-display text-xl tabular-nums sm:text-2xl">{{ history.highestMarks }}</strong></article>
          <article class="min-w-0 rounded-xl bg-white p-3 ring-1 ring-ink/[0.07] sm:p-4"><span class="block text-xs leading-snug text-ink/55">Latest marks</span><strong class="mt-1 block font-display text-xl tabular-nums sm:text-2xl">{{ history.latestMarks ?? "—" }}</strong></article>
          <article class="col-span-2 min-w-0 rounded-xl bg-hlyellow/25 p-3 ring-1 ring-hlyellow/50 sm:col-span-1 sm:p-4"><span class="block text-xs leading-snug text-ink/65">Average percentage</span><strong class="mt-1 block font-display text-xl tabular-nums sm:text-2xl">{{ history.averagePercentage }}%</strong></article>
        </div>
        <section class="mt-6 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07] sm:p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Student profile</p>
              <h2 class="mt-1 break-words font-display text-2xl font-bold">{{ history.name }}</h2>
              <p class="text-sm leading-relaxed text-ink/55">{{ history.standard }} · {{ history.batch || "No batch" }} · Roll {{ history.rollNumber || "—" }}</p>
            </div>
            <button class="min-h-10 text-left text-xs font-bold text-ink/55 underline underline-offset-2" @click="history = null; accessCode = ''">Clear private results</button>
          </div>
          <p class="mt-2 text-xs text-ink/50">{{ history.totalAttempts }} submitted attempts · Best percentage {{ history.highestPercentage }}%</p>
        </section>

        <section class="mt-5 rounded-2xl border border-hlyellow/60 bg-hlyellow/15 p-4 shadow-sm ring-1 ring-ink/[0.05] sm:p-5">
          <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:items-start">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/50">🏆 Your game points</p>
              <p class="mt-1 font-display text-4xl font-extrabold tabular-nums text-pen">{{ history.points }} <span class="text-xl">XP</span></p>
              <p v-if="history.leaderboardRank" class="mt-1 text-sm font-semibold">Rank #{{ history.leaderboardRank }} of {{ history.leaderboardSize }} in your group</p>
              <p v-else class="mt-1 text-sm text-ink/60">Submit an institute exam to earn your first points.</p>
              <p v-if="history.leaderboardRank === 1" class="mt-2 text-sm font-bold text-correct">You're at the top — keep it up!</p>
              <p v-else-if="history.pointsToNextRank > 0" class="mt-2 text-sm text-ink/60">{{ history.pointsToNextRank }} more XP to pass the next rank.</p>
              <p class="mt-3 text-xs leading-relaxed text-ink/50">Earn 10 XP for each exam completed once, plus 1 XP per correct answer on your best attempt. A paper test gives 1 XP for every 5% scored instead. Retries can improve your best score. Other students appear as Learner #rank.</p>
            </div>
            <div>
              <h2 class="font-display text-lg font-bold">Class leaderboard</h2>
              <div v-if="history.leaderboard.length" class="mt-2 divide-y divide-ink/[0.07] rounded-xl bg-white/80 px-3">
                <div v-for="(entry, index) in history.leaderboard" :key="index" class="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span class="min-w-0 truncate"><b class="mr-2 text-ink/45">#{{ entry.rank }}</b>{{ entry.name }}<span class="ml-1 text-xs text-ink/45">· {{ entry.completedExams }} exams</span></span>
                  <b class="shrink-0 tabular-nums text-pen">{{ entry.points }} XP</b>
                </div>
              </div>
              <p v-else class="mt-2 rounded-xl bg-white/80 p-3 text-sm text-ink/55">No completed exams have been ranked yet.</p>
            </div>
          </div>
        </section>

        <section class="mt-5 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-xl font-bold sm:text-2xl">Subject-wise performance</h2>
          <div v-if="history.subjectPerformance.length" class="mt-3 overflow-x-auto">
            <table class="w-full min-w-[380px] text-left text-sm">
              <thead class="border-b border-ink/10 font-mono text-[10px] uppercase text-ink/45"><tr><th class="py-2 pr-3">Subject</th><th class="py-2 pr-3">Attempts</th><th class="py-2 pr-3">Average marks</th><th class="py-2">Average %</th></tr></thead>
              <tbody><tr v-for="subject in history.subjectPerformance" :key="subject.subject" class="border-b border-ink/[0.05]"><td class="py-2 pr-3 font-semibold">{{ subject.subject }}</td><td class="py-2 pr-3">{{ subject.attempts }}</td><td class="py-2 pr-3">{{ subject.averageMarks }}</td><td class="py-2">{{ subject.averagePercentage }}%</td></tr></tbody>
            </table>
          </div>
          <p v-else class="mt-3 text-sm text-ink/55">No subject results yet.</p>
        </section>

        <section class="mt-5 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-xl font-bold sm:text-2xl">Submitted results</h2>
          <div v-if="history.attempts.length" class="mt-3 divide-y divide-ink/[0.07]">
            <article v-for="result in history.attempts" :key="result.id" class="flex flex-col items-start justify-between gap-2 py-4 sm:flex-row sm:items-center sm:gap-3">
              <div class="min-w-0">
                <h3 class="break-words font-display text-lg font-bold">{{ result.exam.title }}</h3>
                <p class="text-xs leading-relaxed text-ink/55">{{ result.exam.subject }} · {{ isPaper(result) ? "Paper test" : `Attempt ${result.attemptNumber}` }} · {{ resultDate(result) }}</p>
              </div>
              <div class="min-w-0 text-left sm:text-right">
                <p class="font-display text-lg font-bold tabular-nums">{{ result.marksObtained }} / {{ result.maximumMarks }} <span class="text-sm text-ink/55">({{ result.percentage }}%)</span></p>
                <p v-if="!isPaper(result)" class="text-xs leading-relaxed text-ink/55">{{ result.correctCount }} correct · {{ result.incorrectCount }} incorrect · {{ result.unattemptedCount }} unattempted · {{ result.accuracy }}% accuracy</p>
              </div>
            </article>
          </div>
          <p v-else class="mt-3 rounded-lg bg-paper p-4 text-sm text-ink/55">No results have been submitted to this institute profile yet.</p>
        </section>
      </template>
    </main>
  </div>
</template>
