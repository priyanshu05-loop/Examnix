<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { ArrowDown, ArrowUp, Crop, FileUp, LoaderCircle, Plus, Printer, Trash2, X } from "lucide-vue-next"
import AppNav from "@/components/AppNav.vue"
import DiagramCropper from "@/components/review/DiagramCropper.vue"
import PaperMathText from "@/components/PaperMathText.vue"
import type { UniversalPaper, UniversalQuestion } from "@/types"
import { getDB } from "@/lib/db"
import { parsePastedJSON } from "@/lib/parse"

/**
 * SEPARATE board-paper module (route: /board-paper).
 * - Uses its OWN endpoint: POST /api/board-paper  (existing /api/paper-from-pdf untouched)
 * - Uses its OWN storage keys: "rpdf2cbt-board-paper", IDB ids "board-paper" / "__pdf_board"
 *   (existing Review/Test storage — rpdf2cbt-review / rpdf2cbt-current — untouched)
 * - Output is a SCROLLABLE printed-style question paper (boards/schools),
 *   not the interactive CBT/MCQ test form.
 * Flow: Upload PDF -> Review (modify text/marks, add/delete/move questions,
 * crop & add diagrams) -> Scrollable Paper preview / Print.
 */
const BOARD_KEY = "rpdf2cbt-board-paper"
const BOARD_PDF_KEY = "rpdf2cbt-board-pdf-name"

const paper = ref<UniversalPaper | null>(null)
const pdfMaster = ref<Uint8Array | null>(null)
const pdfName = ref("")
const busy = ref(false)
const error = ref("")
const warning = ref("")
const tab = ref<"edit" | "paper">("edit")
const cropFor = ref<number | null>(null)
const cropBuffer = ref<ArrayBuffer | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const QUESTION_TYPES = ["essay", "mcq", "msq", "nat", "true-false", "fill-blank", "match", "assertion-reason", "passage"] as const

const groups = computed(() => {
  if (!paper.value) return []
  const grouped = new Map<string, { title: string; description: string | null; questions: UniversalQuestion[] }>()
  for (const question of paper.value.questions) {
    const sectionName = question.section?.trim() || ""
    const section = paper.value.sections.find((item) => item.name === sectionName || item.id === sectionName)
    const key = sectionName || "__paper__"
    let group = grouped.get(key)
    if (!group) {
      group = { title: sectionName || "", description: section?.description || null, questions: [] }
      grouped.set(key, group)
    }
    group.questions.push(question)
  }
  return [...grouped.values()]
})

const sectionNames = computed(() => {
  const names = new Set<string>()
  for (const section of paper.value?.sections || []) if (section.name) names.add(section.name)
  for (const question of paper.value?.questions || []) if (question.section) names.add(question.section)
  return [...names]
})

const timeLabel = computed(() => {
  const total = Math.round(paper.value?.meta.durationMinutes || 0)
  if (!total) return ""
  const hours = Math.floor(total / 60)
  const mins = total % 60
  if (hours && mins) return `${hours} Hours ${mins} Minutes`
  if (hours) return `${hours} ${hours === 1 ? "Hour" : "Hours"}`
  return `${mins} Minutes`
})

const marksSum = computed(() => (paper.value?.questions || []).reduce((sum, q) => sum + (Number(q.marks) || 0), 0))

let saveTimer: ReturnType<typeof setTimeout> | null = null
function saveBoard() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    if (!paper.value) return
    paper.value.meta.totalQuestions = paper.value.questions.length
    paper.value.questions.forEach((q, i) => { q.number = i + 1 })
    try { localStorage.setItem(BOARD_KEY, JSON.stringify(paper.value)) } catch { /* diagrams can exceed quota; IDB below is the backup */ }
    getDB().papers.put({ id: "board-paper", paper: JSON.parse(JSON.stringify(paper.value)), updatedAt: Date.now() }).catch(() => {})
  }, 400)
}
watch(paper, () => { if (paper.value) saveBoard() }, { deep: true })

onMounted(async () => {
  try {
    const raw = localStorage.getItem(BOARD_KEY)
    if (raw) paper.value = JSON.parse(raw) as UniversalPaper
    if (!paper.value) {
      const record = await getDB().papers.get("board-paper")
      if (record) paper.value = record.paper
    }
  } catch { /* start fresh below */ }
  pdfName.value = localStorage.getItem(BOARD_PDF_KEY) || ""
  try {
    const rec = await getDB().pdfs.get("__pdf_board")
    if (rec?.buffer && rec.buffer.byteLength > 0) pdfMaster.value = new Uint8Array(rec.buffer)
  } catch { /* crop needs a re-uploaded PDF in that case */ }
})

function pickFile() { fileInput.value?.click() }

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] || null
  input.value = ""
  if (!file || busy.value) return
  error.value = ""
  warning.value = ""
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    error.value = "Please choose a PDF file."
    return
  }
  if (file.size > 4.5 * 1024 * 1024) {
    error.value = "This board-paper endpoint accepts PDFs up to 4.5 MB."
    return
  }
  busy.value = true
  try {
    // SEPARATE endpoint for this module — existing /api/paper-from-pdf is not used or changed.
    const response = await fetch("/api/board-paper", {
      method: "POST",
      headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    })
    const result = await response.json().catch(() => ({})) as { content?: string; error?: string }
    if (!response.ok) throw new Error(result.error || `Paper extraction failed (${response.status}). Try a smaller or clearer PDF.`)
    if (!result.content) throw new Error("The extractor returned no paper data.")
    const parsed = parsePastedJSON(result.content)
    if (!parsed.paper) throw new Error(parsed.error || "Could not read questions from this PDF. Try a clearer PDF.")
    const extracted = parsed.paper
    if (!extracted.questions?.length) throw new Error("No questions were found in this PDF.")
    // Validation errors (duplicate numbers, mcq without options, etc.) must NOT block
    // the paper — Review is exactly where the teacher fixes them. Auto-fix the common
    // ones here, keep the rest visible as a non-blocking warning.
    const fixNotes: string[] = []
    if (!extracted.meta.title?.trim()) {
      extracted.meta.title = file.name.replace(/\.pdf$/i, "")
      fixNotes.push("Paper ka title khaali tha — file name se bhar diya, Review me badal sakte ho.")
    }
    extracted.questions.forEach((question, index) => {
      if (question.number !== index + 1) fixNotes.push(`Q${index + 1} ka number fix kiya (pehle ${question.number} tha).`)
      question.number = index + 1
      if (!question.text?.trim()) fixNotes.push(`Q${index + 1} ka text khaali aaya hai — Review me bhar do ya delete kar do.`)
      if ((question.type === "mcq" || question.type === "msq" || question.type === "match") && (!question.options || question.options.length < 2)) {
        question.type = "essay"
        question.options = null
        question.answer = ""
        question.answers = null
        fixNotes.push(`Q${index + 1} options ke bina mcq tha — descriptive (essay) bana diya, Review me type badal sakte ho.`)
      }
      if (question.type === "msq") {
        const picked = String(question.answer || "").split(/[,\s]+/).map((part) => Number(part)).filter((num) => Number.isInteger(num) && num >= 1)
        if (picked.length && (!question.answers || !question.answers.length)) question.answers = picked.map((num) => String(num - 1))
        question.answer = ""
        if (!question.answers?.length) {
          question.type = question.options && question.options.length >= 2 ? "mcq" : "essay"
          fixNotes.push(`Q${index + 1} msq answers khaali the — type ${question.type} bana diya, Review me check karo.`)
        }
      }
    })
    const remaining = (parsed.issues || []).filter((issue) => issue.severity === "error")
    warning.value = [
      ...fixNotes,
      ...remaining.map((issue) => `${issue.qId ? `${issue.qId}: ` : ""}${issue.field} — ${issue.message}`).filter((line) => !fixNotes.some((note) => note.includes(line.split(" — ")[0]))),
    ].filter((line, index, all) => all.indexOf(line) === index).join("\n")
    extracted.source = "board-paper-upload"
    extracted.meta.totalQuestions = extracted.questions.length

    const buffer = await file.arrayBuffer()
    pdfMaster.value = new Uint8Array(buffer)
    pdfName.value = file.name
    localStorage.setItem(BOARD_PDF_KEY, file.name)
    try { await getDB().pdfs.put({ id: "__pdf_board", name: file.name, buffer: new Uint8Array(buffer).buffer, updatedAt: Date.now() }) } catch { /* crop still works this session from pdfMaster */ }

    paper.value = extracted
    tab.value = "edit"
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    busy.value = false
  }
}

/* ── Review / edit actions ── */
function addQuestion(afterIndex?: number) {
  if (!paper.value) return
  const nextNumber = (paper.value.questions.length || 0) + 1
  const question: UniversalQuestion = {
    id: `board-q-${Date.now()}`,
    number: nextNumber,
    subject: null,
    section: afterIndex !== undefined ? paper.value.questions[afterIndex]?.section ?? null : null,
    topic: null,
    type: "essay",
    text: "",
    options: null,
    answer: "",
    answers: null,
    marks: 0,
    negativeMarks: 0,
    hasDiagram: false,
    diagrams: null,
    difficulty: null,
    pageNo: null,
  }
  if (afterIndex === undefined) paper.value.questions.push(question)
  else paper.value.questions.splice(afterIndex + 1, 0, question)
}

function deleteQuestion(index: number) {
  if (!paper.value) return
  if (!window.confirm("Delete this question from the board paper?")) return
  paper.value.questions.splice(index, 1)
}

function moveQuestion(index: number, delta: number) {
  if (!paper.value) return
  const target = index + delta
  if (target < 0 || target >= paper.value.questions.length) return
  const [item] = paper.value.questions.splice(index, 1)
  paper.value.questions.splice(target, 0, item)
}

function addOption(question: UniversalQuestion) {
  question.options = [...(question.options || []), ""]
  if (question.type === "essay") question.type = "mcq"
}
function removeOption(question: UniversalQuestion, optionIndex: number) {
  if (!question.options) return
  question.options.splice(optionIndex, 1)
  if (!question.options.length) question.options = null
}

function openCropper(index: number) {
  if (!pdfMaster.value) {
    error.value = "Diagram crop karne ke liye pehle wahi PDF upload karo jisse paper bana hai (crop usi PDF se hoga)."
    return
  }
  cropFor.value = index
  cropBuffer.value = new Uint8Array(pdfMaster.value).buffer
}
function onCropped(dataUrl: string) {
  if (cropFor.value === null || !paper.value) return
  const question = paper.value.questions[cropFor.value]
  const diagrams = question.diagrams ? [...question.diagrams] : []
  diagrams.push(dataUrl)
  question.diagrams = diagrams
  question.hasDiagram = true
  cropFor.value = null
  cropBuffer.value = null
}
function removeDiagram(question: UniversalQuestion, diagramIndex: number) {
  if (!question.diagrams) return
  question.diagrams.splice(diagramIndex, 1)
  if (!question.diagrams.length) { question.diagrams = null; question.hasDiagram = false }
}

function recalculateMarks() {
  if (paper.value) paper.value.meta.totalMarks = marksSum.value || undefined
}
function printPaper() { window.print() }
</script>

<template>
  <div class="min-h-screen bg-[#f7f4ed] text-ink">
    <AppNav />
    <main class="mx-auto max-w-6xl px-4 pb-24 pt-32 sm:px-6">
      <div class="no-print">
        <p class="font-mono text-xs font-bold uppercase tracking-[0.18em] text-pen">Board question paper · separate module</p>
        <h1 class="mt-3 font-display text-4xl font-extrabold tracking-tight sm:text-5xl">Board paper banao —<br />scrollable question paper, CBT nahi.</h1>
        <p class="mt-4 max-w-3xl text-[15px] leading-relaxed text-ink/60">
          PDF upload karo → <strong class="text-ink">Review</strong> me har question modify karo, diagram crop/add karo →
          phir bilkul printed board paper jaisa <strong class="text-ink">scrollable paper</strong> dekho.
          Ye module apne alag endpoint (<span class="font-mono text-[13px]">POST /api/board-paper</span>) par chalta hai —
          purane endpoints, Review aur Test bilkul untouched hain.
        </p>
      </div>

      <!-- ── Upload ── -->
      <section v-if="!paper" class="no-print mt-8 rounded-2xl border-2 border-dashed border-ink/20 bg-paper/60 px-6 py-12 text-center">
        <input ref="fileInput" type="file" accept="application/pdf,.pdf" class="hidden" @change="onFileChange" />
        <FileUp class="mx-auto h-10 w-10 text-pen" />
        <h2 class="mt-4 font-display text-2xl font-extrabold">Board paper PDF upload karo</h2>
        <p class="mx-auto mt-2 max-w-md text-sm text-ink/55">PDF · up to 4.5 MB · Upload ke baad seedha Review khulega jaha aap changes / diagram / crop kar sakte ho.</p>
        <button type="button" class="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-pen px-7 py-3 text-sm font-bold text-white disabled:opacity-50" :disabled="busy" @click="pickFile">
          <LoaderCircle v-if="busy" class="h-5 w-5 animate-spin" />
          <FileUp v-else class="h-5 w-5" />
          {{ busy ? "Paper banaya ja raha hai…" : "Upload PDF paper" }}
        </button>
        <p v-if="error" class="mx-auto mt-5 max-w-md rounded-xl border border-redmargin/30 bg-redmargin/5 px-4 py-3 text-sm font-semibold text-redmargin">{{ error }}</p>
        <p class="mt-6 text-sm text-ink/50">
          Interactive CBT test wala purana flow chahiye?
          <RouterLink to="/paper-import" class="font-bold text-pen underline-offset-4 hover:underline">Paper import kholo</RouterLink>
        </p>
      </section>

      <template v-else>
        <!-- ── Tabs ── -->
        <div class="no-print mt-8 flex flex-wrap items-center gap-2">
          <button type="button" class="min-h-11 rounded-xl px-5 py-2.5 text-sm font-bold" :class="tab === 'edit' ? 'bg-pen text-white' : 'border border-ink/15 bg-white text-ink/70'" @click="tab = 'edit'">Review / Edit questions</button>
          <button type="button" class="min-h-11 rounded-xl px-5 py-2.5 text-sm font-bold" :class="tab === 'paper' ? 'bg-pen text-white' : 'border border-ink/15 bg-white text-ink/70'" @click="tab = 'paper'">Scrollable Paper dekho</button>
          <span class="flex-1"></span>
          <button type="button" class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-ink/15 bg-white px-4 py-2.5 text-sm font-bold text-ink/70" @click="pickFile">
            <FileUp class="h-4 w-4" /> Dusra PDF upload karo
          </button>
          <input ref="fileInput" type="file" accept="application/pdf,.pdf" class="hidden" @change="onFileChange" />
          <button v-if="tab === 'paper'" type="button" class="inline-flex min-h-11 items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-white" @click="printPaper">
            <Printer class="h-4 w-4" /> Print paper
          </button>
        </div>
        <p v-if="error" class="no-print mt-4 rounded-xl border border-redmargin/30 bg-redmargin/5 px-4 py-3 text-sm font-semibold text-redmargin">{{ error }}</p>
        <div v-if="warning" class="no-print mt-4 whitespace-pre-line rounded-xl border border-ink/15 bg-hlyellow/40 px-4 py-3 text-sm font-medium leading-relaxed text-ink/80">{{ warning }}</div>
        <p v-if="pdfName" class="no-print mt-3 text-xs text-ink/45">Source PDF: <span class="font-semibold text-ink/65">{{ pdfName }}</span> · Diagram crop isi PDF se hota hai.</p>

        <!-- ── Review / Edit ── -->
        <section v-if="tab === 'edit'">
          <div class="mt-5 grid gap-4 rounded-2xl border border-ink/10 bg-white p-5 sm:p-6">
            <h2 class="font-display text-xl font-extrabold">Paper ki details badlo</h2>
            <label class="grid gap-1.5 text-sm font-semibold">Paper title
              <input v-model="paper.meta.title" class="min-h-11 rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
            </label>
            <div class="grid gap-4 sm:grid-cols-3">
              <label class="grid gap-1.5 text-sm font-semibold">Time allowed (minutes)
                <input v-model.number="paper.meta.durationMinutes" type="number" min="1" max="600" class="min-h-11 rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
              </label>
              <label class="grid gap-1.5 text-sm font-semibold">Maximum marks
                <input v-model.number="paper.meta.totalMarks" type="number" min="0" class="min-h-11 rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
              </label>
              <div class="flex items-end pb-1">
                <button type="button" class="rounded-lg border border-ink/15 px-3.5 py-2.5 text-xs font-bold text-ink/70 hover:border-pen/50" @click="recalculateMarks">Marks questions se recalculate karo (abhi: {{ marksSum }})</button>
              </div>
            </div>
            <label class="grid gap-1.5 text-sm font-semibold">General instructions (printed instructions jaisa dikhega)
              <textarea v-model="paper.meta.instructions" rows="4" class="rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 font-normal leading-relaxed focus:outline-none focus:ring-2 focus:ring-pen/40"></textarea>
            </label>
            <div v-if="paper.sections.length" class="grid gap-3">
              <p class="text-sm font-bold">Sections — heading / instruction badlo</p>
              <div v-for="(section, si) in paper.sections" :key="section.id + si" class="grid gap-2 rounded-xl border border-ink/10 bg-paper/60 p-3.5 sm:grid-cols-[220px_1fr]">
                <input v-model="section.name" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-pen/40" aria-label="Section name" />
                <input v-model="section.description" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pen/40" placeholder="Section instruction (e.g. Attempt any three questions)" aria-label="Section description" />
              </div>
            </div>
          </div>

          <div class="mt-5 flex items-center justify-between gap-3">
            <h2 class="font-display text-xl font-extrabold">Questions review karo <span class="text-sm font-semibold text-ink/45">({{ paper.questions.length }} questions)</span></h2>
            <button type="button" class="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-pen px-3.5 py-2 text-xs font-bold text-white" @click="addQuestion()"><Plus class="h-4 w-4" /> Question add karo</button>
          </div>
          <p class="mt-1 text-sm text-ink/55">Har question ka text, marks, section badlo · diagram crop karke add karo · zaroorat ho to question delete/move karo. Sab changes auto-save hote hain (sirf is board module me).</p>

          <datalist id="board-section-names">
            <option v-for="name in sectionNames" :key="name" :value="name" />
          </datalist>

          <article v-for="(question, qi) in paper.questions" :key="question.id" class="mt-4 rounded-2xl border border-ink/10 bg-white p-5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-display text-base font-extrabold">Q{{ qi + 1 }}.</span>
              <input v-model.number="question.marks" type="number" min="0" step="0.5" class="min-h-10 w-24 rounded-lg border border-ink/15 bg-paper px-2.5 py-2 text-sm font-semibold" aria-label="Marks" />
              <span class="text-xs font-semibold text-ink/45">marks</span>
              <input v-model="question.section" list="board-section-names" class="min-h-10 flex-1 rounded-lg border border-ink/15 bg-paper px-3 py-2 text-sm" placeholder="Section (e.g. Section B)" aria-label="Section" />
              <select v-model="question.type" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-2.5 py-2 text-sm font-semibold" aria-label="Question type">
                <option v-for="kind in QUESTION_TYPES" :key="kind" :value="kind">{{ kind }}</option>
              </select>
              <span class="flex-1"></span>
              <button type="button" class="grid h-9 w-9 place-items-center rounded-lg border border-ink/12 text-ink/60 disabled:opacity-35" :disabled="qi === 0" aria-label="Move up" @click="moveQuestion(qi, -1)"><ArrowUp class="h-4 w-4" /></button>
              <button type="button" class="grid h-9 w-9 place-items-center rounded-lg border border-ink/12 text-ink/60 disabled:opacity-35" :disabled="qi === paper.questions.length - 1" aria-label="Move down" @click="moveQuestion(qi, 1)"><ArrowDown class="h-4 w-4" /></button>
              <button type="button" class="grid h-9 w-9 place-items-center rounded-lg border border-redmargin/25 text-redmargin" aria-label="Delete question" @click="deleteQuestion(qi)"><Trash2 class="h-4 w-4" /></button>
            </div>

            <textarea
              v-model="question.text"
              rows="4"
              class="mt-3 w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-3 text-[15px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-pen/40"
              placeholder="Question yaha likho / badlo — subparts (i)(ii)(iii) isi box me line-break se likh sakte ho…"
              :aria-label="`Question ${qi + 1} text`"
            ></textarea>

            <div v-if="question.options?.length" class="mt-3 grid gap-2">
              <div v-for="(_option, oi) in question.options" :key="oi" class="flex items-center gap-2">
                <span class="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-ink/15 bg-paper text-xs font-bold">{{ String.fromCharCode(65 + oi) }}</span>
                <input v-model="question.options![oi]" class="min-h-10 flex-1 rounded-lg border border-ink/15 bg-paper px-3 py-2 text-sm" :aria-label="`Option ${oi + 1}`" />
                <button type="button" class="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-ink/12 text-ink/55" :aria-label="`Remove option ${oi + 1}`" @click="removeOption(question, oi)"><X class="h-4 w-4" /></button>
              </div>
            </div>

            <div v-if="question.diagrams?.length" class="mt-3 flex flex-wrap gap-3">
              <figure v-for="(diagram, di) in question.diagrams" :key="di" class="relative">
                <img :src="diagram" alt="Question diagram" class="max-h-56 max-w-full rounded-lg border border-ink/10 object-contain" />
                <button type="button" class="absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full bg-ink text-white shadow" :aria-label="`Remove diagram ${di + 1}`" @click="removeDiagram(question, di)"><X class="h-4 w-4" /></button>
              </figure>
            </div>
            <p v-else-if="question.hasDiagram" class="mt-3 rounded-lg bg-hlyellow/40 px-3 py-2 text-xs font-semibold text-ink/70">Is question me diagram bataya gaya hai — neeche "Crop / Add diagram" se PDF se crop karke lagao.</p>

            <div class="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" class="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-pen/40 bg-pen/5 px-3.5 py-2 text-xs font-bold text-pen" @click="openCropper(qi)">
                <Crop class="h-4 w-4" /> {{ question.diagrams?.length ? "Ek aur diagram crop karo" : "Crop / Add diagram" }}
              </button>
              <button type="button" class="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-ink/15 px-3.5 py-2 text-xs font-bold text-ink/65" @click="addOption(question)"><Plus class="h-4 w-4" /> Option add karo</button>
              <button type="button" class="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-ink/15 px-3.5 py-2 text-xs font-bold text-ink/65" @click="addQuestion(qi)"><Plus class="h-4 w-4" /> Iske baad question add karo</button>
            </div>
          </article>

          <div class="mt-6 text-center">
            <button type="button" class="inline-flex min-h-12 items-center gap-2 rounded-xl bg-ink px-7 py-3 text-sm font-bold text-white" @click="tab = 'paper'">Scrollable paper dekho →</button>
          </div>
        </section>

        <!-- ── Scrollable board paper ── -->
        <section v-else class="mt-5">
          <article id="board-paper-sheet" class="overflow-hidden rounded-xl border border-ink/15 bg-white shadow-sm">
            <div class="border-b-2 border-ink/80 px-6 py-6 text-center sm:px-12">
              <h2 class="font-display text-2xl font-extrabold uppercase tracking-wide sm:text-3xl">{{ paper.meta.title || "Question Paper" }}</h2>
              <p v-if="paper.meta.exam" class="mt-1 text-sm font-bold">{{ paper.meta.exam }}</p>
              <p class="mt-3 flex flex-wrap items-center justify-center gap-x-8 gap-y-1 text-sm font-semibold">
                <span v-if="timeLabel">Time: {{ timeLabel }}</span>
                <span v-if="paper.meta.totalMarks">Maximum Marks: {{ paper.meta.totalMarks }}</span>
                <span>{{ paper.questions.length }} Questions</span>
              </p>
            </div>
            <div v-if="paper.meta.instructions" class="whitespace-pre-wrap border-b border-ink/15 bg-[#fffdf8] px-6 py-4 text-sm leading-relaxed sm:px-12">{{ paper.meta.instructions }}</div>

            <section v-for="(group, groupIndex) in groups" :key="`${group.title}-${groupIndex}`" class="px-6 py-6 sm:px-12 sm:py-8">
              <div v-if="group.title || group.description" class="mb-6 border-y border-ink/35 py-2.5 text-center">
                <h3 v-if="group.title" class="font-display text-lg font-bold">{{ group.title }}</h3>
                <p v-if="group.description" class="mt-1 whitespace-pre-wrap text-sm font-medium">{{ group.description }}</p>
              </div>
              <div v-for="question in group.questions" :key="question.id" class="mb-7 last:mb-0">
                <div class="flex items-start justify-between gap-4">
                  <div class="min-w-0 flex-1 whitespace-pre-wrap text-[15px] leading-7 sm:text-base">
                    <span class="mr-2 font-bold">{{ question.number }}.</span><PaperMathText :text="question.text" />
                  </div>
                  <span v-if="question.marks" class="shrink-0 text-sm font-semibold">[{{ question.marks }}]</span>
                </div>
                <div v-if="question.options?.length" class="mt-2 space-y-1 pl-8 text-sm leading-6 sm:pl-12">
                  <p v-for="(option, optionIndex) in question.options" :key="optionIndex" class="whitespace-pre-wrap"><span class="mr-1.5 font-semibold">({{ String.fromCharCode(97 + optionIndex) }})</span><PaperMathText :text="option" /></p>
                </div>
                <div v-if="question.diagrams?.length" class="mt-3 flex flex-wrap gap-3">
                  <img v-for="(diagram, diagramIndex) in question.diagrams" :key="diagramIndex" :src="diagram" alt="Question figure" class="max-h-[26rem] max-w-full object-contain" />
                </div>
              </div>
            </section>
            <footer class="border-t border-ink/25 px-6 py-5 text-center text-sm font-bold sm:px-12">End of Question Paper</footer>
          </article>
          <p class="no-print mt-4 text-center text-xs text-ink/45">Ye printed board paper jaisa scrollable format hai — upar "Print paper" se seedha print / PDF save kar sakte ho. Kuch badalna hai to "Review / Edit questions" tab par jao.</p>
        </section>
      </template>
    </main>

    <DiagramCropper
      v-if="cropFor !== null"
      :pdf-buffer="cropBuffer"
      :initial-page="paper?.questions[cropFor]?.pageNo || 1"
      @cropped="onCropped"
      @close="cropFor = null; cropBuffer = null"
    />
  </div>
</template>

<style scoped>
@media print {
  .no-print { display: none !important; }
  main { padding-top: 0 !important; }
  #board-paper-sheet { border: none !important; box-shadow: none !important; }
}
</style>
