<script setup lang="ts">
import { ref, watch } from "vue"
import { errorText, instituteApi } from "./api"

const props = defineProps<{ instituteId: string }>()

type LeaderboardEntry = {
  id: string
  name: string
  standard: string
  batch: string | null
  points: number
  completedExams: number
  correctAnswers: number
  rank: number
}

const leaderboard = ref<LeaderboardEntry[]>([])
const leaderboardTotal = ref(0)
const loadingLeaderboard = ref(false)
const error = ref("")

async function loadLeaderboard() {
  loadingLeaderboard.value = true
  error.value = ""
  try {
    const result = await instituteApi<{ leaderboard: LeaderboardEntry[]; totalStudents: number }>(props.instituteId, "/leaderboard")
    leaderboard.value = result.leaderboard
    leaderboardTotal.value = result.totalStudents
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loadingLeaderboard.value = false
  }
}

watch(() => props.instituteId, () => {
  leaderboard.value = []
  void loadLeaderboard()
}, { immediate: true })
</script>

<template>
        <section class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="font-display text-2xl font-bold">Student leaderboard</h2>
              <p class="mt-1 max-w-2xl text-sm text-ink/55">Earn 10 XP the first time you complete an exam, plus 1 XP per correct answer from your best attempt. A paper test gives 10 XP plus 1 XP for every 5% scored. Retries can improve your score but do not let points be farmed.</p>
            </div>
            <button :disabled="loadingLeaderboard" class="min-h-[44px] rounded-lg border border-ink/15 px-3 py-2 text-sm font-bold disabled:opacity-50" @click="loadLeaderboard">{{ loadingLeaderboard ? "Refreshing…" : "Refresh" }}</button>
          </div>
          <p class="mt-3 text-xs text-ink/45">{{ leaderboardTotal }} students with submitted exams · Rankings are private to this institute.</p>
          <p v-if="error" class="mt-4 text-sm text-redmargin" role="alert">{{ error }}</p>
          <div v-else-if="loadingLeaderboard && !leaderboard.length" class="py-6 text-center text-sm text-ink/50">Loading student points…</div>
          <div v-else-if="!leaderboard.length" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-5 text-center text-sm text-ink/55">Once students submit institute exams, their XP and rankings will appear here.</div>
          <div v-else class="mt-4 max-h-[70vh] overflow-auto rounded-xl border border-ink/[0.07]">
            <table class="w-full min-w-[560px] text-left text-sm">
              <thead class="sticky top-0 border-b border-ink/10 bg-paper font-mono text-[10px] uppercase text-ink/45"><tr><th class="px-3 py-2">Rank</th><th class="px-3 py-2">Student</th><th class="px-3 py-2">Standard · Batch</th><th class="px-3 py-2 text-right">Exams</th><th class="px-3 py-2 text-right">XP</th></tr></thead>
              <tbody><tr v-for="entry in leaderboard" :key="entry.id" class="border-b border-ink/[0.05] last:border-0">
                <td class="px-3 py-3 font-display font-bold">{{ entry.rank === 1 ? "🥇" : entry.rank === 2 ? "🥈" : entry.rank === 3 ? "🥉" : `#${entry.rank}` }}</td>
                <td class="px-3 py-3 font-semibold">{{ entry.name }}</td>
                <td class="px-3 py-3 text-ink/55">{{ entry.standard }} · {{ entry.batch || "No batch" }}</td>
                <td class="px-3 py-3 text-right tabular-nums">{{ entry.completedExams }}</td>
                <td class="px-3 py-3 text-right font-display font-bold tabular-nums text-pen">{{ entry.points }} XP</td>
              </tr></tbody>
            </table>
          </div>
        </section>
</template>
