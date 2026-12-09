<script setup lang="ts">
import { ref } from "vue"
import { useRouter } from "vue-router"
import AppNav from '@/components/AppNav.vue'
import { FileUp, LoaderCircle, ArrowRight, FileText, MonitorPlay, Clock3 } from "lucide-vue-next"
import { getDB } from "@/lib/db"
import { parsePastedJSON } from "@/lib/parse"

const router = useRouter()
const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const busy = ref(false)
const error = ref("")

function pickFile() {
  fileInput.value?.click()
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] || null
  input.value = ""
  error.value = ""
  if (!file) return
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    error.value = "Please choose a PDF file."
    return
  }
  if (file.size > 4.5 * 1024 * 1024) {
    error.value = "This upload endpoint accepts PDFs up to 4.5 MB."
    return
  }
  selectedFile.value = file
}

async function createPaper() {
  const file = selectedFile.value
  if (!file || busy.value) return
  busy.value = true
  error.value = ""
  try {
    const response = await fetch("/api/paper-from-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    })
    const result = await response.json().catch(() => ({})) as { content?: string; error?: string }
    if (!response.ok) throw new Error(result.error || `Paper extraction failed (${response.status}). Try a smaller or clearer PDF.`)
    if (!result.content) throw new Error("The extractor returned no paper data.")
    const parsed = parsePastedJSON(result.content)
    if (!parsed.paper) throw new Error(parsed.error || "Could not read questions from this PDF.")
    const paper = parsed.paper
    if (!paper.questions?.length) throw new Error("No questions were found in this PDF.")
    // Validation errors must not block the paper — Review is where they get fixed.
    // Auto-fix the common ones (duplicate numbers, mcq without options, msq answers).
    if (!paper.meta.title?.trim()) paper.meta.title = file.name.replace(/\.pdf$/i, "")
    paper.questions.forEach((question, index) => {
      question.number = index + 1
      if ((question.type === "mcq" || question.type === "msq" || question.type === "match") && (!question.options || question.options.length < 2)) {
        question.type = "essay"
        question.options = null
        question.answer = ""
        question.answers = null
      }
      if (question.type === "msq") {
        const picked = String(question.answer || "").split(/[,\s]+/).map((part) => Number(part)).filter((num) => Number.isInteger(num) && num >= 1)
        if (picked.length && (!question.answers || !question.answers.length)) question.answers = picked.map((num) => String(num - 1))
        question.answer = ""
        if (!question.answers?.length) question.type = question.options && question.options.length >= 2 ? "mcq" : "essay"
      }
    })
    paper.meta.totalQuestions = paper.questions.length

    localStorage.setItem("rpdf2cbt-review", JSON.stringify(paper))
    localStorage.setItem("rpdf2cbt-pdf-name", file.name)
    localStorage.setItem("rpdf2cbt-pdf-size", String(file.size))
    try {
      const buffer = await file.arrayBuffer()
      const db = getDB()
      await db.pdfs.put({ id: "__pdf", name: file.name, buffer, updatedAt: Date.now() })
      await db.papers.put({ id: "review", paper, updatedAt: Date.now() })
    } catch {
      // localStorage copy above is enough for the review page.
    }
    router.push("/review")
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="min-h-screen bg-[#f7f4ed] text-ink">
    <AppNav />
    <main class="mx-auto max-w-4xl px-5 pb-24 pt-32 sm:px-8">
      <p class="font-mono text-xs font-bold uppercase tracking-[0.18em] text-pen">Question paper import</p>
      <h1 class="mt-3 font-display text-4xl font-extrabold tracking-tight sm:text-5xl">Upload a paper PDF,<br />review it, then test.</h1>
      <p class="mt-4 max-w-2xl text-[15px] leading-relaxed text-ink/60">
        Choose a PDF question paper. It is extracted through the existing endpoint
        (<span class="font-mono text-[13px]">POST /api/paper-from-pdf</span>), then opened in Review
        where you can check the questions before using them.
      </p>

      <input ref="fileInput" type="file" accept="application/pdf,.pdf" class="hidden" @change="onFileChange" />

      <div class="mt-9 rounded-2xl border-2 border-dashed border-ink/20 bg-paper/60 px-6 py-10 text-center">
        <FileUp class="mx-auto h-9 w-9 text-pen" />
        <p v-if="selectedFile" class="mt-3 flex items-center justify-center gap-2 font-display text-lg font-extrabold">
          <FileText class="h-5 w-5 shrink-0 text-pen" /> {{ selectedFile.name }}
        </p>
        <p v-else class="mt-3 font-display text-xl font-extrabold">Choose your PDF paper</p>
        <p class="mt-1 text-sm text-ink/55">PDF · up to 4.5 MB</p>
        <div class="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button type="button" class="inline-flex min-h-12 items-center gap-2 rounded-xl bg-pen px-6 py-3 text-sm font-bold text-white" :disabled="busy" @click="pickFile">
            <FileUp class="h-5 w-5" /> Choose PDF
          </button>
          <button
            type="button"
            class="inline-flex min-h-12 items-center gap-2 rounded-xl bg-ink px-6 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="!selectedFile || busy"
            @click="createPaper"
          >
            <LoaderCircle v-if="busy" class="h-5 w-5 animate-spin" />
            {{ busy ? "Extracting paper…" : "Extract and review" }}
            <ArrowRight v-if="!busy" class="h-4 w-4" />
          </button>
        </div>
        <p v-if="error" class="mx-auto mt-5 max-w-md rounded-xl border border-redmargin/30 bg-redmargin/5 px-4 py-3 text-sm font-semibold text-redmargin">{{ error }}</p>
      </div>

      <div class="mt-6 grid gap-3 sm:grid-cols-3">
        <div class="rounded-2xl border border-ink/10 bg-white p-5">
          <FileUp class="h-6 w-6 text-pen" />
          <h2 class="mt-3 font-display text-lg font-extrabold">1. Upload PDF</h2>
          <p class="mt-1 text-sm leading-relaxed text-ink/60">Choose the question paper PDF you want to convert.</p>
        </div>
        <div class="rounded-2xl border border-ink/10 bg-white p-5">
          <Clock3 class="h-6 w-6 text-pen" />
          <h2 class="mt-3 font-display text-lg font-extrabold">2. Extract questions</h2>
          <p class="mt-1 text-sm leading-relaxed text-ink/60">The paper is extracted with the existing upload endpoint — nothing new added.</p>
        </div>
        <div class="rounded-2xl border border-ink/10 bg-white p-5">
          <MonitorPlay class="h-6 w-6 text-pen" />
          <h2 class="mt-3 font-display text-lg font-extrabold">3. Review, then test</h2>
          <p class="mt-1 text-sm leading-relaxed text-ink/60">Check every question in Review, then use it in the test from there.</p>
        </div>
      </div>
    </main>
  </div>
</template>
