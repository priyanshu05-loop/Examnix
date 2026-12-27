<script lang="ts">
export type LiveExam = { id: string; title: string; subject: string; startsAt: string; endsAt: string; durationMinutes: number; running: boolean }
</script>

<script setup lang="ts">
import { Play } from "lucide-vue-next"

// Tests the student can take right now, with one big button each.
defineProps<{ exams: LiveExam[] }>()
const until = (value: string) => new Date(value).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
</script>

<template>
  <section v-if="exams.length" class="mt-5 rounded-2xl bg-hlyellow/40 p-4 sm:p-5" aria-labelledby="live-tests">
    <h2 id="live-tests" class="font-display text-xl font-bold">Live now</h2>
    <ul class="mt-3 space-y-2">
      <li v-for="exam in exams" :key="exam.id" class="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4">
        <div class="min-w-0 flex-1 basis-56"><b class="block break-words">{{ exam.title }}</b><small class="text-ink/65">{{ exam.subject }} · {{ exam.durationMinutes }} minutes · open until {{ until(exam.endsAt) }}</small></div>
        <RouterLink :to="{ path: '/give-exam', query: { test: exam.id } }" class="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-pen px-6 font-bold text-white hover:bg-pen/90 sm:w-auto"><Play class="h-4 w-4" aria-hidden="true" />{{ exam.running ? "Continue test" : "Start test" }}</RouterLink>
      </li>
    </ul>
  </section>
</template>
