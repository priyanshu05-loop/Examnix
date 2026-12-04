<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue"
import { RouterLink, useRoute, useRouter } from "vue-router"
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleAlert, FileText, LoaderCircle, Printer, Search, Sparkles, Star, UploadCloud, X } from "lucide-vue-next"
import AppNav from "@/components/AppNav.vue"
import MathText from "@/components/MathText.vue"
import { platformApiUrl } from "@/lib/platformApi"
import { extractPdfPages } from "@/lib/pdf"
import { needsOcr, ocrPdf } from "@/lib/ocr"
import { runAgentExtract, type AgentJobState, type AgentProgress } from "@/lib/agentExtract"
import { loadProviders, type ProviderEntry } from "@/lib/providers"
import { getDB } from "@/lib/db"
import type { UniversalQuestion } from "@/types"

type Membership = { role: string; institute: { id: string; name: string } }
type SessionInfo = { user: { id: string; name: string; email: string }; memberships: Membership[] }
type BankQuestion = {
  id: string; boardName: string; boardCode: string; standard: number; stream: string | null
  medium: string; subjectName: string; subjectCode: string | null; chapterName: string | null
  chapterNumber: number | null; topic: string | null; originalText: string; formattedText: string | null
  questionType: string; marks: number; difficulty: string | null; yearAsked: number[]
  questionNumber: string | null; options: unknown; subQuestions: unknown; answerText: string | null
  solutionText: string | null; solutionSteps: unknown; acceptedAnswers: string[]
  markingScheme: unknown; status: string; tags: string[]; isFavorite: boolean
  sources: SourceRecord[]; media: MediaRecord[]
}
type SourceRecord = {
  id?: string; sourceType: string; year: number | null; examSession: string | null; paperName: string | null
  questionPaperCode: string | null; originalFileName: string | null; pageNumber: number | null
}
type MediaRecord = { kind: string; url: string; label: string | null }
type ExtractedQuestion = UniversalQuestion & {
  subQuestions?: { text: string; marks?: number }[]
  markingScheme?: unknown
  media?: MediaRecord[]
}
type PaperQuestion = { id?: string; sourceQuestionId?: string | null; questionSnapshot: Record<string, unknown>; position: number; section: string | null }
type GeneratedPaper = {
  id: string; title: string; standard: number; stream: string | null; subjectName: string
  medium: string; totalMarks: number; durationMinutes: number; mode: string; instructions: string | null
  header: string | null; footer: string | null; createdAt: string; createdBy?: { name: string }; questions: PaperQuestion[]
}
type Stats = { total: number; approved: number; pending: number; subjects: number; chapters: number; importedPapers: number; generatedPapers: number }

const route = useRoute()
const router = useRouter()
const session = ref<SessionInfo | null>(null)
const instituteId = ref("")
const loading = ref(false)
const busy = ref(false)
const error = ref("")
const notice = ref("")
const stats = ref<Stats>({ total: 0, approved: 0, pending: 0, subjects: 0, chapters: 0, importedPapers: 0, generatedPapers: 0 })
const questions = ref<BankQuestion[]>([])
const selectedQuestionMap = ref(new Map<string, BankQuestion>())
const selectedOrder = ref<string[]>([])
const selectedSections = ref<Record<string, string>>({})
const selectedNumbers = ref<Record<string, string>>({})
const topicWise = ref(false)
const showQuestionOptions = ref(true)
const showQuestionSolutions = ref(false)
const selectedChapter = ref("")
const questionPageSize = ref(50)
const pdfSettingsOpen = ref(false)
const pdfExportTarget = ref<GeneratedPaper | null>(null)
const pdfExportMode = ref<"paper" | "answers" | "solutions">("paper")
const pdfSettings = reactive({
  instituteName: "",
  testName: "Maharashtra Board Practice Paper",
  examDate: new Date().toISOString().slice(0, 10),
  durationLabel: "3 Hours",
  hideDateTime: false,
  watermarkMode: "logo" as "logo" | "text",
  watermarkText: "",
  watermarkLogo: "",
  withBorder: true,
  optionLabels: "letters" as "letters" | "numbers",
  numberingStyle: "number" as "number" | "question",
  wishingText: "",
  paperSet: "1",
  twoColumns: false,
  showRemarks: false,
  hideMarks: false,
  savePaper: true,
})
const generatedPapers = ref<GeneratedPaper[]>([])
const selectedIds = ref(new Set<string>())
const page = ref(1)
const pageCount = ref(1)
const questionTotal = ref(0)
const search = ref("")
const statusFilter = ref("")
const classFilter = ref("")
const subjectFilter = ref("")
const typeFilter = ref("")
const streamFilter = ref("")
const mediumFilter = ref("")
const chapterFilter = ref("")
const topicFilter = ref("")
const difficultyFilter = ref("")
const marksFilter = ref("")
const yearFilter = ref("")
const sourceTypeFilter = ref("")
const selectedQuestion = ref<BankQuestion | null>(null)
const providers = ref<ProviderEntry[]>([])
const extractionProgress = ref<AgentProgress[]>([])
const extractedQuestions = ref<ExtractedQuestion[]>([])
const extractionError = ref("")
const generatedUnmet = ref<string[]>([])
const previewPaper = ref<GeneratedPaper | null>(null)
const printMode = ref<"paper" | "answers" | "solutions">("paper")

const upload = reactive({
  file: null as File | null,
  standard: 10,
  stream: "",
  subject: "",
  medium: "English",
  year: new Date().getFullYear() - 1,
  session: "March",
  paperCode: "",
  providerId: "",
  model: "",
})
const generator = reactive({
  mode: "manual" as "manual" | "automatic",
  standard: 10,
  stream: "",
  subjectName: "",
  medium: "English",
  chapters: [] as string[],
  totalMarks: 80,
  questionCount: 20,
  questionTypes: [] as string[],
  difficultyDistribution: { easy: 30, medium: 50, hard: 20 },
  marksDistribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 8: 0, 10: 0 },
  chapterDistribution: [] as { chapter: string; percentage: number }[],
  yearFrom: "",
  yearTo: "",
  sourceType: "",
  header: "",
  footer: "",
  durationMinutes: 180,
  title: "Maharashtra Board Practice Paper",
  instructions: "All questions are compulsory unless otherwise stated.",
})
const paperQuery = ref("")
const chapters = ref<{ chapterName: string | null; chapterNumber: number | null; subjectName: string }[]>([])
const availableSubjects = ref<{ subjectName: string; standard: number; stream: string | null; medium: string }[]>([])
const subjectTabs = computed(() => availableSubjects.value.filter((subject) =>
  subject.standard === generator.standard &&
  (!generator.stream || subject.stream === generator.stream) &&
  subject.medium === generator.medium))
const hasWriteAccess = computed(() => ["OWNER", "ADMIN", "CONDUCTOR"].includes(activeMembership.value?.role || ""))
const activeMembership = computed(() => session.value?.memberships.find((item) => item.institute.id === instituteId.value) || null)
const memberships = computed(() => session.value?.memberships || [])
const isDashboard = computed(() => route.path === "/question-bank")
const isUpload = computed(() => route.path === "/question-bank/upload")
const isQuestions = computed(() => route.path === "/question-bank/questions")
const isQuestionDetail = computed(() => route.path.startsWith("/question-bank/questions/"))
const isGenerator = computed(() => route.path === "/question-bank/generator")
const isPapers = computed(() => route.path === "/question-bank/generated-papers")
const selectedMarks = computed(() => [...selectedQuestionMap.value.values()].reduce((sum, question) => sum + question.marks, 0))
const orderedSelectedQuestions = computed(() => selectedOrder.value
  .map((id) => selectedQuestionMap.value.get(id))
  .filter((question): question is BankQuestion => !!question))
const displayedQuestions = computed(() => {
  if (!topicWise.value) return questions.value
  return [...questions.value].sort((left, right) =>
    `${left.chapterName || ""} ${left.topic || ""}`.localeCompare(`${right.chapterName || ""} ${right.topic || ""}`) ||
    (left.questionNumber || "").localeCompare(right.questionNumber || "", undefined, { numeric: true }))
})
const uploadProvider = computed(() => providers.value.find((provider) => provider.id === upload.providerId))
const canSaveGenerated = computed(() => selectedIds.value.size > 0 && generatedUnmet.value.length === 0)
const navItems = [
  { title: "Question Bank", to: "/question-bank", icon: BookOpen },
  { title: "Upload Question Paper", to: "/question-bank/upload", icon: UploadCloud },
  { title: "All Questions", to: "/question-bank/questions", icon: FileText },
  { title: "Generate Paper", to: "/question-bank/generator", icon: Sparkles },
  { title: "Generated Papers", to: "/question-bank/generated-papers", icon: Printer },
]

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(platformApiUrl(path), {
    credentials: "same-origin",
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  })
  const result = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

function institutePath(path: string): string {
  return `/api/platform/question-bank/${encodeURIComponent(instituteId.value)}${path}`
}

function clearMessages() {
  error.value = ""
  notice.value = ""
}

async function loadSession() {
  loading.value = true
  try {
    session.value = await api<SessionInfo>("/api/platform/me")
    if (!session.value.memberships.length) throw new Error("Join or create an institute to use the question bank.")
    instituteId.value = session.value.memberships[0].institute.id
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason)
    if (/sign in/i.test(message)) {
      await router.replace("/platform/sign-in")
      return null
    }
    error.value = message
  } finally {
    loading.value = false
  }
}

async function loadStats() {
  if (!instituteId.value) return
  stats.value = await api<Stats>(institutePath("/stats"))
}

async function loadQuestions() {
  if (!instituteId.value) return
  loading.value = true
  clearMessages()
  try {
    const params = new URLSearchParams({ page: String(page.value), pageSize: isGenerator.value ? "100" : "20" })
    if (isGenerator.value) params.set("pageSize", String(questionPageSize.value))
    if (search.value.trim()) params.set("q", search.value.trim())
    if (isGenerator.value) {
      params.set("status", "APPROVED")
      params.set("activeOnly", "true")
      params.set("class", String(generator.standard))
      if (generator.subjectName.trim()) params.set("subject", generator.subjectName.trim())
      params.set("medium", generator.medium)
      if (generator.stream) params.set("stream", generator.stream)
      if (generator.questionTypes.length) params.set("type", generator.questionTypes.join(","))
      if (selectedChapter.value) params.set("chapter", selectedChapter.value)
    } else {
      if (statusFilter.value) params.set("status", statusFilter.value)
      if (classFilter.value) params.set("class", classFilter.value)
      if (subjectFilter.value) params.set("subject", subjectFilter.value)
      if (typeFilter.value) params.set("type", typeFilter.value)
      if (streamFilter.value) params.set("stream", streamFilter.value)
      if (mediumFilter.value) params.set("medium", mediumFilter.value)
      if (chapterFilter.value) params.set("chapter", chapterFilter.value)
      if (topicFilter.value) params.set("topic", topicFilter.value)
      if (difficultyFilter.value) params.set("difficulty", difficultyFilter.value)
      if (marksFilter.value) params.set("marks", marksFilter.value)
      if (yearFilter.value) params.set("year", yearFilter.value)
      if (sourceTypeFilter.value) params.set("sourceType", sourceTypeFilter.value)
    }
    const result = await api<{ questions: BankQuestion[]; total: number; pageCount: number }>(institutePath(`/questions?${params}`))
    questions.value = result.questions
    questionTotal.value = result.total
    pageCount.value = Math.max(1, result.pageCount)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function loadPapers() {
  if (!instituteId.value) return
  loading.value = true
  clearMessages()
  try {
    const result = await api<{ papers: GeneratedPaper[] }>(institutePath("/papers?pageSize=100"))
    generatedPapers.value = result.papers.filter((paper) => paper.title.toLowerCase().includes(paperQuery.value.toLowerCase()))
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function loadChapters() {
  if (!instituteId.value || !generator.subjectName) {
    chapters.value = []
    return
  }
  try {
    const params = new URLSearchParams({ class: String(generator.standard), subject: generator.subjectName })
    const result = await api<{ chapters: typeof chapters.value }>(institutePath(`/chapters?${params}`))
    chapters.value = result.chapters
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadGeneratorSubjects() {
  if (!instituteId.value) return
  try {
    const result = await api<{ subjects: typeof availableSubjects.value }>(institutePath("/subjects"))
    availableSubjects.value = result.subjects
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function chooseGeneratorSubject(subject: typeof availableSubjects.value[number]) {
  if (subject.subjectName === generator.subjectName && subject.stream === (generator.stream || null) && subject.medium === generator.medium) return
  if (selectedIds.value.size && !window.confirm("Changing subject clears the current paper selection. Continue?")) return
  selectedIds.value = new Set()
  selectedOrder.value = []
  selectedQuestionMap.value = new Map()
  selectedSections.value = {}
  selectedNumbers.value = {}
  generatedUnmet.value = []
  generator.subjectName = subject.subjectName
  generator.stream = subject.stream || ""
  generator.medium = subject.medium
  selectedChapter.value = ""
  page.value = 1
}

async function loadQuestionDetail() {
  const id = String(route.params.id || "")
  if (!id || !instituteId.value) return
  loading.value = true
  clearMessages()
  try {
    const result = await api<{ question: BankQuestion }>(institutePath(`/questions/${encodeURIComponent(id)}`))
    selectedQuestion.value = result.question
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

async function refreshForRoute() {
  if (!instituteId.value) return
  if (isDashboard.value) {
    try { await loadStats() } catch (reason) { error.value = reason instanceof Error ? reason.message : String(reason) }
  } else if (isQuestions.value || isGenerator.value) {
    if (isGenerator.value) await Promise.all([loadQuestions(), loadChapters(), loadGeneratorSubjects()])
    else await loadQuestions()
  } else if (isQuestionDetail.value) {
    await loadQuestionDetail()
  } else if (isPapers.value) {
    await loadPapers()
  } else if (isUpload.value) {
    providers.value = loadProviders()
    if (!upload.providerId) upload.providerId = providers.value[0]?.id || ""
    if (!upload.model) upload.model = uploadProvider.value?.model || uploadProvider.value?.models[0] || ""
  }
}

onMounted(async () => {
  await loadSession()
  await refreshForRoute()
})
watch(() => route.fullPath, () => { void refreshForRoute() })
watch(instituteId, () => { void refreshForRoute() })
watch([search, statusFilter, classFilter, subjectFilter, typeFilter, streamFilter, mediumFilter, chapterFilter, topicFilter, difficultyFilter, marksFilter, yearFilter, sourceTypeFilter, questionPageSize], () => {
  if (isQuestions.value || isGenerator.value) {
    page.value = 1
    void loadQuestions()
  }
})
watch([() => generator.subjectName, () => generator.standard, () => generator.stream, () => generator.medium], () => {
  void loadChapters()
  if (isGenerator.value && generator.mode === "manual") void loadQuestions()
})
watch(paperQuery, () => { if (isPapers.value) void loadPapers() })
watch(() => upload.providerId, () => {
  const provider = providers.value.find((entry) => entry.id === upload.providerId)
  upload.model = provider?.model || provider?.models[0] || ""
})

function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    error.value = "Choose a PDF file."
    return
  }
  if (file.size > 20 * 1024 * 1024) {
    error.value = "PDF files must be 20 MB or smaller."
    return
  }
  upload.file = file
  clearMessages()
}

function addExtractedSubQuestion(question: ExtractedQuestion) {
  question.subQuestions = [...(question.subQuestions || []), { text: "", marks: undefined }]
}

function updateSubQuestionMarks(question: ExtractedQuestion, index: number, event: Event) {
  const raw = (event.target as HTMLInputElement).value.trim()
  const subQuestion = question.subQuestions?.[index]
  if (!subQuestion) return
  if (!raw) {
    delete subQuestion.marks
    return
  }
  const marks = Number(raw)
  if (!Number.isFinite(marks) || marks <= 0) {
    extractionError.value = "Subquestion marks must be greater than zero."
    return
  }
  subQuestion.marks = marks
}

function updateExtractedMarkingScheme(question: ExtractedQuestion, event: Event) {
  try {
    question.markingScheme = JSON.parse((event.target as HTMLTextAreaElement).value)
    extractionError.value = ""
  } catch {
    extractionError.value = "Enter valid JSON for the marking scheme."
  }
}

function addExtractedMedia(question: ExtractedQuestion, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!file.type.startsWith("image/") || file.size > 1024 * 1024) {
    extractionError.value = "Choose an image no larger than 1 MB."
    input.value = ""
    return
  }
  const reader = new FileReader()
  reader.onerror = () => { extractionError.value = "The selected image could not be read." }
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      extractionError.value = "The selected image could not be read."
      return
    }
    question.media = [...(question.media || []), { kind: "diagram", url: reader.result, label: file.name }]
    input.value = ""
  }
  reader.readAsDataURL(file)
}

function toBankQuestion(question: ExtractedQuestion, index: number, status: "DRAFT" | "APPROVED") {
  return {
    boardName: "Maharashtra State Board",
    boardCode: "MSBSHSE",
    standard: upload.standard,
    stream: upload.stream || null,
    medium: upload.medium,
    subjectName: upload.subject,
    originalText: question.text,
    formattedText: question.textAlt || null,
    language: upload.medium.toLowerCase() === "english" ? "en" : upload.medium.toLowerCase(),
    questionType: question.type,
    marks: question.marks,
    difficulty: question.difficulty,
    yearAsked: upload.year ? [upload.year] : [],
    examType: "Board Examination",
    questionNumber: String(question.number || index + 1),
    options: question.options,
    subQuestions: question.subQuestions || [],
    answerText: question.answer?.trim() || null,
    acceptedAnswers: question.answers || [],
    solutionText: question.explanation || null,
    tags: question.tags || [],
    status,
    markingScheme: question.markingScheme || {},
    media: [
      ...(question.diagrams || []).map((url) => ({ kind: "diagram", url, label: null })),
      ...(question.media || []),
    ],
    source: {
      sourceType: "Board Paper",
      year: upload.year || null,
      examSession: upload.session || null,
      paperName: `${upload.subject} ${upload.standard} ${upload.year}`,
      questionPaperCode: upload.paperCode || null,
      originalFileName: upload.file?.name || null,
      pageNumber: question.pageNo || null,
    },
  }
}

async function extractPaper() {
  clearMessages()
  extractionError.value = ""
  extractedQuestions.value = []
  if (!upload.file) { extractionError.value = "Select a board paper PDF first."; return }
  if (!upload.subject.trim()) { extractionError.value = "Enter the subject before extracting questions."; return }
  const provider = uploadProvider.value
  if (!provider || !upload.model) {
    extractionError.value = "Set up an AI provider and model in the existing Extract page, then return here."
    return
  }
  busy.value = true
  try {
    let pages = await extractPdfPages(await upload.file.arrayBuffer())
    if (needsOcr(pages)) pages = await ocrPdf(upload.file)
    const allProviders = providers.value.map((entry) => ({
      ...entry,
      model: entry.id === provider.id ? upload.model : (entry.model || entry.models[0] || ""),
    }))
    const jobId = `${upload.file.name}__${upload.file.size}`
    const checkpoint = await getDB().extractJobs.get(jobId)
    const resumeState = checkpoint && !checkpoint.done && checkpoint.pages.length === pages.length
      ? checkpoint as unknown as AgentJobState
      : null
    const result = await runAgentExtract({
      jobId,
      pages,
      entry: { ...provider, model: upload.model },
      allProviders,
      delayMs: 1500,
      resumeState,
      onProgress: (progress) => { extractionProgress.value = progress },
      onCheckpoint: async (state) => {
        await getDB().extractJobs.put({ ...state, results: state.results })
      },
      signal: new AbortController().signal,
    })
    extractedQuestions.value = result.paper.questions
    if (!result.paper.questions.length) throw new Error("No questions were extracted. Try OCR or use the existing Extract page to review the PDF.")
    notice.value = `Extracted ${result.paper.questions.length} questions. Review them below before saving.`
  } catch (reason) {
    extractionError.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function saveExtracted(status: "DRAFT" | "APPROVED") {
  if (!extractedQuestions.value.length) return
  clearMessages()
  busy.value = true
  try {
    const result = await api<{ count: number; linkedSources: number }>(institutePath("/questions"), {
      method: "POST",
      body: JSON.stringify({ questions: extractedQuestions.value.map((question, index) => toBankQuestion(question, index, status)) }),
    })
    notice.value = `${result.count} new questions saved as ${status === "APPROVED" ? "approved" : "draft"}.${result.linkedSources ? ` Linked ${result.linkedSources} exact duplicates to their existing questions.` : ""}`
    extractedQuestions.value = []
    if (isDashboard.value) await loadStats()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function saveQuestion() {
  if (!selectedQuestion.value) return
  clearMessages()
  busy.value = true
  try {
    const question = selectedQuestion.value
    await api(institutePath(`/questions/${encodeURIComponent(question.id)}`), {
      method: "PUT",
      body: JSON.stringify({
        ...question,
        questionType: question.questionType,
        source: question.sources?.[0] || {},
      }),
    })
    notice.value = "Question updated."
    await loadQuestionDetail()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function setQuestionStatus(question: BankQuestion, status: "APPROVED" | "REJECTED") {
  clearMessages()
  try {
    await api(institutePath(`/questions/${encodeURIComponent(question.id)}`), {
      method: "PUT",
      body: JSON.stringify({ ...question, status, source: question.sources?.[0] || {} }),
    })
    notice.value = status === "APPROVED" ? "Question approved." : "Question rejected."
    if (isQuestionDetail.value) await loadQuestionDetail()
    else { await loadQuestions(); await loadStats() }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function deleteQuestion(question: BankQuestion) {
  if (!window.confirm("Delete this question permanently?")) return
  try {
    await api(institutePath(`/questions/${encodeURIComponent(question.id)}`), { method: "DELETE", body: "{}" })
    notice.value = "Question deleted."
    if (isQuestionDetail.value) await router.push("/question-bank/questions")
    else await loadQuestions()
    await loadStats()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function toggleFavorite(question: BankQuestion) {
  try {
    const result = await api<{ favorite: boolean }>(institutePath(`/questions/${encodeURIComponent(question.id)}/favorite`), {
      method: "POST",
      body: "{}",
    })
    question.isFavorite = result.favorite
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function updateChapterSelection(chapterName: string, checked: boolean) {
  const selected = new Set(generator.chapters)
  if (checked) selected.add(chapterName)
  else selected.delete(chapterName)
  generator.chapters = [...selected]
  const equalShare = generator.chapters.length ? Math.floor(100 / generator.chapters.length) : 0
  let remainder = 100 - equalShare * generator.chapters.length
  generator.chapterDistribution = generator.chapters.map((chapter) => ({
    chapter,
    percentage: equalShare + (remainder-- > 0 ? 1 : 0),
  }))
}

function chooseChapter(chapterName: string) {
  selectedChapter.value = selectedChapter.value === chapterName ? "" : chapterName
  page.value = 1
  void loadQuestions()
}

function updateWatermarkLogo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!file.type.startsWith("image/") || file.size > 2 * 1024 * 1024) {
    error.value = "Choose an image no larger than 2 MB for the watermark."
    input.value = ""
    return
  }
  const reader = new FileReader()
  reader.onerror = () => { error.value = "The selected watermark image could not be read." }
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      error.value = "The selected watermark image could not be read."
      return
    }
    pdfSettings.watermarkLogo = reader.result
  }
  reader.readAsDataURL(file)
}

function updateQuestionJson(field: "subQuestions" | "solutionSteps" | "markingScheme", event: Event) {
  if (!selectedQuestion.value) return
  const raw = (event.target as HTMLTextAreaElement).value
  try {
    selectedQuestion.value[field] = JSON.parse(raw)
    clearMessages()
  } catch {
    error.value = `Enter valid JSON for ${field}.`
  }
}

function addQuestionMedia(event: Event) {
  if (!selectedQuestion.value) return
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!file.type.startsWith("image/") || file.size > 1024 * 1024) {
    error.value = "Choose an image no larger than 1 MB."
    input.value = ""
    return
  }
  const reader = new FileReader()
  reader.onerror = () => { error.value = "The selected image could not be read." }
  reader.onload = () => {
    if (typeof reader.result !== "string" || !selectedQuestion.value) {
      error.value = "The selected image could not be read."
      return
    }
    selectedQuestion.value.media = [...selectedQuestion.value.media, {
      kind: "diagram",
      url: reader.result,
      label: file.name,
    }]
    input.value = ""
  }
  reader.readAsDataURL(file)
}

async function bulkAction(action: "bulk-approve" | "bulk-delete") {
  const ids = [...selectedIds.value]
  if (!ids.length) return
  if (action === "bulk-delete" && !window.confirm(`Delete ${ids.length} selected questions?`)) return
  try {
    const result = await api<{ approved?: number; deleted?: number }>(institutePath(`/questions/${action}`), {
      method: "POST",
      body: JSON.stringify({ ids }),
    })
    notice.value = action === "bulk-approve" ? `${result.approved} questions approved.` : `${result.deleted} questions deleted.`
    selectedIds.value.clear()
    selectedQuestionMap.value.clear()
    await loadQuestions()
    await loadStats()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function toggleSelected(question: BankQuestion) {
  const next = new Set(selectedIds.value)
  const nextMap = new Map(selectedQuestionMap.value)
  if (next.has(question.id)) {
    next.delete(question.id)
    nextMap.delete(question.id)
  } else {
    next.add(question.id)
    nextMap.set(question.id, question)
    selectedOrder.value = [...selectedOrder.value, question.id]
    selectedNumbers.value = { ...selectedNumbers.value, [question.id]: question.questionNumber || String(selectedOrder.value.length) }
  }
  selectedIds.value = next
  selectedQuestionMap.value = nextMap
  if (!next.has(question.id)) selectedOrder.value = selectedOrder.value.filter((id) => id !== question.id)
}

function moveSelected(questionId: string, offset: number) {
  const order = [...selectedOrder.value]
  const index = order.indexOf(questionId)
  const target = index + offset
  if (index < 0 || target < 0 || target >= order.length) return
  const [moved] = order.splice(index, 1)
  order.splice(target, 0, moved)
  selectedOrder.value = order
}

async function generateAutomaticPaper() {
  clearMessages()
  generatedUnmet.value = []
  selectedIds.value.clear()
  busy.value = true
  try {
    const result = await api<{ questions: BankQuestion[]; complete: boolean; unmetRequirements: string[] }>(institutePath("/generate"), {
      method: "POST",
      body: JSON.stringify({
        standard: generator.standard,
        stream: generator.stream || null,
        subjectName: generator.subjectName,
        medium: generator.medium,
        chapters: generator.chapters,
        totalMarks: generator.totalMarks,
        questionCount: generator.questionCount,
        questionTypes: generator.questionTypes,
        difficultyDistribution: generator.difficultyDistribution,
        marksDistribution: generator.marksDistribution,
        chapterDistribution: generator.chapterDistribution,
        yearFrom: generator.yearFrom || null,
        yearTo: generator.yearTo || null,
        sourceType: generator.sourceType || null,
      }),
    })
    selectedQuestionMap.value = new Map(result.questions.map((question) => [question.id, question]))
    selectedIds.value = new Set(result.questions.map((question) => question.id))
    selectedOrder.value = result.questions.map((question) => question.id)
    selectedSections.value = {}
    selectedNumbers.value = Object.fromEntries(result.questions.map((question, index) => [question.id, question.questionNumber || String(index + 1)]))
    generatedUnmet.value = result.unmetRequirements
    if (!result.complete) error.value = "The generator could not satisfy every requirement. Review the details below before saving."
    else notice.value = "A complete paper selection is ready to preview and save."
    await loadQuestions()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function savePaper(mode: "MANUAL" | "AUTOMATIC" = "MANUAL") {
  if (!selectedIds.value.size || generatedUnmet.value.length) return null
  const selectedQuestions = orderedSelectedQuestions.value
  const marks = selectedQuestions.reduce((sum, question) => sum + question.marks, 0)
  if (mode === "MANUAL" && Math.abs(marks - generator.totalMarks) > 0.0001) {
    error.value = `Selected questions total ${marks} marks, but the target is ${generator.totalMarks}. Adjust the selection before saving.`
    return null
  }
  try {
    const result = await api<{ paper: GeneratedPaper }>(institutePath("/papers"), {
      method: "POST",
      body: JSON.stringify({
        title: pdfSettings.testName || generator.title,
        standard: generator.standard,
        stream: generator.stream || null,
        subjectName: generator.subjectName,
        medium: generator.medium,
        totalMarks: marks,
        durationMinutes: generator.durationMinutes,
        mode,
        instructions: generator.instructions,
        header: pdfSettings.instituteName || generator.header || activeMembership.value?.institute.name || "",
        footer: pdfSettings.wishingText || generator.footer || "",
        questionIds: selectedOrder.value,
        questionSections: selectedOrder.value.map((questionId) => ({
          questionId,
          section: selectedSections.value[questionId] || null,
          questionNumber: selectedNumbers.value[questionId] || null,
        })),
      }),
    })
    notice.value = "Paper saved. Its question content is now stored as a snapshot."
    previewPaper.value = result.paper
    void loadStats()
    return result.paper
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
    return null
  }
}

function openPdfSettings(paper: GeneratedPaper | null = null, mode: "paper" | "answers" | "solutions" = "paper") {
  pdfExportTarget.value = paper
  pdfExportMode.value = mode
  pdfSettings.instituteName = paper?.header || activeMembership.value?.institute.name || generator.header || ""
  pdfSettings.testName = paper?.title || generator.title
  pdfSettings.examDate = new Date().toISOString().slice(0, 10)
  pdfSettings.durationLabel = paper ? `${paper.durationMinutes} Minutes` : `${generator.durationMinutes / 60} Hours`
  pdfSettings.wishingText = paper?.footer || generator.footer
  pdfSettingsOpen.value = true
}

function transientPaper(): GeneratedPaper {
  const questions = orderedSelectedQuestions.value.map((question, index): PaperQuestion => ({
    sourceQuestionId: question.id,
    position: index,
    section: selectedSections.value[question.id] || null,
    questionSnapshot: {
      id: question.id,
      board: { name: question.boardName, code: question.boardCode },
      class: question.standard,
      stream: question.stream,
      medium: question.medium,
      subject: { name: question.subjectName, code: question.subjectCode },
      chapter: question.chapterName ? { name: question.chapterName, chapterNumber: question.chapterNumber } : null,
      topic: question.topic,
      questionText: { original: question.originalText, formatted: question.formattedText },
      questionType: question.questionType,
      marks: question.marks,
      difficulty: question.difficulty,
      questionNumber: selectedNumbers.value[question.id] || String(index + 1),
      options: question.options,
      subQuestions: question.subQuestions,
      answer: { text: question.answerText, acceptedAnswers: question.acceptedAnswers },
      solution: { text: question.solutionText, steps: question.solutionSteps },
      markingScheme: question.markingScheme,
      tags: question.tags,
      media: question.media,
      source: question.sources,
    },
  }))
  return {
    id: "",
    title: pdfSettings.testName || generator.title,
    standard: generator.standard,
    stream: generator.stream || null,
    subjectName: generator.subjectName,
    medium: generator.medium,
    totalMarks: selectedMarks.value,
    durationMinutes: generator.durationMinutes,
    mode: generator.mode.toUpperCase(),
    instructions: generator.instructions,
    header: pdfSettings.instituteName || activeMembership.value?.institute.name || "",
    footer: pdfSettings.wishingText || "",
    createdAt: new Date().toISOString(),
    questions,
  }
}

async function exportConfiguredPaper() {
  if (!pdfExportTarget.value && (!selectedIds.value.size || generatedUnmet.value.length)) return
  if (!pdfExportTarget.value && selectedMarks.value !== generator.totalMarks) {
    error.value = `Selected questions total ${selectedMarks.value} marks; set the target to match before exporting.`
    return
  }
  busy.value = true
  try {
    let paper = pdfExportTarget.value
    if (!paper) {
      paper = pdfSettings.savePaper ? await savePaper(generator.mode === "automatic" ? "AUTOMATIC" : "MANUAL") : transientPaper()
    }
    if (paper) {
      pdfSettingsOpen.value = false
      await downloadPaperPdf(paper, pdfExportMode.value)
    }
  } finally {
    busy.value = false
  }
}

async function previewStoredPaper(paper: GeneratedPaper) {
  try {
    const result = await api<{ paper: GeneratedPaper }>(institutePath(`/papers/${encodeURIComponent(paper.id)}`))
    previewPaper.value = result.paper
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function duplicatePaper(paper: GeneratedPaper) {
  try {
    const result = await api<{ paper: GeneratedPaper }>(institutePath(`/papers/${encodeURIComponent(paper.id)}/duplicate`), { method: "POST", body: "{}" })
    notice.value = "Paper duplicated from its saved snapshot."
    await loadPapers()
    previewPaper.value = result.paper
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function deletePaper(paper: GeneratedPaper) {
  if (!window.confirm(`Delete "${paper.title}"?`)) return
  try {
    await api(institutePath(`/papers/${encodeURIComponent(paper.id)}`), { method: "DELETE", body: "{}" })
    notice.value = "Generated paper deleted."
    await loadPapers()
    await loadStats()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function editPaper(paper: GeneratedPaper) {
  generator.standard = paper.standard
  generator.stream = paper.stream || ""
  generator.subjectName = paper.subjectName
  generator.medium = paper.medium
  generator.totalMarks = paper.totalMarks
  generator.questionCount = paper.questions.length
  generator.durationMinutes = paper.durationMinutes
  generator.title = `${paper.title} (regenerated)`
  generator.instructions = paper.instructions || ""
  generator.header = paper.header || ""
  generator.footer = paper.footer || ""
  generator.mode = "automatic"
  generatedUnmet.value = []
  const snapshots = paper.questions.flatMap((item) => {
    const snapshot = item.questionSnapshot
    const id = item.sourceQuestionId || (typeof snapshot.id === "string" ? snapshot.id : "")
    if (!id) return []
    const board = snapshot.board && typeof snapshot.board === "object" ? snapshot.board as Record<string, unknown> : {}
    const subject = snapshot.subject && typeof snapshot.subject === "object" ? snapshot.subject as Record<string, unknown> : {}
    const chapter = snapshot.chapter && typeof snapshot.chapter === "object" ? snapshot.chapter as Record<string, unknown> : {}
    const questionText = snapshot.questionText && typeof snapshot.questionText === "object" ? snapshot.questionText as Record<string, unknown> : {}
    const answer = snapshot.answer && typeof snapshot.answer === "object" ? snapshot.answer as Record<string, unknown> : {}
    const solution = snapshot.solution && typeof snapshot.solution === "object" ? snapshot.solution as Record<string, unknown> : {}
    const sources = Array.isArray(snapshot.source) ? snapshot.source as SourceRecord[] : []
    const media = Array.isArray(snapshot.media) ? snapshot.media as MediaRecord[] : []
    const question: BankQuestion = {
      id,
      boardName: String(board.name || "Maharashtra State Board"),
      boardCode: String(board.code || "MSBSHSE"),
      standard: Number(snapshot.class || paper.standard),
      stream: typeof snapshot.stream === "string" ? snapshot.stream : paper.stream,
      medium: String(snapshot.medium || paper.medium),
      subjectName: String(subject.name || paper.subjectName),
      subjectCode: typeof subject.code === "string" ? subject.code : null,
      chapterName: typeof chapter.name === "string" ? chapter.name : null,
      chapterNumber: typeof chapter.chapterNumber === "number" ? chapter.chapterNumber : null,
      topic: typeof snapshot.topic === "string" ? snapshot.topic : null,
      originalText: String(questionText.original || ""),
      formattedText: typeof questionText.formatted === "string" ? questionText.formatted : null,
      questionType: String(snapshot.questionType || "other"),
      marks: Number(snapshot.marks || 0),
      difficulty: typeof snapshot.difficulty === "string" ? snapshot.difficulty : null,
      yearAsked: [],
      questionNumber: typeof snapshot.questionNumber === "string" ? snapshot.questionNumber : null,
      options: snapshot.options ?? [],
      subQuestions: snapshot.subQuestions ?? [],
      answerText: typeof answer.text === "string" ? answer.text : null,
      solutionText: typeof solution.text === "string" ? solution.text : null,
      solutionSteps: solution.steps ?? [],
      acceptedAnswers: Array.isArray(answer.acceptedAnswers) ? answer.acceptedAnswers as string[] : [],
      markingScheme: snapshot.markingScheme ?? {},
      status: "APPROVED",
      tags: Array.isArray(snapshot.tags) ? snapshot.tags as string[] : [],
      isFavorite: false,
      sources,
      media,
    }
    return [{ id, question, section: item.section }]
  })
  selectedQuestionMap.value = new Map(snapshots.map((item) => [item.id, item.question]))
  selectedOrder.value = snapshots.map((item) => item.id)
  selectedIds.value = new Set(selectedOrder.value)
  selectedSections.value = Object.fromEntries(snapshots.map((item) => [item.id, item.section || ""]))
  selectedNumbers.value = Object.fromEntries(snapshots.map((item, index) => [item.id, item.question.questionNumber || String(index + 1)]))
  previewPaper.value = null
  void router.push("/question-bank/generator")
}

function getSnapshot(paperQuestion: PaperQuestion): Record<string, unknown> {
  return paperQuestion.questionSnapshot || {}
}

function snapshotText(paperQuestion: PaperQuestion): string {
  const snapshot = getSnapshot(paperQuestion)
  const questionText = snapshot.questionText
  if (questionText && typeof questionText === "object" && "original" in questionText) return String((questionText as { original?: unknown }).original || "")
  return String(snapshot.originalText || "")
}

function snapshotAnswer(paperQuestion: PaperQuestion): string {
  const snapshot = getSnapshot(paperQuestion)
  const answer = snapshot.answer
  if (answer && typeof answer === "object" && "text" in answer) return String((answer as { text?: unknown }).text || "")
  return String(snapshot.answerText || "")
}

function snapshotSolution(paperQuestion: PaperQuestion): string {
  const snapshot = getSnapshot(paperQuestion)
  const solution = snapshot.solution
  if (solution && typeof solution === "object" && "text" in solution) return String((solution as { text?: unknown }).text || "")
  return String(snapshot.solutionText || "")
}

function snapshotQuestionNumber(paperQuestion: PaperQuestion, index: number): string {
  const number = getSnapshot(paperQuestion).questionNumber
  const resolved = typeof number === "string" && number.trim() ? number : String(index + 1)
  return pdfSettings.numberingStyle === "question" && !/^q\.?\s*/i.test(resolved) ? `Q. ${resolved}` : resolved
}

function pdfOptionLabel(index: number): string {
  return pdfSettings.optionLabels === "letters" ? `(${String.fromCharCode(65 + index)})` : `${index + 1}.`
}

function snapshotSubQuestions(paperQuestion: PaperQuestion): { text: string; marks?: number }[] {
  const value = getSnapshot(paperQuestion).subQuestions
  if (!Array.isArray(value)) return []
  return value.filter((item): item is { text: string; marks?: number } =>
    !!item && typeof item === "object" && "text" in item && typeof item.text === "string")
}

function snapshotMedia(paperQuestion: PaperQuestion): MediaRecord[] {
  const value = getSnapshot(paperQuestion).media
  if (!Array.isArray(value)) return []
  return value.filter((item): item is MediaRecord =>
    !!item && typeof item === "object" && "url" in item && typeof item.url === "string" &&
    "kind" in item && typeof item.kind === "string")
}

async function downloadPaperPdf(paper: GeneratedPaper, mode: "paper" | "answers" | "solutions") {
  clearMessages()
  previewPaper.value = paper
  printMode.value = mode
  await nextTick()
  const source = document.querySelector<HTMLElement>(".paper-print")
  if (!source) {
    error.value = "The paper preview is not ready for PDF export."
    return
  }
  const wrapper = document.createElement("div")
  wrapper.style.cssText = "position:absolute;left:0;top:0;width:178mm;background:#fff;opacity:0;pointer-events:none;z-index:-1;overflow:visible;"
  const content = source.cloneNode(true) as HTMLElement
  content.classList.remove("hidden")
  content.style.cssText = "display:block;width:178mm;padding:0;color:#111;background:#fff;font-family:Arial,'Noto Sans Devanagari',sans-serif;font-size:11pt;line-height:1.55;"
  content.querySelectorAll<HTMLElement>(".paper-header").forEach((header) => {
    header.style.cssText = "margin-bottom:12mm;border-bottom:1px solid #888;padding-bottom:5mm;text-align:center;"
  })
  content.querySelectorAll<HTMLElement>(".paper-question").forEach((question) => {
    question.style.cssText = "break-inside:avoid;page-break-inside:avoid;margin:0 0 6mm;"
  })
  wrapper.appendChild(content)
  document.body.appendChild(wrapper)
  try {
    const { default: html2pdf } = await import("html2pdf.js")
    await (html2pdf() as unknown as {
      set: (options: unknown) => { from: (element: HTMLElement) => { save: () => Promise<void> } }
    }).set({
      margin: [14, 16, 14, 16],
      filename: `${(pdfSettings.testName || paper.title).replace(/[^a-z0-9-_ ]/gi, "_").slice(0, 60) || "question-paper"}-${mode}.pdf`,
      image: { type: "jpeg", quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, allowTaint: true, backgroundColor: "#ffffff", scrollX: 0, scrollY: 0, logging: false, windowWidth: content.scrollWidth },
      jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      pagebreak: { mode: ["css", "legacy"], avoid: [".paper-question"] },
    }).from(content).save()
  } catch (reason) {
    error.value = reason instanceof Error ? `PDF download failed: ${reason.message}` : `PDF download failed: ${String(reason)}`
  } finally {
    wrapper.remove()
  }
}

function optionList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  return []
}

function formatClass(standard: number): string {
  return `Class ${standard}`
}
</script>

<template>
  <div class="min-h-screen text-[#23203A]" :class="isGenerator ? 'question-bank-generator bg-[#111827]' : 'bg-[#FBF8F1]'">
    <AppNav />
    <main class="mx-auto max-w-7xl px-4 pb-20 pt-28 sm:px-6 lg:px-8" :class="{ 'generator-main text-slate-100': isGenerator }">
      <header v-if="!isGenerator" class="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div class="mb-2 flex items-center gap-2 text-sm font-semibold text-[#2F5FE0]">
            <BookOpen class="h-4 w-4" /> Maharashtra State Board
          </div>
          <h1 class="font-display text-3xl font-bold tracking-tight sm:text-4xl">Question Bank</h1>
          <p class="mt-2 max-w-2xl text-sm text-[#23203A]/60">Review past papers, curate approved questions, and assemble print-ready practice papers.</p>
        </div>
        <label v-if="memberships.length > 1" class="grid gap-1 text-xs font-semibold text-[#23203A]/55">
          Institute
          <select v-model="instituteId" class="min-h-10 rounded-xl border border-[#23203A]/15 bg-white px-3 text-sm text-[#23203A]">
            <option v-for="membership in memberships" :key="membership.institute.id" :value="membership.institute.id">{{ membership.institute.name }}</option>
          </select>
        </label>
      </header>

      <nav v-if="!isGenerator" class="mb-6 flex gap-2 overflow-x-auto pb-2" aria-label="Question Bank navigation">
        <RouterLink v-for="item in navItems" :key="item.to" :to="item.to" class="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors" :class="route.path === item.to ? 'border-[#2F5FE0] bg-[#2F5FE0] text-white' : 'border-[#23203A]/10 bg-white text-[#23203A]/70 hover:border-[#2F5FE0]/40 hover:text-[#2F5FE0]'">
          <component :is="item.icon" class="h-4 w-4" />{{ item.title }}
        </RouterLink>
      </nav>

      <div v-if="error" class="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
        <CircleAlert class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
        <button class="ml-auto" aria-label="Dismiss error" @click="error = ''"><X class="h-4 w-4" /></button>
      </div>
      <div v-if="notice" class="mb-4 flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800" role="status">
        <Check class="mt-0.5 h-4 w-4 shrink-0" />{{ notice }}
        <button class="ml-auto" aria-label="Dismiss notice" @click="notice = ''"><X class="h-4 w-4" /></button>
      </div>
      <div v-if="loading && !session" class="flex items-center justify-center rounded-2xl border border-[#23203A]/10 bg-white py-20 text-sm text-[#23203A]/60"><LoaderCircle class="mr-2 h-5 w-5 animate-spin" />Loading institute workspace…</div>

      <template v-else-if="isDashboard">
        <section class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <article v-for="card in [
            { label: 'Total Questions', value: stats.total },
            { label: 'Approved Questions', value: stats.approved },
            { label: 'Pending Review', value: stats.pending },
            { label: 'Subjects', value: stats.subjects },
            { label: 'Chapters', value: stats.chapters },
            { label: 'Imported Papers', value: stats.importedPapers },
            { label: 'Generated Papers', value: stats.generatedPapers },
          ]" :key="card.label" class="rounded-2xl border border-[#23203A]/10 bg-white p-5 shadow-sm">
            <p class="text-sm font-medium text-[#23203A]/55">{{ card.label }}</p>
            <p class="mt-2 text-3xl font-bold tracking-tight">{{ card.value }}</p>
          </article>
        </section>
        <section class="mt-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div class="rounded-2xl border border-[#23203A]/10 bg-white p-6">
            <h2 class="text-lg font-bold">Build your board question bank</h2>
            <p class="mt-2 max-w-xl text-sm leading-6 text-[#23203A]/60">Upload an SSC or HSC paper, verify every extracted question, then approve only what is ready to use.</p>
            <div class="mt-5 flex flex-wrap gap-3">
              <RouterLink to="/question-bank/upload" class="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2F5FE0] px-4 text-sm font-bold text-white"><UploadCloud class="h-4 w-4" />Upload paper</RouterLink>
              <RouterLink to="/question-bank/questions" class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#23203A]/15 px-4 text-sm font-bold"><Search class="h-4 w-4" />Browse questions</RouterLink>
            </div>
          </div>
          <div class="rounded-2xl border border-[#23203A]/10 bg-[#FFF9E6] p-6">
            <h2 class="text-lg font-bold">Paper generator</h2>
            <p class="mt-2 text-sm leading-6 text-[#23203A]/65">Choose questions manually or request an automatic selection. Incomplete selections are clearly flagged and cannot be finalized.</p>
            <RouterLink to="/question-bank/generator" class="mt-4 inline-flex items-center gap-2 text-sm font-bold text-[#2F5FE0]">Open generator <ArrowRight class="h-4 w-4" /></RouterLink>
          </div>
        </section>
      </template>

      <section v-else-if="isUpload" class="grid gap-5 lg:grid-cols-[0.8fr_1.2fr]">
        <div class="rounded-2xl border border-[#23203A]/10 bg-white p-5 sm:p-6">
          <h2 class="text-xl font-bold">Upload a board paper</h2>
          <p class="mt-1 text-sm text-[#23203A]/55">PDFs are processed with Examnix’s existing PDF.js/OCR and question-extraction pipeline.</p>
          <label class="mt-5 flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#2F5FE0]/30 bg-[#2F5FE0]/[0.03] p-5 text-center hover:bg-[#2F5FE0]/[0.06]">
            <UploadCloud class="mb-2 h-7 w-7 text-[#2F5FE0]" />
            <span class="text-sm font-bold">{{ upload.file?.name || "Choose a PDF question paper" }}</span>
            <span class="mt-1 text-xs text-[#23203A]/50">PDF up to 20 MB</span>
            <input class="sr-only" type="file" accept="application/pdf,.pdf" @change="onFile" />
          </label>
          <div class="mt-5 grid gap-3 sm:grid-cols-2">
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Board<input value="Maharashtra State Board" readonly class="rounded-lg border border-[#23203A]/15 bg-[#FBF8F1] px-3 py-2.5 text-sm text-[#23203A]" /></label>
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Class<select v-model.number="upload.standard" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option :value="10">10th — SSC</option><option :value="11">11th — HSC</option><option :value="12">12th — HSC</option></select></label>
            <label v-if="upload.standard > 10" class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Stream<select v-model="upload.stream" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option value="">Select stream</option><option>Science</option><option>Commerce</option><option>Arts</option></select></label>
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Subject<input v-model.trim="upload.subject" maxlength="100" placeholder="e.g. Mathematics" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm" /></label>
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Medium<input v-model.trim="upload.medium" maxlength="50" placeholder="English, Marathi, Hindi…" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm" /></label>
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Examination year<input v-model.number="upload.year" type="number" min="1900" max="2200" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm" /></label>
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Examination session<select v-model="upload.session" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option>March</option><option>October</option><option>Supplementary</option><option>Other</option></select></label>
            <label class="grid gap-1 text-xs font-semibold text-[#23203A]/65">Paper code <span class="font-normal">(optional)</span><input v-model.trim="upload.paperCode" maxlength="80" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm" /></label>
          </div>
          <details class="mt-5 rounded-xl border border-[#23203A]/10 p-3">
            <summary class="cursor-pointer text-sm font-semibold">Extraction settings</summary>
            <div class="mt-3 grid gap-3 sm:grid-cols-2">
              <label class="grid gap-1 text-xs font-semibold">AI provider<select v-model="upload.providerId" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option v-for="provider in providers" :key="provider.id" :value="provider.id">{{ provider.name }}</option></select></label>
              <label class="grid gap-1 text-xs font-semibold">Model<select v-model="upload.model" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option v-for="model in uploadProvider?.models || []" :key="model" :value="model">{{ model }}</option></select></label>
            </div>
            <RouterLink class="mt-3 inline-block text-xs font-semibold text-[#2F5FE0] underline" to="/extract">Manage AI provider settings</RouterLink>
          </details>
          <p v-if="extractionError" class="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{{ extractionError }}</p>
          <button :disabled="busy || !upload.file" class="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2F5FE0] px-4 text-sm font-bold text-white disabled:opacity-50" @click="extractPaper">
            <LoaderCircle v-if="busy" class="h-4 w-4 animate-spin" /><Sparkles v-else class="h-4 w-4" />{{ busy ? "Extracting questions…" : "Extract questions" }}
          </button>
          <p v-if="extractionProgress.length" class="mt-3 text-xs text-[#23203A]/55">{{ extractionProgress.filter((item) => item.status === "done").length }} / {{ extractionProgress.length }} pages processed</p>
        </div>
        <div class="rounded-2xl border border-[#23203A]/10 bg-white p-5 sm:p-6">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div><h2 class="text-xl font-bold">Review extracted questions</h2><p class="mt-1 text-sm text-[#23203A]/55">Check the exact wording and metadata; extracted answers stay blank when unavailable.</p></div>
            <span class="rounded-full bg-[#FBF8F1] px-3 py-1 text-xs font-bold">{{ extractedQuestions.length }} questions</span>
          </div>
          <div v-if="!extractedQuestions.length" class="mt-5 grid min-h-52 place-items-center rounded-xl border border-dashed border-[#23203A]/15 text-center text-sm text-[#23203A]/45">
            <div><FileText class="mx-auto mb-2 h-7 w-7" />Extracted questions will appear here for editing.</div>
          </div>
          <div v-else class="mt-4 max-h-[60vh] space-y-3 overflow-y-auto pr-1">
            <article v-for="(question, index) in extractedQuestions" :key="question.id" class="rounded-xl border border-[#23203A]/10 p-4">
              <div class="mb-3 flex items-center justify-between gap-3"><strong class="text-sm">Question {{ question.number || index + 1 }}</strong><button class="text-xs font-semibold text-red-600" @click="extractedQuestions.splice(index, 1)">Remove</button></div>
              <textarea v-model="question.text" rows="3" maxlength="20000" class="w-full rounded-lg border border-[#23203A]/15 p-3 text-sm leading-6" aria-label="Question text" />
              <div class="mt-3 grid gap-2 sm:grid-cols-3">
                <label class="grid gap-1 text-xs font-semibold">Number<input v-model.number="question.number" type="number" min="1" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" /></label>
                <label class="grid gap-1 text-xs font-semibold">Type<select v-model="question.type" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm"><option v-for="type in ['mcq','msq','nat','true-false','fill-blank','match','assertion-reason','passage','essay']" :key="type">{{ type }}</option></select></label>
                <label class="grid gap-1 text-xs font-semibold">Marks<input v-model.number="question.marks" type="number" min="0.5" step="0.5" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" /></label>
                <label class="grid gap-1 text-xs font-semibold">Chapter<input v-model="question.chapter" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" /></label>
                <label class="grid gap-1 text-xs font-semibold">Topic<input v-model="question.topic" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" /></label>
                <label class="grid gap-1 text-xs font-semibold">Difficulty<select v-model="question.difficulty" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm"><option :value="null">Unassigned</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
              </div>
              <label v-if="question.options" class="mt-3 grid gap-1 text-xs font-semibold">Options — one per line<textarea :value="question.options.join('\n')" rows="3" class="rounded-lg border border-[#23203A]/15 p-2.5 text-sm" @change="question.options = ($event.target as HTMLTextAreaElement).value.split('\n').filter(Boolean)" /></label>
              <label class="mt-3 grid gap-1 text-xs font-semibold">Answer <span class="font-normal text-[#23203A]/45">(leave blank if not present in the PDF)</span><input v-model="question.answer" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" /></label>
              <label class="mt-3 grid gap-1 text-xs font-semibold">Solution <span class="font-normal text-[#23203A]/45">(optional)</span><textarea v-model="question.explanation" rows="2" class="rounded-lg border border-[#23203A]/15 p-2.5 text-sm" /></label>
              <div class="mt-3 rounded-lg bg-[#FBF8F1] p-3">
                <div class="flex items-center justify-between"><strong class="text-xs">Subquestions</strong><button class="text-xs font-bold text-[#2F5FE0]" @click="addExtractedSubQuestion(question)">Add subquestion</button></div>
                <div v-for="(subQuestion, subIndex) in question.subQuestions || []" :key="subIndex" class="mt-2 grid gap-2 sm:grid-cols-[1fr_6rem_auto]">
                  <input v-model="subQuestion.text" placeholder="Subquestion text" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" />
                  <input :value="subQuestion.marks ?? ''" type="number" min="0.5" step="0.5" placeholder="Marks" class="rounded-lg border border-[#23203A]/15 px-2.5 py-2 text-sm" @change="updateSubQuestionMarks(question, subIndex, $event)" />
                  <button class="text-xs font-bold text-red-600" @click="question.subQuestions?.splice(subIndex, 1)">Remove</button>
                </div>
              </div>
              <label class="mt-3 grid gap-1 text-xs font-semibold">Marking scheme — optional JSON<textarea :value="JSON.stringify(question.markingScheme || {}, null, 2)" rows="2" class="rounded-lg border border-[#23203A]/15 p-2.5 font-mono text-xs" @change="updateExtractedMarkingScheme(question, $event)" /></label>
              <label class="mt-3 grid gap-1 text-xs font-semibold">Diagram or image <span class="font-normal text-[#23203A]/45">(up to 1 MB)</span><input type="file" accept="image/*" class="rounded-lg border border-[#23203A]/15 p-2 text-xs" @change="addExtractedMedia(question, $event)" /></label>
              <div v-if="question.media?.length" class="mt-2 flex flex-wrap gap-2"><figure v-for="(media, mediaIndex) in question.media" :key="mediaIndex" class="relative rounded border p-1"><img :src="media.url" :alt="media.label || 'Question illustration'" class="h-20 max-w-32 object-contain" /><button class="absolute right-0 top-0 rounded bg-white p-1 text-red-600" aria-label="Remove image" @click="question.media?.splice(mediaIndex, 1)"><X class="h-3 w-3" /></button></figure></div>
            </article>
          </div>
          <div v-if="extractedQuestions.length" class="mt-4 flex flex-wrap gap-2">
            <button :disabled="busy" class="min-h-10 rounded-xl border border-[#23203A]/15 px-4 text-sm font-bold disabled:opacity-50" @click="saveExtracted('DRAFT')">Save as Draft</button>
            <button :disabled="busy || !hasWriteAccess" class="min-h-10 rounded-xl bg-[#1FA45C] px-4 text-sm font-bold text-white disabled:opacity-50" @click="saveExtracted('APPROVED')">Approve and Add to Bank</button>
          </div>
        </div>
      </section>

      <section v-else-if="isQuestions || isGenerator" class="rounded-2xl border p-5 sm:p-6" :class="isGenerator ? 'qb-generator-card border-slate-700 bg-[#151e30] text-slate-100' : 'border-[#23203A]/10 bg-white'">
        <div v-if="isGenerator" class="mb-5">
          <div class="flex items-center justify-between gap-3">
            <RouterLink to="/question-bank" class="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-white"><ArrowLeft class="h-4 w-4" />Manual builder</RouterLink>
            <span class="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">Maharashtra Board</span>
          </div>
          <div class="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div><h1 class="text-2xl font-bold tracking-tight text-white sm:text-3xl">Build your question paper</h1><p class="mt-1 text-sm text-slate-400">Choose approved questions by chapter, review marks, and export a polished paper.</p></div>
            <div class="flex rounded-xl border border-slate-700 bg-[#101827] p-1" role="tablist" aria-label="Paper generation mode">
              <button class="rounded-lg px-4 py-2 text-sm font-bold" :class="generator.mode === 'manual' ? 'bg-[#2e80c7] text-white shadow' : 'text-slate-400 hover:text-white'" @click="generator.mode = 'manual'">Manual</button>
              <button class="rounded-lg px-4 py-2 text-sm font-bold" :class="generator.mode === 'automatic' ? 'bg-[#2e80c7] text-white shadow' : 'text-slate-400 hover:text-white'" @click="generator.mode = 'automatic'">Automatic</button>
            </div>
          </div>
          <div v-if="subjectTabs.length" class="mt-4 flex gap-1 overflow-x-auto border-b border-slate-700" role="tablist" aria-label="Available subjects">
            <button v-for="(subject, subjectIndex) in subjectTabs" :key="`${subject.subjectName}-${subject.stream}-${subject.medium}`" class="relative shrink-0 px-4 py-3 text-sm font-bold transition-colors" :class="generator.subjectName === subject.subjectName ? 'text-white' : 'text-slate-500 hover:text-slate-200'" role="tab" :aria-selected="generator.subjectName === subject.subjectName" @click="chooseGeneratorSubject(subject)">
              <span class="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px]" :class="['bg-orange-500/20 text-orange-300','bg-emerald-500/20 text-emerald-300','bg-violet-500/20 text-violet-300'][subjectIndex % 3]">{{ subject.subjectName.slice(0, 1).toUpperCase() }}</span>{{ subject.subjectName }}
              <span v-if="generator.subjectName === subject.subjectName" class="absolute inset-x-2 bottom-0 h-0.5 rounded bg-sky-400" />
            </button>
          </div>
          <div class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label class="qb-field">Paper name<input v-model="generator.title" class="qb-input" /></label>
            <label class="qb-field">Class<select v-model.number="generator.standard" class="qb-input"><option :value="10">Class 10</option><option :value="11">Class 11</option><option :value="12">Class 12</option></select></label>
            <label v-if="generator.standard > 10" class="qb-field">Stream<select v-model="generator.stream" class="qb-input"><option value="">Any stream</option><option>Science</option><option>Commerce</option><option>Arts</option></select></label>
            <label class="qb-field">Subject<input v-model.trim="generator.subjectName" class="qb-input" placeholder="e.g. Mathematics" /></label>
            <label class="qb-field">Medium<input v-model.trim="generator.medium" class="qb-input" /></label>
            <label class="qb-field">Target marks<input v-model.number="generator.totalMarks" type="number" min="1" class="qb-input" /></label>
            <label class="qb-field">Question count<input v-model.number="generator.questionCount" type="number" min="1" max="100" class="qb-input" /></label>
            <label class="qb-field">Duration (minutes)<input v-model.number="generator.durationMinutes" type="number" min="1" class="qb-input" /></label>
            <label class="qb-field sm:col-span-2 lg:col-span-4">Instructions<textarea v-model="generator.instructions" rows="2" class="qb-input" /></label>
          </div>
          <div v-if="chapters.length" class="mt-4">
            <p class="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Chapters · choose a chapter to browse</p>
            <div class="flex gap-2 overflow-x-auto pb-2">
              <button class="shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold" :class="!selectedChapter ? 'border-sky-400 bg-sky-400/15 text-sky-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'" @click="chooseChapter('')">All chapters</button>
              <button v-for="chapter in chapters" :key="`${chapter.subjectName}-${chapter.chapterName}`" class="shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold" :class="selectedChapter === chapter.chapterName ? 'border-sky-400 bg-sky-400/15 text-sky-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'" @click="chooseChapter(chapter.chapterName || '')">{{ chapter.chapterNumber ? `${chapter.chapterNumber}. ` : "" }}{{ chapter.chapterName }}</button>
            </div>
          </div>
          <div v-if="generator.mode === 'automatic' && chapters.length" class="mt-2 flex flex-wrap gap-2">
            <label v-for="chapter in chapters" :key="`distribution-${chapter.subjectName}-${chapter.chapterName}`" class="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300">
              <input :checked="generator.chapters.includes(chapter.chapterName || '')" type="checkbox" class="accent-sky-400" @change="updateChapterSelection(chapter.chapterName || '', ($event.target as HTMLInputElement).checked)" />
              {{ chapter.chapterName }}
              <input v-if="generator.chapters.includes(chapter.chapterName || '')" v-model.number="generator.chapterDistribution.find((entry) => entry.chapter === chapter.chapterName)!.percentage" type="number" min="0" max="100" class="w-12 rounded border border-slate-700 bg-[#101827] px-1 py-1 text-xs text-white" :aria-label="`${chapter.chapterName} percentage`" />%
            </label>
          </div>
          <div v-if="generator.mode === 'automatic'" class="mt-3 grid gap-3 rounded-xl border border-slate-700 bg-[#101827] p-3 sm:grid-cols-2 lg:grid-cols-4">
            <label v-for="level in ['easy','medium','hard']" :key="level" class="qb-field capitalize">{{ level }} difficulty (%)<input v-model.number="generator.difficultyDistribution[level as keyof typeof generator.difficultyDistribution]" type="number" min="0" max="100" class="qb-input" /></label>
            <label v-for="mark in [1,2,3,4,5,6,8,10]" :key="mark" class="qb-field">{{ mark }}-mark questions (%)<input v-model.number="generator.marksDistribution[mark as keyof typeof generator.marksDistribution]" type="number" min="0" max="100" class="qb-input" /></label>
            <label class="qb-field">Year from<input v-model="generator.yearFrom" type="number" min="1900" max="2200" class="qb-input" /></label>
            <label class="qb-field">Year to<input v-model="generator.yearTo" type="number" min="1900" max="2200" class="qb-input" /></label>
            <label class="qb-field">Source type<input v-model="generator.sourceType" class="qb-input" placeholder="Board Paper" /></label>
            <div class="qb-field lg:col-span-4"><span>Question types</span><div class="mt-2 flex flex-wrap gap-2"><label v-for="type in ['mcq','short-answer','long-answer','numerical','descriptive','essay']" :key="type" class="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs"><input v-model="generator.questionTypes" type="checkbox" :value="type" class="accent-sky-400" />{{ type }}</label></div></div>
            <p class="text-xs text-slate-400 sm:col-span-2 lg:col-span-4">Set difficulty or marks percentages to 100% in total; chapter distribution is available in the chapter selector above.</p>
            <div class="flex flex-wrap gap-2 lg:col-span-4"><button :disabled="busy || !generator.subjectName" class="rounded-lg bg-sky-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50" @click="generateAutomaticPaper"><LoaderCircle v-if="busy" class="mr-1 inline h-4 w-4 animate-spin" />Generate selection</button><button v-if="selectedIds.size" class="rounded-lg border border-slate-600 px-4 py-2 text-sm font-bold" @click="generateAutomaticPaper">Regenerate</button></div>
          </div>
          <div v-if="generatedUnmet.length" class="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100"><p class="font-bold">Requirements not fulfilled</p><ul class="mt-1 list-disc pl-5"><li v-for="item in generatedUnmet" :key="item">{{ item }}</li></ul></div>
        </div>
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div><h2 class="text-xl font-bold" :class="isGenerator ? 'text-white' : ''">{{ isGenerator ? "Question bank" : "All Questions" }}</h2><p class="mt-1 text-sm" :class="isGenerator ? 'text-slate-400' : 'text-[#23203A]/55'">{{ questionTotal }} questions · {{ isGenerator ? "approved and active questions" : "server-side filters and search" }}</p></div>
          <span v-if="isGenerator" class="text-xs font-medium text-slate-400">Class {{ generator.standard }} · {{ generator.subjectName || "Select a subject" }} · {{ generator.medium }}</span>
        </div>
        <div v-if="!isGenerator" class="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <label class="relative sm:col-span-2"><Search class="absolute left-3 top-3 h-4 w-4 text-[#23203A]/40" /><input v-model="search" placeholder="Search question text…" class="min-h-10 w-full rounded-lg border border-[#23203A]/15 pl-9 pr-3 text-sm" /></label>
          <select v-model="classFilter" aria-label="Filter class" class="min-h-10 rounded-lg border border-[#23203A]/15 bg-white px-3 text-sm"><option value="">All classes</option><option value="10">Class 10</option><option value="11">Class 11</option><option value="12">Class 12</option></select>
          <select v-model="statusFilter" aria-label="Filter status" class="min-h-10 rounded-lg border border-[#23203A]/15 bg-white px-3 text-sm"><option value="">All statuses</option><option value="APPROVED">Approved</option><option value="PENDING">Pending</option><option value="DRAFT">Draft</option><option value="REJECTED">Rejected</option></select>
          <select v-model="typeFilter" aria-label="Filter question type" class="min-h-10 rounded-lg border border-[#23203A]/15 bg-white px-3 text-sm"><option value="">All types</option><option v-for="type in ['mcq','msq','nat','short-answer','long-answer','descriptive','essay']" :key="type">{{ type }}</option></select>
          <input v-model="subjectFilter" placeholder="Subject" aria-label="Filter subject" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <input v-model="streamFilter" placeholder="Stream" aria-label="Filter stream" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <input v-model="mediumFilter" placeholder="Medium" aria-label="Filter medium" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <input v-model="chapterFilter" placeholder="Chapter" aria-label="Filter chapter" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <input v-model="topicFilter" placeholder="Topic" aria-label="Filter topic" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <select v-model="difficultyFilter" aria-label="Filter difficulty" class="min-h-10 rounded-lg border border-[#23203A]/15 bg-white px-3 text-sm"><option value="">All difficulties</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>
          <input v-model="marksFilter" type="number" min="0.5" step="0.5" placeholder="Marks" aria-label="Filter marks" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <input v-model="yearFilter" type="number" min="1900" max="2200" placeholder="Year asked" aria-label="Filter year asked" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
          <input v-model="sourceTypeFilter" placeholder="Source type" aria-label="Filter source type" class="min-h-10 rounded-lg border border-[#23203A]/15 px-3 text-sm" />
        </div>
        <div v-if="isGenerator" class="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-700 bg-[#101827] p-3">
          <label class="relative min-w-[min(100%,16rem)] flex-1"><Search class="absolute left-3 top-3 h-4 w-4 text-slate-500" /><input v-model="search" placeholder="Search in approved questions…" class="min-h-10 w-full rounded-lg border border-slate-700 bg-[#151e30] pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none" /></label>
          <label class="flex items-center gap-2 text-xs text-slate-300"><input v-model="showQuestionOptions" type="checkbox" class="accent-sky-400" />Options</label>
          <label class="flex items-center gap-2 text-xs text-slate-300"><input v-model="showQuestionSolutions" type="checkbox" class="accent-sky-400" />Solutions</label>
          <label class="flex items-center gap-2 text-xs text-slate-300">Rows<select v-model.number="questionPageSize" class="rounded-md border border-slate-700 bg-[#151e30] px-2 py-1.5 text-xs text-white"><option :value="20">20</option><option :value="50">50</option><option :value="100">100</option></select></label>
          <div class="flex rounded-lg border border-slate-700 p-0.5" role="tablist" aria-label="Question browser view">
            <button class="rounded-md px-3 py-1.5 text-xs font-semibold" :class="!topicWise ? 'bg-slate-700 text-white' : 'text-slate-400'" @click="topicWise = false">All Questions</button>
            <button class="rounded-md px-3 py-1.5 text-xs font-semibold" :class="topicWise ? 'bg-slate-700 text-white' : 'text-slate-400'" @click="topicWise = true">Topic Wise</button>
          </div>
        </div>
        <div v-if="isGenerator && chapters.length" class="mt-3 flex gap-2 overflow-x-auto pb-2 lg:hidden">
          <button class="shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold" :class="!selectedChapter ? 'border-sky-400 bg-sky-400/15 text-sky-200' : 'border-slate-700 text-slate-300'" @click="chooseChapter('')">All topics</button>
          <button v-for="chapter in chapters" :key="`mobile-${chapter.subjectName}-${chapter.chapterName}`" class="shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold" :class="selectedChapter === chapter.chapterName ? 'border-sky-400 bg-sky-400/15 text-sky-200' : 'border-slate-700 text-slate-300'" @click="chooseChapter(chapter.chapterName || '')">{{ chapter.chapterName }}</button>
        </div>
        <div v-if="isGenerator && orderedSelectedQuestions.length" class="mt-3 space-y-2 rounded-xl border border-slate-700 bg-[#101827] p-3">
          <h3 class="text-sm font-bold text-white">Selected paper <span class="font-normal text-slate-400">· {{ selectedIds.size }} questions · {{ selectedMarks }} marks / {{ generator.totalMarks }} target</span></h3>
          <article v-for="(question, index) in orderedSelectedQuestions" :key="question.id" class="grid gap-2 rounded-lg border border-slate-700 bg-[#151e30] p-3 sm:grid-cols-[1fr_8rem_10rem_auto] sm:items-center">
            <p class="line-clamp-2 text-sm text-slate-200"><b>{{ index + 1 }}.</b> {{ question.originalText }}</p>
            <label class="grid gap-1 text-[11px] font-semibold text-slate-400">Question number<input v-model="selectedNumbers[question.id]" class="min-h-8 rounded border border-slate-700 bg-[#101827] px-2 text-xs text-white" /></label>
            <label class="grid gap-1 text-[11px] font-semibold text-slate-400">Section<input v-model="selectedSections[question.id]" placeholder="Optional" class="min-h-8 rounded border border-slate-700 bg-[#101827] px-2 text-xs text-white" /></label>
            <div class="flex items-center gap-1">
              <button :disabled="index === 0" class="rounded border px-2 py-1 text-xs disabled:opacity-30" :aria-label="`Move question ${index + 1} up`" @click="moveSelected(question.id, -1)">↑</button>
              <button :disabled="index === orderedSelectedQuestions.length - 1" class="rounded border px-2 py-1 text-xs disabled:opacity-30" :aria-label="`Move question ${index + 1} down`" @click="moveSelected(question.id, 1)">↓</button>
              <button class="rounded px-2 py-1 text-xs font-bold text-rose-300 hover:bg-rose-400/10" @click="toggleSelected(question)">Remove</button>
            </div>
          </article>
        </div>
        <div v-if="isQuestions && selectedIds.size && hasWriteAccess" class="mt-4 flex flex-wrap items-center gap-2">
          <span class="mr-2 text-sm font-semibold">{{ selectedIds.size }} selected</span>
          <button class="min-h-9 rounded-lg bg-[#1FA45C] px-3 text-sm font-bold text-white" @click="bulkAction('bulk-approve')">Bulk approve</button>
          <button class="min-h-9 rounded-lg border border-red-200 px-3 text-sm font-bold text-red-700" @click="bulkAction('bulk-delete')">Bulk delete</button>
        </div>
        <div v-if="loading" class="grid min-h-48 place-items-center text-sm" :class="isGenerator ? 'text-slate-400' : 'text-[#23203A]/55'"><LoaderCircle class="mr-2 inline h-5 w-5 animate-spin" />Loading questions…</div>
        <div v-else-if="questions.length" class="mt-4" :class="isGenerator ? 'grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]' : ''">
          <aside v-if="isGenerator && chapters.length" class="hidden self-start rounded-xl border border-slate-700 bg-[#101827] p-2 lg:block">
            <p class="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Chapters</p>
            <button class="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold" :class="!selectedChapter ? 'bg-sky-400/10 text-sky-200' : 'text-slate-300 hover:bg-slate-700/50'" @click="chooseChapter('')"><span>All Questions</span><ChevronRight class="h-3.5 w-3.5" /></button>
            <button v-for="chapter in chapters" :key="`aside-${chapter.subjectName}-${chapter.chapterName}`" class="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold" :class="selectedChapter === chapter.chapterName ? 'bg-sky-400/10 text-sky-200' : 'text-slate-300 hover:bg-slate-700/50'" @click="chooseChapter(chapter.chapterName || '')"><span class="truncate">{{ chapter.chapterNumber ? `${chapter.chapterNumber}. ` : "" }}{{ chapter.chapterName }}</span><ChevronRight class="h-3.5 w-3.5 shrink-0" /></button>
          </aside>
          <div class="min-w-0" :class="isGenerator ? 'divide-y divide-slate-700/80 rounded-xl border border-slate-700 bg-[#151e30] px-3 sm:px-4' : 'divide-y divide-[#23203A]/[0.08]'">
          <article v-for="(question, questionIndex) in displayedQuestions" :key="question.id" class="flex flex-wrap gap-3 py-4" :class="isGenerator ? 'qb-question-row' : ''">
            <h3 v-if="isGenerator && topicWise && (questionIndex === 0 || `${displayedQuestions[questionIndex - 1]?.chapterName || ''} ${displayedQuestions[questionIndex - 1]?.topic || ''}` !== `${question.chapterName || ''} ${question.topic || ''}`)" class="basis-full border-b border-slate-700 pb-2 text-xs font-bold uppercase tracking-wide text-sky-200">{{ question.topic || question.chapterName || "Other topics" }}</h3>
            <input v-if="isGenerator || hasWriteAccess" :checked="selectedIds.has(question.id)" type="checkbox" class="mt-1 h-4 w-4" :class="isGenerator ? 'accent-sky-400' : 'accent-[#2F5FE0]'" :aria-label="`Select question ${question.questionNumber || ''}`" @change="toggleSelected(question)" />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="font-bold" :class="isGenerator ? 'text-sky-300' : 'text-[#2F5FE0]'">{{ question.questionNumber || `Q${(page - 1) * questionPageSize + questionIndex + 1}` }}</span>
                <span v-if="!isGenerator">{{ formatClass(question.standard) }} · {{ question.subjectName }} · {{ question.medium }}</span>
                <span v-else class="rounded border border-slate-600 px-2 py-0.5 text-[10px] font-semibold text-slate-300">{{ question.questionType }}</span>
                <span v-if="!isGenerator" class="rounded-full px-2 py-0.5 font-bold" :class="question.status === 'APPROVED' ? 'bg-green-50 text-green-700' : question.status === 'REJECTED' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'">{{ question.status }}</span>
              </div>
              <p class="mt-2 text-sm leading-6" :class="isGenerator ? 'text-slate-100' : 'line-clamp-3'"><MathText :text="question.originalText" /></p>
              <div v-if="isGenerator && showQuestionOptions && optionList(question.options).length" class="mt-2 grid gap-x-6 gap-y-1 text-xs text-slate-300 sm:grid-cols-2">
                <p v-for="(option, optionIndex) in optionList(question.options)" :key="optionIndex"><span class="mr-1 text-emerald-300">{{ pdfOptionLabel(optionIndex) }}</span><MathText :text="option" /></p>
              </div>
              <p v-if="isGenerator && showQuestionSolutions && (question.answerText || question.solutionText)" class="mt-3 rounded-lg border border-slate-700 bg-[#101827] p-3 text-xs leading-5 text-slate-300"><b class="text-sky-200">Answer:</b> {{ question.answerText || "Not available" }}<span v-if="question.solutionText"><br /><b class="text-sky-200">Solution:</b> {{ question.solutionText }}</span></p>
              <div class="mt-2 flex flex-wrap items-center gap-2 text-[10px]" :class="isGenerator ? 'text-slate-400' : 'text-[#23203A]/50'">
                <span>{{ question.chapterName || "No chapter" }}<template v-if="question.topic"> · {{ question.topic }}</template></span>
                <span class="rounded border px-1.5 py-0.5" :class="isGenerator ? 'border-slate-600' : 'border-[#23203A]/10'">{{ question.marks }} mark{{ question.marks === 1 ? "" : "s" }}</span>
                <span v-if="question.difficulty" class="rounded border px-1.5 py-0.5" :class="isGenerator ? 'border-slate-600' : 'border-[#23203A]/10'">Level: {{ question.difficulty }}</span>
                <span v-if="isGenerator && question.sources?.[0]" class="rounded border border-sky-400/40 px-1.5 py-0.5 text-sky-200">{{ question.sources[0].paperName || question.sources[0].sourceType }}{{ question.sources[0].year ? ` (${question.sources[0].year})` : "" }}</span>
              </div>
            </div>
            <div v-if="!isGenerator" class="flex shrink-0 flex-col gap-1">
              <button class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold hover:bg-amber-50" :class="question.isFavorite ? 'text-amber-600' : 'text-[#23203A]/45'" :aria-label="question.isFavorite ? 'Remove favourite' : 'Add to favourites'" @click="toggleFavorite(question)"><Star class="h-3.5 w-3.5" />Favourite</button>
              <RouterLink :to="`/question-bank/questions/${question.id}`" class="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#2F5FE0] hover:bg-[#2F5FE0]/5">View / edit</RouterLink>
              <button v-if="question.status !== 'APPROVED' && hasWriteAccess" class="rounded-lg px-2.5 py-1.5 text-xs font-bold text-green-700 hover:bg-green-50" @click="setQuestionStatus(question, 'APPROVED')">Approve</button>
              <button v-if="question.status !== 'REJECTED' && question.status !== 'APPROVED' && hasWriteAccess" class="rounded-lg px-2.5 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-50" @click="setQuestionStatus(question, 'REJECTED')">Reject</button>
              <button v-if="hasWriteAccess" class="rounded-lg px-2.5 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50" @click="deleteQuestion(question)">Delete</button>
            </div>
          </article>
          </div>
        </div>
        <div v-else class="mt-4 rounded-xl border border-dashed py-14 text-center" :class="isGenerator ? 'border-slate-700 text-slate-400' : 'border-[#23203A]/15'"><FileText class="mx-auto h-8 w-8 opacity-40" /><p class="mt-3 text-sm font-semibold">{{ isGenerator ? "No approved questions in this chapter yet." : "No questions match these filters." }}</p><RouterLink v-if="!isGenerator" to="/question-bank/upload" class="mt-2 inline-block text-sm font-bold text-[#2F5FE0]">Upload a board paper</RouterLink></div>
        <div class="mt-5 flex items-center justify-between border-t pt-4 text-sm" :class="isGenerator ? 'border-slate-700 text-slate-300' : 'border-[#23203A]/10'">
          <button :disabled="page <= 1" class="inline-flex min-h-9 items-center gap-1 rounded-lg border px-3 disabled:opacity-40" :class="isGenerator ? 'border-slate-700' : ''" @click="page--; loadQuestions()"><ChevronLeft class="h-4 w-4" />Previous</button>
          <span>Page {{ page }} of {{ pageCount }}</span>
          <button :disabled="page >= pageCount" class="inline-flex min-h-9 items-center gap-1 rounded-lg border px-3 disabled:opacity-40" :class="isGenerator ? 'border-slate-700' : ''" @click="page++; loadQuestions()">Next<ChevronRight class="h-4 w-4" /></button>
        </div>
      </section>

      <section v-else-if="isQuestionDetail && selectedQuestion" class="rounded-2xl border border-[#23203A]/10 bg-white p-5 sm:p-7">
        <RouterLink to="/question-bank/questions" class="inline-flex items-center gap-2 text-sm font-semibold text-[#2F5FE0]"><ArrowLeft class="h-4 w-4" />Back to questions</RouterLink>
        <div class="mt-4 flex flex-wrap items-start justify-between gap-3"><div><h2 class="text-2xl font-bold">Edit question</h2><p class="mt-1 text-sm text-[#23203A]/55">Original extracted wording is preserved separately from optional formatting.</p></div><span class="rounded-full bg-[#FBF8F1] px-3 py-1 text-xs font-bold">{{ selectedQuestion.status }}</span></div>
        <div class="mt-6 grid gap-4 md:grid-cols-3">
          <label class="grid gap-1 text-sm font-semibold md:col-span-3">Question text<textarea v-model="selectedQuestion.originalText" rows="5" class="rounded-xl border border-[#23203A]/15 p-3 text-sm leading-6" /></label>
          <label class="grid gap-1 text-sm font-semibold">Question number<input v-model="selectedQuestion.questionNumber" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Class<select v-model.number="selectedQuestion.standard" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option :value="10">10</option><option :value="11">11</option><option :value="12">12</option></select></label>
          <label class="grid gap-1 text-sm font-semibold">Stream<input v-model="selectedQuestion.stream" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Subject<input v-model="selectedQuestion.subjectName" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Medium<input v-model="selectedQuestion.medium" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Chapter<input v-model="selectedQuestion.chapterName" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Topic<input v-model="selectedQuestion.topic" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Type<select v-model="selectedQuestion.questionType" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option v-for="type in ['mcq','msq','nat','true-false','fill-blank','match','assertion-reason','passage','essay','short-answer','long-answer','numerical','descriptive','other']" :key="type">{{ type }}</option></select></label>
          <label class="grid gap-1 text-sm font-semibold">Marks<input v-model.number="selectedQuestion.marks" type="number" min="0.5" step="0.5" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" /></label>
          <label class="grid gap-1 text-sm font-semibold">Difficulty<select v-model="selectedQuestion.difficulty" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option :value="null">Unassigned</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
          <label class="grid gap-1 text-sm font-semibold md:col-span-3">Options — JSON array or plain text<textarea :value="JSON.stringify(selectedQuestion.options || [], null, 2)" rows="3" class="rounded-lg border border-[#23203A]/15 p-3 font-mono text-xs" @change="selectedQuestion.options = JSON.parse(($event.target as HTMLTextAreaElement).value)" /></label>
          <label class="grid gap-1 text-sm font-semibold">Answer<input v-model="selectedQuestion.answerText" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" placeholder="Leave blank if unknown" /></label>
          <label class="grid gap-1 text-sm font-semibold md:col-span-2">Solution<textarea v-model="selectedQuestion.solutionText" rows="2" class="rounded-lg border border-[#23203A]/15 p-3 text-sm" placeholder="Optional; do not invent missing solutions" /></label>
          <label class="grid gap-1 text-sm font-semibold md:col-span-3">Subquestions — JSON array<textarea :value="JSON.stringify(selectedQuestion.subQuestions || [], null, 2)" rows="4" class="rounded-lg border border-[#23203A]/15 p-3 font-mono text-xs" @change="updateQuestionJson('subQuestions', $event)" /></label>
          <label class="grid gap-1 text-sm font-semibold md:col-span-3">Solution steps — JSON array<textarea :value="JSON.stringify(selectedQuestion.solutionSteps || [], null, 2)" rows="3" class="rounded-lg border border-[#23203A]/15 p-3 font-mono text-xs" @change="updateQuestionJson('solutionSteps', $event)" /></label>
          <label class="grid gap-1 text-sm font-semibold md:col-span-3">Marking scheme — JSON<textarea :value="JSON.stringify(selectedQuestion.markingScheme || {}, null, 2)" rows="3" class="rounded-lg border border-[#23203A]/15 p-3 font-mono text-xs" @change="updateQuestionJson('markingScheme', $event)" /></label>
          <label class="grid gap-1 text-sm font-semibold">Verification status<select v-model="selectedQuestion.status" class="rounded-lg border border-[#23203A]/15 bg-white px-3 py-2.5 text-sm"><option>DRAFT</option><option>PENDING</option><option>APPROVED</option><option>REJECTED</option></select></label>
          <label class="grid gap-1 text-sm font-semibold">Tags, comma separated<input :value="selectedQuestion.tags.join(', ')" class="rounded-lg border border-[#23203A]/15 px-3 py-2.5 text-sm" @change="selectedQuestion.tags = ($event.target as HTMLInputElement).value.split(',').map((tag) => tag.trim()).filter(Boolean)" /></label>
          <div class="grid gap-2 text-sm font-semibold md:col-span-3">
            <label>Question images and diagrams <span class="font-normal text-[#23203A]/50">(image files up to 1 MB)</span><input type="file" accept="image/*" class="mt-1 block w-full rounded-lg border border-[#23203A]/15 p-2 text-xs" @change="addQuestionMedia" /></label>
            <div v-if="selectedQuestion.media.length" class="flex flex-wrap gap-3">
              <figure v-for="(media, index) in selectedQuestion.media" :key="`${media.url}-${index}`" class="relative rounded-lg border p-2">
                <img :src="media.url" :alt="media.label || 'Question illustration'" class="h-24 max-w-40 object-contain" />
                <figcaption class="max-w-40 truncate text-xs font-normal">{{ media.label || media.kind }}</figcaption>
                <button class="absolute right-1 top-1 rounded bg-white p-1 text-red-600 shadow" :aria-label="`Remove image ${index + 1}`" @click="selectedQuestion!.media.splice(index, 1)"><X class="h-3 w-3" /></button>
              </figure>
            </div>
          </div>
        </div>
        <div class="mt-6 flex flex-wrap gap-2">
          <button :disabled="busy || !hasWriteAccess" class="min-h-11 rounded-xl bg-[#2F5FE0] px-5 text-sm font-bold text-white disabled:opacity-50" @click="saveQuestion">Save changes</button>
          <button v-if="selectedQuestion.status !== 'APPROVED' && hasWriteAccess" class="min-h-11 rounded-xl bg-[#1FA45C] px-5 text-sm font-bold text-white" @click="setQuestionStatus(selectedQuestion, 'APPROVED')">Approve question</button>
          <button v-if="hasWriteAccess" class="min-h-11 rounded-xl border border-red-200 px-5 text-sm font-bold text-red-700" @click="deleteQuestion(selectedQuestion)">Delete</button>
        </div>
        <div v-if="selectedQuestion.sources.length" class="mt-6 rounded-xl bg-[#FBF8F1] p-4 text-sm">
          <h3 class="font-bold">Source record</h3>
          <p class="mt-1 text-[#23203A]/60">{{ selectedQuestion.sources[0].paperName }} · {{ selectedQuestion.sources[0].year || "Year unknown" }} · {{ selectedQuestion.sources[0].examSession || "Session unknown" }} · {{ selectedQuestion.sources[0].originalFileName || "File unavailable" }}</p>
        </div>
      </section>

      <section v-else-if="isPapers" class="rounded-2xl border border-[#23203A]/10 bg-white p-5 sm:p-6">
        <div class="flex flex-wrap items-end justify-between gap-3"><div><h2 class="text-xl font-bold">Generated papers</h2><p class="mt-1 text-sm text-[#23203A]/55">Saved question snapshots will not change when the bank is edited.</p></div><label class="relative"><Search class="absolute left-3 top-3 h-4 w-4 text-[#23203A]/40" /><input v-model="paperQuery" placeholder="Search papers" class="min-h-10 rounded-lg border border-[#23203A]/15 pl-9 pr-3 text-sm" /></label></div>
        <div v-if="!generatedPapers.length" class="mt-5 rounded-xl border border-dashed border-[#23203A]/15 py-14 text-center text-sm text-[#23203A]/55">No saved papers yet. <RouterLink to="/question-bank/generator" class="font-bold text-[#2F5FE0]">Generate your first paper</RouterLink></div>
        <div v-else class="mt-4 divide-y divide-[#23203A]/[0.08]">
          <article v-for="paper in generatedPapers" :key="paper.id" class="flex flex-wrap items-center justify-between gap-3 py-4">
            <div><h3 class="font-bold">{{ paper.title }}</h3><p class="mt-1 text-xs text-[#23203A]/55">{{ formatClass(paper.standard) }} · {{ paper.subjectName }} · {{ paper.totalMarks }} marks · {{ paper.questions.length }} questions · {{ new Date(paper.createdAt).toLocaleDateString() }} · {{ paper.createdBy?.name || "Unknown creator" }}</p></div>
            <div class="flex flex-wrap gap-2"><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="previewStoredPaper(paper)">Preview</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="editPaper(paper)">Edit / regenerate</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="duplicatePaper(paper)">Duplicate</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="openPdfSettings(paper, 'paper')">Question PDF</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="openPdfSettings(paper, 'answers')">Answer key</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="openPdfSettings(paper, 'solutions')">Solutions</button><button class="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700" @click="deletePaper(paper)">Delete</button></div>
          </article>
        </div>
      </section>

      <section v-if="previewPaper" class="mt-5 rounded-2xl border border-[#23203A]/10 bg-white p-5 print:hidden sm:p-6">
        <div class="flex flex-wrap items-center justify-between gap-3"><div><h2 class="text-xl font-bold">Paper preview</h2><p class="mt-1 text-sm text-[#23203A]/55">Verify the content before downloading.</p></div><div class="flex flex-wrap gap-2"><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="openPdfSettings(previewPaper, 'paper')">Question Paper PDF</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="openPdfSettings(previewPaper, 'answers')">Answer Key PDF</button><button class="rounded-lg border px-3 py-2 text-xs font-bold" @click="openPdfSettings(previewPaper, 'solutions')">Detailed Solutions PDF</button><button class="grid h-9 w-9 place-items-center rounded-lg border" aria-label="Close preview" @click="previewPaper = null"><X class="h-4 w-4" /></button></div></div>
        <div class="mt-5 rounded-xl border border-[#23203A]/10 p-6">
          <div class="border-b border-[#23203A]/10 pb-4 text-center">
            <h3 class="text-xl font-bold">{{ previewPaper.title }}</h3>
            <p class="mt-1 text-sm text-[#23203A]/60">Maharashtra State Board · Class {{ previewPaper.standard }} · {{ previewPaper.subjectName }} · {{ previewPaper.totalMarks }} marks</p>
            <p class="mt-1 text-sm text-[#23203A]/60">{{ previewPaper.instructions || "General instructions" }}</p>
          </div>
          <article v-for="(item, index) in previewPaper.questions" :key="item.id || index" class="border-b border-[#23203A]/[0.07] py-3 text-sm leading-6">
            <h4 v-if="item.section && (index === 0 || previewPaper.questions[index - 1]?.section !== item.section)" class="mb-2 font-bold">Section {{ item.section }}</h4>
            <b>{{ snapshotQuestionNumber(item, index) }}.</b> <MathText :text="snapshotText(item)" />
            <span class="ml-2 text-xs text-[#23203A]/55">[{{ getSnapshot(item).marks }} marks]</span>
            <ul v-if="optionList(getSnapshot(item).options).length" class="mt-1 list-disc pl-8 text-[#23203A]/75"><li v-for="option in optionList(getSnapshot(item).options)" :key="option"><MathText :text="option" /></li></ul>
            <div v-for="(subQuestion, subIndex) in snapshotSubQuestions(item)" :key="subIndex" class="ml-5 mt-2"><b>({{ String.fromCharCode(97 + subIndex) }})</b> <MathText :text="subQuestion.text" /><span v-if="subQuestion.marks" class="ml-2 text-xs">[{{ subQuestion.marks }}]</span></div>
            <figure v-for="(media, mediaIndex) in snapshotMedia(item)" :key="mediaIndex" class="mt-2">
              <img v-if="media.kind === 'image' || media.kind === 'diagram'" :src="media.url" :alt="media.label || 'Question illustration'" class="max-h-72 max-w-full object-contain" />
              <figcaption v-else-if="media.label" class="text-xs text-[#23203A]/55">{{ media.label }}</figcaption>
            </figure>
            <p v-if="printMode !== 'paper'" class="mt-2 text-[#23203A]/65">{{ printMode === "answers" ? snapshotAnswer(item) || "Answer not provided in the source material." : snapshotSolution(item) || "Solution not provided in the source material." }}</p>
          </article>
        </div>
      </section>
    </main>

    <div v-if="isGenerator && selectedIds.size" class="qb-action-bar fixed inset-x-0 bottom-0 z-30 border-t border-slate-700 bg-[#111827]/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white shadow-[0_-8px_30px_rgba(0,0,0,0.3)] backdrop-blur">
      <div class="mx-auto flex max-w-7xl items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="truncate text-sm font-bold">{{ selectedIds.size }} questions selected</p>
          <p class="text-xs" :class="selectedMarks === generator.totalMarks ? 'text-emerald-300' : 'text-amber-300'">{{ selectedMarks }} / {{ generator.totalMarks }} marks{{ selectedMarks === generator.totalMarks ? " · total matched" : " · adjust target marks to export" }}</p>
        </div>
        <button :disabled="!canSaveGenerated" class="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-[#2e80c7] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" @click="openPdfSettings()"><FileText class="h-4 w-4" />Generate complete paper PDF</button>
      </div>
    </div>

    <div v-if="pdfSettingsOpen" class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-5" @click.self="pdfSettingsOpen = false">
      <section class="w-full max-w-xl overflow-hidden rounded-t-2xl border border-slate-700 bg-[#151e30] text-slate-100 shadow-2xl sm:rounded-2xl" role="dialog" aria-modal="true" aria-labelledby="pdf-settings-title">
        <div class="flex items-center justify-between border-b border-slate-700 px-5 py-4">
          <h2 id="pdf-settings-title" class="text-lg font-bold">Customize your paper PDF</h2>
          <button class="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-slate-700 hover:text-white" aria-label="Close PDF settings" @click="pdfSettingsOpen = false"><X class="h-5 w-5" /></button>
        </div>
        <div class="max-h-[72vh] space-y-4 overflow-y-auto px-5 py-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="qb-field">Institute name<input v-model="pdfSettings.instituteName" class="qb-input" /></label>
            <label class="qb-field">Test name<input v-model="pdfSettings.testName" class="qb-input" /></label>
            <label class="qb-field">Exam date<input v-model="pdfSettings.examDate" type="date" class="qb-input" /></label>
            <label class="qb-field">Duration<input v-model="pdfSettings.durationLabel" class="qb-input" placeholder="3 Hours" /></label>
          </div>
          <label class="flex items-center gap-2 text-sm text-slate-300"><input v-model="pdfSettings.hideDateTime" type="checkbox" class="accent-sky-400" />Hide date and duration</label>
          <fieldset class="rounded-xl border border-slate-700 p-3">
            <legend class="px-1 text-xs font-bold text-slate-300">Watermark</legend>
            <div class="flex gap-4 text-sm"><label class="flex items-center gap-2"><input v-model="pdfSettings.watermarkMode" type="radio" value="logo" />Logo</label><label class="flex items-center gap-2"><input v-model="pdfSettings.watermarkMode" type="radio" value="text" />Text</label></div>
            <input v-if="pdfSettings.watermarkMode === 'text'" v-model="pdfSettings.watermarkText" class="qb-input mt-3" placeholder="Watermark text" />
            <label v-else class="mt-3 block text-xs text-slate-400">Choose a logo image (optional)<input type="file" accept="image/*" class="mt-2 block w-full rounded-lg border border-slate-700 bg-[#101827] p-2 text-xs" @change="updateWatermarkLogo" /></label>
          </fieldset>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="qb-field">Option display<select v-model="pdfSettings.optionLabels" class="qb-input"><option value="letters">(A) (B) (C) (D)</option><option value="numbers">1. 2. 3. 4.</option></select></label>
            <label class="qb-field">Question numbering<select v-model="pdfSettings.numberingStyle" class="qb-input"><option value="number">1, 2, 3…</option><option value="question">Q. 1, Q. 2…</option></select></label>
            <label class="qb-field">Paper set<select v-model="pdfSettings.paperSet" class="qb-input"><option value="1">Set 1</option><option value="2">Set 2</option><option value="3">Set 3</option><option value="4">Set 4</option></select></label>
            <label class="qb-field">Footer / wishing text<input v-model="pdfSettings.wishingText" class="qb-input" placeholder="Best of luck!" /></label>
          </div>
          <div class="grid gap-2 sm:grid-cols-2">
            <label class="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm"><input v-model="pdfSettings.withBorder" type="checkbox" class="accent-sky-400" />With border</label>
            <label class="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm"><input v-model="pdfSettings.twoColumns" type="checkbox" class="accent-sky-400" />2 columns</label>
            <label class="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm"><input v-model="pdfSettings.showRemarks" type="checkbox" class="accent-sky-400" />Show remark lines</label>
            <label class="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm"><input v-model="pdfSettings.hideMarks" type="checkbox" class="accent-sky-400" />Hide marks</label>
            <label v-if="!pdfExportTarget" class="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm sm:col-span-2"><input v-model="pdfSettings.savePaper" type="checkbox" class="accent-sky-400" />Save a snapshot to Generated Papers</label>
          </div>
        </div>
        <div class="flex gap-2 border-t border-slate-700 p-4">
          <button class="min-h-11 flex-1 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-300 hover:bg-slate-700" @click="pdfSettingsOpen = false">Cancel</button>
          <button :disabled="busy" class="min-h-11 flex-1 rounded-xl bg-[#2e80c7] px-4 text-sm font-bold text-white disabled:opacity-50" @click="exportConfiguredPaper"><LoaderCircle v-if="busy" class="mr-1 inline h-4 w-4 animate-spin" />Set &amp; download PDF</button>
        </div>
      </section>
    </div>

    <section v-if="previewPaper" class="paper-print hidden" :class="{ 'paper-border': pdfSettings.withBorder, 'paper-two-columns': pdfSettings.twoColumns }">
      <div v-if="pdfSettings.watermarkMode === 'text' && pdfSettings.watermarkText" class="paper-watermark">{{ pdfSettings.watermarkText }}</div>
      <img v-else-if="pdfSettings.watermarkMode === 'logo' && pdfSettings.watermarkLogo" :src="pdfSettings.watermarkLogo" class="paper-watermark-logo" alt="" />
      <div class="paper-header">
        <p v-if="pdfSettings.instituteName">{{ pdfSettings.instituteName }}</p>
        <h1>{{ pdfSettings.testName || previewPaper.title }}</h1>
        <p>Maharashtra State Board · {{ formatClass(previewPaper.standard) }}<span v-if="previewPaper.stream"> · {{ previewPaper.stream }}</span></p>
        <p>{{ previewPaper.subjectName }} · {{ previewPaper.medium }}<template v-if="!pdfSettings.hideDateTime"> · {{ pdfSettings.durationLabel || `${previewPaper.durationMinutes} minutes` }}</template> · {{ previewPaper.totalMarks }} marks</p>
        <p v-if="!pdfSettings.hideDateTime">Date: {{ pdfSettings.examDate }}</p>
        <p>Set {{ pdfSettings.paperSet }}</p>
        <p v-if="previewPaper.instructions">{{ previewPaper.instructions }}</p>
        <p v-if="pdfSettings.wishingText">{{ pdfSettings.wishingText }}</p>
        <p v-else-if="previewPaper.footer">{{ previewPaper.footer }}</p>
        <h2 v-if="printMode === 'answers'">Answer Key</h2><h2 v-else-if="printMode === 'solutions'">Detailed Solutions</h2>
      </div>
      <article v-for="(item, index) in previewPaper.questions" :key="item.id || index" class="paper-question">
        <template v-if="printMode === 'paper'">
          <h2 v-if="item.section && (index === 0 || previewPaper.questions[index - 1]?.section !== item.section)">Section {{ item.section }}</h2>
          <p><b>{{ snapshotQuestionNumber(item, index) }}.</b> <MathText :text="snapshotText(item)" /> <b v-if="!pdfSettings.hideMarks" class="paper-marks">[{{ getSnapshot(item).marks }}]</b></p>
          <ul v-if="optionList(getSnapshot(item).options).length" class="paper-options"><li v-for="(option, optionIndex) in optionList(getSnapshot(item).options)" :key="optionIndex"><b>{{ pdfOptionLabel(optionIndex) }}</b> <MathText :text="option" /></li></ul>
          <div v-for="(subQuestion, subIndex) in snapshotSubQuestions(item)" :key="subIndex" class="paper-subquestion"><b>({{ String.fromCharCode(97 + subIndex) }})</b> <MathText :text="subQuestion.text" /><b v-if="subQuestion.marks && !pdfSettings.hideMarks" class="paper-marks">[{{ subQuestion.marks }}]</b></div>
          <figure v-for="(media, mediaIndex) in snapshotMedia(item)" :key="mediaIndex" class="paper-media">
            <img v-if="media.kind === 'image' || media.kind === 'diagram'" :src="media.url" :alt="media.label || 'Question illustration'" />
            <figcaption v-else-if="media.kind === 'equation'"><MathText :text="media.url" /></figcaption>
          </figure>
          <div v-if="pdfSettings.showRemarks" class="paper-remark">Remark: ______________________________________________</div>
        </template>
        <template v-else-if="printMode === 'answers'"><p><b>{{ snapshotQuestionNumber(item, index) }}.</b> {{ snapshotAnswer(item) || "Answer not provided in the source material." }}</p></template>
        <template v-else><p><b>{{ snapshotQuestionNumber(item, index) }}.</b> {{ snapshotSolution(item) || "Solution not provided in the source material." }}</p></template>
      </article>
    </section>
  </div>
</template>

<style>
.question-bank-generator {
  min-height: 100vh;
  background: #111827;
}

.question-bank-generator .generator-main {
  padding-bottom: 7rem;
}

.question-bank-generator .qb-field {
  display: grid;
  gap: 0.35rem;
  color: #cbd5e1;
  font-size: 0.72rem;
  font-weight: 650;
}

.question-bank-generator .qb-input {
  min-height: 2.45rem;
  width: 100%;
  border: 1px solid #334155;
  border-radius: 0.6rem;
  background: #101827;
  padding: 0.55rem 0.7rem;
  color: #f8fafc;
  font-size: 0.82rem;
}

.question-bank-generator .qb-input:focus {
  border-color: #38bdf8;
  outline: 2px solid rgb(56 189 248 / 22%);
}

.question-bank-generator .qb-input option {
  background: #101827;
}

.paper-print {
  position: relative;
  box-sizing: border-box;
  overflow: hidden;
}

.paper-print.paper-border {
  border: 1px solid #333;
  outline: 1px solid #aaa;
  outline-offset: -5px;
  padding: 18mm 20mm !important;
}

.paper-print.paper-two-columns {
  display: grid !important;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 9mm;
}

.paper-two-columns .paper-header {
  grid-column: 1 / -1;
}

.paper-watermark {
  position: absolute;
  z-index: 0;
  top: 45%;
  left: 50%;
  color: rgb(35 32 58 / 9%);
  font-size: 50pt;
  font-weight: 800;
  transform: translate(-50%, -50%) rotate(-32deg);
  white-space: nowrap;
  pointer-events: none;
}

.paper-watermark-logo {
  position: absolute;
  z-index: 0;
  top: 42%;
  left: 50%;
  width: 48mm;
  max-height: 48mm;
  object-fit: contain;
  opacity: 0.08;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.paper-print > *:not(.paper-watermark):not(.paper-watermark-logo) {
  position: relative;
  z-index: 1;
}

.paper-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.5mm 5mm;
  margin: 2mm 0 0 8mm;
  padding: 0;
  list-style: none;
}

.paper-options li {
  break-inside: avoid;
}

.paper-remark {
  margin: 3mm 0 0 8mm;
  color: #555;
  font-size: 9pt;
}

@media print {
  body * { visibility: hidden !important; }
  .paper-print, .paper-print * { visibility: visible !important; }
  .paper-print { display: block !important; position: absolute; inset: 0; width: 100%; padding: 14mm 16mm; color: #111; background: #fff; font-family: Arial, "Noto Sans Devanagari", sans-serif; font-size: 11pt; line-height: 1.55; }
  .paper-header { margin-bottom: 12mm; border-bottom: 1px solid #888; padding-bottom: 5mm; text-align: center; }
  .paper-header h1 { margin: 0 0 3mm; font-size: 18pt; }
  .paper-header h2 { margin-top: 6mm; font-size: 15pt; }
  .paper-header p { margin: 1.5mm 0; }
  .paper-question { break-inside: avoid; margin: 0 0 6mm; }
  .paper-question h2 { margin: 5mm 0 3mm; font-size: 13pt; }
  .paper-question ul { margin: 2mm 0 0 8mm; }
  .paper-subquestion { margin: 2mm 0 0 8mm; }
  .paper-media img { display: block; max-width: 100%; max-height: 65mm; margin: 3mm auto; object-fit: contain; }
  .paper-marks { float: right; white-space: nowrap; }
  @page { size: A4; margin: 0; }
}
</style>
