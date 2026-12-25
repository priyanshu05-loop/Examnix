<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { Check, Library, Minus, Plus, Search, Shuffle, Trash2, Wand2, X } from "lucide-vue-next"
import MathText from "@/components/MathText.vue"
import { getDB } from "@/lib/db"
import type { UniversalPaper } from "@/types"
import AppSheet from "./AppSheet.vue"
import { errorText, instituteApi } from "./api"

// Question bank: the Examnix library (NEET, MHT-CET and board MCQs) plus the institute's own questions
// from tests it has published. Make a paper automatically by chapter, or pick questions by hand,
// then publish it through the usual Review screen.
const props = defineProps<{ instituteId: string; canDelete: boolean }>()
const router = useRouter()

type Scope = "examnix" | "mine"
type Chapter = { name: string; count: number }
type Subject = { name: string; count: number; chapters: Chapter[] }
type Exam = { name: string; count: number; subjects: Subject[] }
type BankQuestion = {
  id: string; exam: string; subject: string; chapter: string; year: string | null; paperLabel: string | null
  type: string; text: string; options: string[]; answer: string; answers: string[]; marks: number; negativeMarks: number
  diagrams: string[]; source: string
}

const MAX = 200
const scope = ref<Scope>("examnix")
const mode = ref<"auto" | "pick">("auto")
const exams = ref<Exam[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref("")
const toast = ref("")
const examName = ref("")
const subjectName = ref("")

// Auto-make: chapter → how many questions
const counts = ref<Record<string, number>>({})
const sameCount = ref(10)

// Pick by hand
const pickChapter = ref("")
const search = ref("")
const page = ref(1)
const questions = ref<BankQuestion[]>([])
const questionTotal = ref(0)
const pageSize = ref(30)
const listLoading = ref(false)
const picked = ref<Map<string, BankQuestion>>(new Map())

// Make paper sheet
const sheetOpen = ref(false)
const title = ref("")
const duration = ref(30)
const shuffle = ref(true)
const making = ref(false)

const exam = computed(() => exams.value.find((item) => item.name === examName.value) ?? null)
const subject = computed(() => exam.value?.subjects.find((item) => item.name === subjectName.value) ?? null)
const autoTotal = computed(() => Object.values(counts.value).reduce((sum, value) => sum + value, 0))
const paperCount = computed(() => (mode.value === "auto" ? autoTotal.value : picked.value.size))
const pages = computed(() => Math.max(1, Math.ceil(questionTotal.value / pageSize.value)))

let toastTimer: ReturnType<typeof setTimeout> | undefined
function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3000)
}

async function loadFilters() {
  loading.value = true
  error.value = ""
  try {
    const result = await instituteApi<{ exams: Exam[]; total: number }>(props.instituteId, `/bank/filters?scope=${scope.value}`)
    exams.value = result.exams
    total.value = result.total
    if (!exams.value.some((item) => item.name === examName.value)) examName.value = exams.value[0]?.name || ""
    if (!exam.value?.subjects.some((item) => item.name === subjectName.value)) subjectName.value = exam.value?.subjects[0]?.name || ""
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

async function loadQuestions() {
  if (mode.value !== "pick" || !examName.value || !subjectName.value) return
  listLoading.value = true
  try {
    const params = new URLSearchParams({ scope: scope.value, exam: examName.value, subject: subjectName.value, page: String(page.value) })
    if (pickChapter.value) params.set("chapter", pickChapter.value)
    if (search.value.trim()) params.set("q", search.value.trim())
    const result = await instituteApi<{ questions: BankQuestion[]; total: number; pageSize: number }>(props.instituteId, `/bank/questions?${params}`)
    questions.value = result.questions
    questionTotal.value = result.total
    pageSize.value = result.pageSize
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    listLoading.value = false
  }
}

function setCount(chapter: Chapter, value: number) {
  const next = Math.max(0, Math.min(chapter.count, Math.floor(value) || 0))
  const copy = { ...counts.value }
  if (next) copy[chapter.name] = next
  else delete copy[chapter.name]
  counts.value = copy
}

function toggleChapter(chapter: Chapter) {
  setCount(chapter, counts.value[chapter.name] ? 0 : Math.min(sameCount.value, chapter.count))
}

function fillAll() {
  const copy: Record<string, number> = {}
  for (const chapter of subject.value?.chapters ?? []) copy[chapter.name] = Math.min(sameCount.value, chapter.count)
  counts.value = copy
}

function togglePick(question: BankQuestion) {
  const next = new Map(picked.value)
  if (next.has(question.id)) next.delete(question.id)
  else if (next.size >= MAX) return showToast(`A paper can have at most ${MAX} questions.`)
  else next.set(question.id, question)
  picked.value = next
}

function isCorrect(question: BankQuestion, index: number): boolean {
  if (question.type === "msq") return question.answers.includes(String(index))
  return question.answer === String(index + 1)
}

async function removeQuestion(question: BankQuestion) {
  if (!window.confirm("Remove this question from your institute's bank?")) return
  try {
    await instituteApi(props.instituteId, `/bank/questions/${question.id}`, { method: "DELETE" })
    const next = new Map(picked.value)
    next.delete(question.id)
    picked.value = next
    void loadQuestions()
    void loadFilters()
  } catch (reason) {
    showToast(errorText(reason))
  }
}

function openSheet() {
  if (!paperCount.value) return
  if (paperCount.value > MAX) return showToast(`A paper can have at most ${MAX} questions. Lower some counts.`)
  const chapters = mode.value === "auto" ? Object.keys(counts.value) : [...new Set([...picked.value.values()].map((question) => question.chapter))]
  title.value = `${subjectName.value || "Practice"} · ${chapters.length === 1 ? chapters[0] : `${chapters.length} chapters`}`.slice(0, 160)
  duration.value = Math.max(5, Math.round(paperCount.value * (examName.value === "NEET" ? 1 : 1.5)))
  sheetOpen.value = true
}

async function makePaper() {
  making.value = true
  try {
    const body = mode.value === "auto"
      ? { picks: Object.entries(counts.value).map(([chapter, count]) => ({ scope: scope.value, exam: examName.value, subject: subjectName.value, chapter, count })) }
      : { questionIds: [...picked.value.keys()] }
    const { paper } = await instituteApi<{ paper: UniversalPaper }>(props.instituteId, "/bank/paper", {
      method: "POST",
      body: { ...body, title: title.value, durationMinutes: duration.value, shuffle: shuffle.value },
    })
    // Hand the paper to the Review screen (same place an extracted PDF goes), without an old PDF beside it.
    localStorage.setItem("rpdf2cbt-review", JSON.stringify(paper))
    localStorage.removeItem("rpdf2cbt-pdf-name")
    try {
      await getDB().pdfs.delete("__pdf")
      await getDB().papers.put({ id: "review", paper, updatedAt: Date.now() })
    } catch { /* local cache only */ }
    if (paper.questions.length < paperCount.value) showToast(`Only ${paper.questions.length} questions were available.`)
    await router.push("/review")
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    making.value = false
  }
}

watch(() => props.instituteId, () => {
  picked.value = new Map()
  counts.value = {}
  void loadFilters()
}, { immediate: true })
watch(scope, () => {
  counts.value = {}
  void loadFilters()
})
watch([examName, subjectName], () => {
  counts.value = {}
  pickChapter.value = ""
  if (!exam.value?.subjects.some((item) => item.name === subjectName.value)) subjectName.value = exam.value?.subjects[0]?.name || ""
})
watch([mode, scope, examName, subjectName, pickChapter], () => {
  page.value = 1
  void loadQuestions()
})
watch(page, () => void loadQuestions())
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    void loadQuestions()
  }, 350)
})
</script>

<template>
  <section class="mt-6 pb-24">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">Make a test in a minute</p>
        <h2 class="mt-1 font-display text-3xl font-bold">Question bank</h2>
      </div>
      <div class="inline-flex rounded-xl bg-white p-1 ring-1 ring-ink/[0.08]" role="tablist" aria-label="Question source">
        <button role="tab" :aria-selected="scope === 'examnix'" class="min-h-[40px] rounded-lg px-3 text-sm font-bold" :class="scope === 'examnix' ? 'bg-pen text-white' : 'text-ink/60'" @click="scope = 'examnix'">Examnix library</button>
        <button role="tab" :aria-selected="scope === 'mine'" class="min-h-[40px] rounded-lg px-3 text-sm font-bold" :class="scope === 'mine' ? 'bg-pen text-white' : 'text-ink/60'" @click="scope = 'mine'">My institute</button>
      </div>
    </header>

    <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
    <div v-if="loading && !exams.length" class="mt-4 h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" />

    <div v-else-if="!exams.length" class="mt-4 rounded-2xl bg-white p-8 text-center ring-1 ring-ink/[0.07]">
      <Library class="mx-auto h-10 w-10 text-ink/25" aria-hidden="true" />
      <p v-if="scope === 'mine'" class="mt-3 font-bold">No questions of your own yet</p>
      <p v-else class="mt-3 font-bold">The Examnix library isn't loaded yet</p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-ink/55">
        {{ scope === "mine" ? "MCQ, numerical and true/false questions from every test you publish are saved here automatically." : "Ask the Examnix team to run the library import." }}
      </p>
    </div>

    <template v-else>
      <p class="mt-2 text-sm text-ink/55">{{ total.toLocaleString("en-IN") }} questions with answer keys. Tests made here are checked automatically.</p>

      <!-- Exam + subject -->
      <div class="mt-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Exam">
        <button v-for="item in exams" :key="item.name" class="shrink-0 rounded-full px-4 py-2 text-sm font-bold ring-1" :class="examName === item.name ? 'bg-ink text-white ring-ink' : 'bg-white text-ink/70 ring-ink/10'" @click="examName = item.name">
          {{ item.name }} <small class="opacity-60">{{ item.count.toLocaleString("en-IN") }}</small>
        </button>
      </div>
      <div class="mt-2 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Subject">
        <button v-for="item in exam?.subjects ?? []" :key="item.name" class="shrink-0 rounded-full px-3.5 py-1.5 text-sm font-bold" :class="subjectName === item.name ? 'bg-pen/10 text-pen ring-1 ring-pen/30' : 'text-ink/60 hover:bg-white'" @click="subjectName = item.name">
          {{ item.name }} <small class="opacity-60">{{ item.count.toLocaleString("en-IN") }}</small>
        </button>
      </div>

      <!-- Mode -->
      <div class="mt-4 grid grid-cols-2 gap-2">
        <button class="flex min-h-[56px] items-center justify-center gap-2 rounded-xl border-2 text-sm font-bold" :class="mode === 'auto' ? 'border-pen bg-pen/[0.06] text-pen' : 'border-ink/10 bg-white text-ink/60'" @click="mode = 'auto'"><Wand2 class="h-4 w-4" aria-hidden="true" />Auto-make by chapter</button>
        <button class="flex min-h-[56px] items-center justify-center gap-2 rounded-xl border-2 text-sm font-bold" :class="mode === 'pick' ? 'border-pen bg-pen/[0.06] text-pen' : 'border-ink/10 bg-white text-ink/60'" @click="mode = 'pick'"><Check class="h-4 w-4" aria-hidden="true" />Pick by hand</button>
      </div>

      <!-- Auto -->
      <div v-if="mode === 'auto' && subject" class="mt-4 rounded-2xl bg-white ring-1 ring-ink/[0.07]">
        <div class="flex flex-wrap items-center gap-2 border-b border-ink/[0.06] px-4 py-3 text-sm">
          <span class="text-ink/60">Tick chapters, or</span>
          <button class="rounded-lg bg-paper px-3 py-1.5 font-bold text-pen hover:bg-pen/10" @click="fillAll">take {{ sameCount }} from every chapter</button>
          <label class="ml-auto flex items-center gap-2 text-ink/60">Per chapter
            <input v-model.number="sameCount" type="number" min="1" max="50" inputmode="numeric" class="h-10 w-16 rounded-lg border border-ink/15 text-center font-bold" />
          </label>
          <button v-if="autoTotal" class="rounded-lg px-2 py-1.5 font-bold text-ink/45 hover:text-redmargin" @click="counts = {}">Clear</button>
        </div>
        <ul class="divide-y divide-ink/[0.05]">
          <li v-for="chapter in subject.chapters" :key="chapter.name" class="flex items-center gap-3 px-4 py-2.5">
            <button class="flex min-w-0 flex-1 items-center gap-3 text-left" :aria-pressed="Boolean(counts[chapter.name])" @click="toggleChapter(chapter)">
              <span class="grid h-6 w-6 shrink-0 place-items-center rounded-md border-2" :class="counts[chapter.name] ? 'border-pen bg-pen text-white' : 'border-ink/20'"><Check v-if="counts[chapter.name]" class="h-4 w-4" aria-hidden="true" /></span>
              <span class="min-w-0"><span class="block truncate text-sm font-bold">{{ chapter.name }}</span><small class="text-ink/45">{{ chapter.count }} questions</small></span>
            </button>
            <div v-if="counts[chapter.name]" class="flex shrink-0 items-center gap-1">
              <button class="grid h-9 w-9 place-items-center rounded-lg bg-paper" :aria-label="`Fewer from ${chapter.name}`" @click="setCount(chapter, counts[chapter.name] - 1)"><Minus class="h-4 w-4" /></button>
              <input :value="counts[chapter.name]" type="number" min="0" :max="chapter.count" inputmode="numeric" class="h-9 w-14 rounded-lg border border-ink/15 text-center font-bold" :aria-label="`Questions from ${chapter.name}`" @change="setCount(chapter, Number(($event.target as HTMLInputElement).value))" />
              <button class="grid h-9 w-9 place-items-center rounded-lg bg-paper" :aria-label="`More from ${chapter.name}`" @click="setCount(chapter, counts[chapter.name] + 1)"><Plus class="h-4 w-4" /></button>
            </div>
          </li>
        </ul>
      </div>

      <!-- Pick -->
      <div v-else-if="mode === 'pick' && subject" class="mt-4">
        <div class="grid gap-2 sm:grid-cols-[1fr_1fr]">
          <select v-model="pickChapter" class="field" aria-label="Chapter"><option value="">All chapters</option><option v-for="chapter in subject.chapters" :key="chapter.name" :value="chapter.name">{{ chapter.name }} ({{ chapter.count }})</option></select>
          <label class="relative block"><span class="sr-only">Search questions</span>
            <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/40" aria-hidden="true" />
            <input v-model="search" type="search" placeholder="Search question text" class="field !pl-9" />
          </label>
        </div>
        <div v-if="listLoading && !questions.length" class="mt-3 h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" />
        <p v-else-if="!questions.length" class="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No questions match.</p>
        <ol v-else class="mt-3 space-y-3" :aria-busy="listLoading">
          <li v-for="(question, index) in questions" :key="question.id" class="rounded-2xl bg-white p-4 ring-1" :class="picked.has(question.id) ? 'ring-2 ring-pen' : 'ring-ink/[0.07]'">
            <div class="flex items-start gap-3">
              <span class="font-mono text-xs text-ink/40">{{ (page - 1) * pageSize + index + 1 }}.</span>
              <div class="min-w-0 flex-1">
                <div class="break-words text-[15px] leading-relaxed"><MathText :text="question.text" /></div>
                <div v-if="question.diagrams.length" class="mt-2 flex flex-wrap gap-2"><img v-for="(src, d) in question.diagrams" :key="d" :src="src" alt="Question diagram" class="max-h-40 rounded-lg ring-1 ring-ink/10" /></div>
                <ul v-if="question.options.length" class="mt-2 grid gap-1.5 sm:grid-cols-2">
                  <li v-for="(option, o) in question.options" :key="o" class="flex gap-2 rounded-lg px-2.5 py-1.5 text-sm" :class="isCorrect(question, o) ? 'bg-hlgreen/50 font-bold' : 'bg-paper'">
                    <span class="font-mono text-ink/45">{{ String.fromCharCode(65 + o) }}.</span><span class="min-w-0 break-words"><MathText :text="option" /></span>
                    <span v-if="isCorrect(question, o)" class="sr-only">(correct answer)</span>
                  </li>
                </ul>
                <p v-else class="mt-2 text-sm"><span class="text-ink/50">Answer:</span> <b>{{ question.answer }}</b></p>
                <p class="mt-2 text-xs text-ink/45">{{ question.chapter }}<template v-if="question.paperLabel || question.year"> · {{ question.paperLabel || question.year }}</template> · {{ question.marks }} mark{{ question.marks === 1 ? "" : "s" }}<template v-if="question.negativeMarks"> (−{{ question.negativeMarks }})</template></p>
              </div>
              <div class="flex shrink-0 flex-col gap-1">
                <button class="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-sm font-bold" :class="picked.has(question.id) ? 'bg-pen text-white' : 'bg-pen/10 text-pen'" :aria-pressed="picked.has(question.id)" @click="togglePick(question)">
                  <Check v-if="picked.has(question.id)" class="h-4 w-4" aria-hidden="true" /><Plus v-else class="h-4 w-4" aria-hidden="true" />{{ picked.has(question.id) ? "Added" : "Add" }}
                </button>
                <button v-if="scope === 'mine' && canDelete" class="grid h-10 w-10 place-items-center self-end rounded-lg text-ink/35 hover:bg-redmargin/10 hover:text-redmargin" aria-label="Remove from bank" @click="removeQuestion(question)"><Trash2 class="h-4 w-4" /></button>
              </div>
            </div>
          </li>
        </ol>
        <div v-if="pages > 1" class="mt-4 flex items-center justify-center gap-3 text-sm">
          <button class="min-h-[40px] rounded-lg bg-white px-4 font-bold ring-1 ring-ink/10 disabled:opacity-40" :disabled="page <= 1" @click="page -= 1">Previous</button>
          <span class="text-ink/55">Page {{ page }} of {{ pages }}</span>
          <button class="min-h-[40px] rounded-lg bg-white px-4 font-bold ring-1 ring-ink/10 disabled:opacity-40" :disabled="page >= pages" @click="page += 1">Next</button>
        </div>
      </div>
    </template>

    <!-- Sticky paper bar -->
    <div v-if="paperCount" class="fixed inset-x-0 bottom-[60px] z-[70] px-3 pb-[env(safe-area-inset-bottom)] sm:bottom-4">
      <div class="mx-auto flex max-w-xl items-center gap-3 rounded-2xl bg-ink p-2.5 pl-4 text-white shadow-xl">
        <span class="min-w-0 flex-1 text-sm"><b>{{ paperCount }}</b> question{{ paperCount === 1 ? "" : "s" }}<template v-if="mode === 'pick'"> picked</template><span v-if="paperCount > MAX" class="text-hlyellow"> · max {{ MAX }}</span></span>
        <button v-if="mode === 'pick'" class="grid h-10 w-10 place-items-center rounded-xl text-white/60 hover:bg-white/10" aria-label="Clear picked questions" @click="picked = new Map()"><X class="h-4 w-4" /></button>
        <button class="min-h-[44px] rounded-xl bg-pen px-5 text-sm font-bold" @click="openSheet">Make paper</button>
      </div>
    </div>

    <AppSheet :open="sheetOpen" title="Make paper" :subtitle="`${paperCount} questions · ${subjectName}`" @close="sheetOpen = false">
      <form class="space-y-4" @submit.prevent="makePaper">
        <label class="block"><span class="field-label">Test title</span><input v-model="title" required maxlength="160" class="field" /></label>
        <label class="block"><span class="field-label">Time (minutes)</span><input v-model.number="duration" type="number" min="1" max="600" inputmode="numeric" required class="field" /></label>
        <label class="flex min-h-[44px] items-center gap-3 text-sm font-bold"><input v-model="shuffle" type="checkbox" class="h-5 w-5 accent-pen" /><Shuffle class="h-4 w-4 text-ink/50" aria-hidden="true" />Mix up the question order</label>
        <p class="rounded-xl bg-paper p-3 text-sm text-ink/65">Next you'll see the paper on the Review screen. Check it, then press <b>Publish</b> to send it to your students.</p>
        <button type="submit" class="min-h-[52px] w-full rounded-xl bg-pen text-base font-bold text-white disabled:opacity-50" :disabled="making">{{ making ? "Making paper…" : "Make paper and review" }}</button>
      </form>
    </AppSheet>

    <Transition name="toast">
      <p v-if="toast" class="fixed inset-x-4 bottom-40 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg sm:bottom-24" role="status">{{ toast }}</p>
    </Transition>
  </section>
</template>

<style scoped src="./form.css"></style>
