<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import type { UniversalPaper, UniversalQuestion } from "@/types"
import { getDB } from "@/lib/db"
import { ArrowLeft, Clock3, LoaderCircle } from "lucide-vue-next"
import PaperMathText from "@/components/PaperMathText.vue"

const route = useRoute()
const router = useRouter()
const paper = ref<UniversalPaper | null>(null)
const loading = ref(true)
const error = ref("")
const remaining = ref(0)
const started = ref(false)
const finished = ref(false)
let timer: ReturnType<typeof setInterval> | null = null

const sharedId = computed(() => typeof route.query.paper === "string" ? route.query.paper : "")
const timerKey = computed(() => `rpdf2cbt-paper-exam:${sharedId.value || "local-preview"}`)
const groups = computed(() => {
  if (!paper.value) return []
  const grouped = new Map<string, { title: string; description: string | null; questions: UniversalQuestion[] }>()
  for (const question of paper.value.questions) {
    const sectionName = question.section?.trim() || ""
    const section = paper.value.sections.find((item) => item.name === sectionName || item.id === sectionName)
    const key = sectionName || "__paper__"
    let group = grouped.get(key)
    if (!group) {
      group = {
        title: sectionName || "",
        description: section?.description || null,
        questions: [],
      }
      grouped.set(key, group)
    }
    group.questions.push(question)
  }
  return [...grouped.values()]
})
const timeLabel = computed(() => {
  const hours = Math.floor(remaining.value / 3600)
  const minutes = Math.floor((remaining.value % 3600) / 60)
  const seconds = remaining.value % 60
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
})

function tick() {
  const deadline = Number(sessionStorage.getItem(timerKey.value) || 0)
  if (!deadline) return
  remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  if (!remaining.value) {
    finished.value = true
    started.value = false
    if (timer) clearInterval(timer)
    timer = null
  }
}

function startExam() {
  if (!paper.value || finished.value) return
  const seconds = Math.max(60, Math.floor(paper.value.meta.durationMinutes * 60))
  sessionStorage.setItem(timerKey.value, String(Date.now() + seconds * 1000))
  remaining.value = seconds
  started.value = true
  timer = setInterval(tick, 1000)
}

function finishExam() {
  if (!window.confirm("Finish this paper now? The timer will stop.")) return
  sessionStorage.removeItem(timerKey.value)
  started.value = false
  finished.value = true
  if (timer) clearInterval(timer)
  timer = null
}

onMounted(async () => {
  try {
    if (sharedId.value) {
      const response = await fetch(`/api/shared-exam?id=${encodeURIComponent(sharedId.value)}`)
      const result = await response.json() as UniversalPaper | { error?: string }
      if (!response.ok) throw new Error((result as { error?: string }).error || "Could not load this paper.")
      paper.value = result as UniversalPaper
    } else {
      const raw = localStorage.getItem("rpdf2cbt-review") || localStorage.getItem("rpdf2cbt-current")
      if (raw) paper.value = JSON.parse(raw) as UniversalPaper
      if (!paper.value) {
        const record = await getDB().papers.get("review") || await getDB().papers.get("current")
        paper.value = record?.paper || null
      }
      if (!paper.value) throw new Error("Upload and review a paper first.")
    }
    if (!paper.value.questions?.length) throw new Error("This paper has no extracted questions.")
    const deadline = Number(sessionStorage.getItem(timerKey.value) || 0)
    if (deadline) {
      if (deadline <= Date.now()) finished.value = true
      else {
        started.value = true
        tick()
        timer = setInterval(tick, 1000)
      }
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <main class="min-h-screen bg-[#f7f4ed] text-ink">
    <div v-if="loading" class="grid min-h-screen place-items-center"><LoaderCircle class="h-7 w-7 animate-spin text-pen" /></div>
    <div v-else-if="error" class="mx-auto grid min-h-screen max-w-xl place-items-center px-5 text-center">
      <div><p class="text-lg font-bold">{{ error }}</p><button class="mt-5 rounded-xl bg-pen px-5 py-3 text-sm font-bold text-white" @click="router.push('/paper-import')">Upload a paper</button></div>
    </div>
    <template v-else-if="paper">
      <header class="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 bg-white/95 px-4 py-3 shadow-sm backdrop-blur sm:px-8">
        <div class="min-w-0"><p class="text-xs font-mono uppercase tracking-[0.16em] text-pen">Timed question paper</p><h1 class="truncate font-display text-lg font-extrabold sm:text-xl">{{ paper.meta.title }}</h1></div>
        <div v-if="started" class="flex items-center gap-2 rounded-xl border border-ink/10 bg-paper px-3 py-2 font-mono text-lg font-bold tabular-nums" :class="remaining < 300 ? 'text-redmargin' : 'text-ink'">
          <Clock3 class="h-4 w-4" /> {{ timeLabel }}
        </div>
        <span v-else-if="finished" class="rounded-xl bg-hlyellow/40 px-3 py-2 text-sm font-bold">Time is up</span>
        <div v-else class="text-sm font-semibold text-ink/60">{{ paper.meta.durationMinutes }} minutes</div>
      </header>

      <section v-if="!started && !finished" class="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div class="rounded-2xl border border-ink/10 bg-white p-6 shadow-sm sm:p-8">
          <p class="font-mono text-xs font-bold uppercase tracking-[0.16em] text-pen">Before you begin</p>
          <h2 class="mt-2 font-display text-2xl font-extrabold">{{ paper.meta.title }}</h2>
          <p class="mt-2 text-sm text-ink/60">The paper is shown below as a scrollable document. The timer starts when you begin.</p>
          <div v-if="paper.meta.instructions" class="mt-5 whitespace-pre-wrap rounded-xl bg-paper p-4 text-sm leading-relaxed">{{ paper.meta.instructions }}</div>
          <div class="mt-6 flex flex-wrap items-center gap-3">
            <button class="min-h-12 rounded-xl bg-pen px-6 py-3 font-bold text-white" @click="startExam">Start paper · {{ paper.meta.durationMinutes }} min</button>
            <RouterLink v-if="!sharedId" to="/review" class="inline-flex min-h-12 items-center gap-2 rounded-xl border border-ink/15 px-5 py-3 text-sm font-semibold text-ink/65"><ArrowLeft class="h-4 w-4" /> Review paper</RouterLink>
          </div>
        </div>
      </section>

      <div v-if="started || finished" class="mx-auto max-w-5xl px-4 pb-20 sm:px-8">
        <div v-if="finished" class="mt-5 rounded-xl border border-hlyellow bg-hlyellow/20 px-4 py-3 text-sm font-semibold">{{ remaining ? "Paper finished." : "Time is up. Your paper is available for review." }}</div>
        <article class="mt-5 overflow-hidden rounded-xl border border-ink/15 bg-white shadow-sm">
          <div class="border-b-2 border-ink/80 px-6 py-5 text-center sm:px-10">
            <h2 class="font-display text-xl font-extrabold uppercase tracking-wide sm:text-2xl">{{ paper.meta.title }}</h2>
            <p class="mt-1 text-sm font-bold">{{ paper.meta.totalMarks ? `${paper.meta.totalMarks} marks` : "Question Paper" }} · {{ paper.meta.durationMinutes }} minutes</p>
          </div>
          <div v-if="paper.meta.instructions" class="whitespace-pre-wrap border-b border-ink/15 bg-[#fffdf8] px-6 py-4 text-sm leading-relaxed sm:px-10">{{ paper.meta.instructions }}</div>
          <section v-for="(group, groupIndex) in groups" :key="`${group.title}-${groupIndex}`" class="px-6 py-5 sm:px-10 sm:py-7">
            <div v-if="group.title || group.description" class="mb-5 border-y border-ink/35 py-2 text-center">
              <h3 v-if="group.title" class="font-display text-lg font-bold">{{ group.title }}</h3>
              <p v-if="group.description" class="mt-1 whitespace-pre-wrap text-sm font-medium">{{ group.description }}</p>
            </div>
            <div v-for="question in group.questions" :key="question.id" class="mb-6 last:mb-0">
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0 flex-1 whitespace-pre-wrap text-[15px] leading-7 sm:text-base"><PaperMathText :text="question.text" /></div>
                <span v-if="question.marks" class="shrink-0 text-sm font-semibold">[{{ question.marks }}]</span>
              </div>
              <div v-if="question.options?.length" class="mt-2 space-y-1 pl-5 text-sm leading-6 sm:pl-8">
                <p v-for="(option, optionIndex) in question.options" :key="optionIndex" class="whitespace-pre-wrap"><PaperMathText :text="option" /></p>
              </div>
              <div v-if="question.diagrams?.length" class="mt-3 flex flex-wrap gap-3">
                <img v-for="(diagram, diagramIndex) in question.diagrams" :key="diagramIndex" :src="diagram" alt="Question figure" class="max-h-[28rem] max-w-full object-contain" />
              </div>
            </div>
          </section>
          <footer class="border-t border-ink/25 px-6 py-5 text-center text-sm font-bold sm:px-10">End of Question Paper</footer>
        </article>
        <div v-if="started" class="mt-6 text-center"><button class="rounded-xl border border-ink/20 bg-white px-5 py-3 text-sm font-bold" @click="finishExam">Finish paper</button></div>
      </div>
    </template>
  </main>
</template>
