<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useRouter } from "vue-router"
import AppNav from "@/components/AppNav.vue"
import AttendancePanel from "@/components/institute/AttendancePanel.vue"
import MyPayCard from "@/components/institute/MyPayCard.vue"
import QuestionBankPanel from "@/components/institute/QuestionBankPanel.vue"
import { platformApiUrl } from "@/lib/platformApi"
import { refreshSession } from "@/lib/useSession"

type TeacherMembership = {
  id: string
  role: "OWNER" | "ADMIN" | "CONDUCTOR" | "VIEWER"
  institute: { id: string; name: string; slug: string }
}
type Assignment = { id: string; standard: string; subject: string; batch: string | null }
type Note = {
  id: string
  title: string
  description: string
  standard: string
  subject: string
  batch: string | null
  category: string
  academicYear: string | null
  pyqYear: number | null
  chapter: string | null
  tags: string[]
  fileSize: number
  allowDownload: boolean
  status: "DRAFT" | "PUBLISHED" | "UNPUBLISHED" | "ARCHIVED"
  scheduledAt: string | null
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}
type Dashboard = {
  totalNotes: number
  publishedNotes: number
  draftNotes: number
  totalAssignedClasses: number
  assignedClasses: Assignment[]
  recentUploads: Note[]
}

const MAX_PDF_SIZE = 4_500_000
const router = useRouter()
const memberships = ref<TeacherMembership[]>([])
const instituteId = ref("")
const teacherName = ref("")
const assignments = ref<Assignment[]>([])
const dashboard = ref<Dashboard | null>(null)
const notes = ref<Note[]>([])
const notesCursor = ref<string | null>(null)
const activeTab = ref<"Dashboard" | "Attendance" | "Question Bank" | "Upload Notes" | "Manage Notes" | "My Classes" | "My Profile">("Dashboard")
const attendancePanel = ref<InstanceType<typeof AttendancePanel> | null>(null)
const loading = ref(true)
const busy = ref(false)
const error = ref("")
const success = ref("")
const uploadFile = ref<File | null>(null)
let compressorWindow: Window | null = null
const selectedAssignmentId = ref("")
const category = ref("Class Notes")
const customPyqYear = ref("")
const form = ref({
  title: "",
  description: "",
  academicYear: "",
  pyqYear: "",
  chapter: "",
  tags: "",
  allowDownload: true,
  scheduledAt: "",
})
const search = ref("")
const filterSubject = ref("")
const filterStandard = ref("")
const filterCategory = ref("")
const filterAcademicYear = ref("")
const filterStatus = ref("")
const editingNote = ref<Note | null>(null)
const editForm = ref({ title: "", description: "", assignmentId: "", category: "", academicYear: "", pyqYear: "", chapter: "", tags: "", allowDownload: true, scheduledAt: "" })

const activeMembership = computed(() => memberships.value.find((membership) => membership.institute.id === instituteId.value) || null)
const selectedAssignment = computed(() => assignments.value.find((assignment) => assignment.id === selectedAssignmentId.value) || null)
const uploadFileProblem = computed(() => {
  const file = uploadFile.value
  if (!file) return ""
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    return "This file is not a PDF. Choose a PDF file."
  }
  if (file.size > MAX_PDF_SIZE) {
    return `This PDF is ${(file.size / 1_000_000).toFixed(1)} MB; the upload limit is 4.5 MB. Compress it or choose a smaller PDF.`
  }
  return ""
})
const uploadBlockReason = computed(() => {
  if (!assignments.value.length) return "Your account has no class/subject assignment yet. Ask your institute admin to assign one before uploading."
  if (!selectedAssignment.value) return "Select one of your assigned classes and subjects to continue."
  if (!uploadFile.value) return "Choose a PDF file to upload."
  return uploadFileProblem.value
})
const categoryOptions = ["Class Notes", "DPP", "Assignments", "PYQs", "Important Questions", "Formula Sheets", "Revision Notes", "Practice Questions", "Practice Papers", "Mock Tests", "Other"]
const pyqYears = computed(() => {
  const currentYear = new Date().getFullYear()
  return Array.from({ length: 4 }, (_, index) => currentYear - index)
})

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(platformApiUrl(`/api/platform${path}`), { credentials: "same-origin", ...init })
  const result = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

function instituteParam(): string {
  return `instituteId=${encodeURIComponent(instituteId.value)}`
}

async function initialize() {
  loading.value = true
  error.value = ""
  try {
    const result = await apiJson<{ user: { name: string }; memberships: TeacherMembership[] }>("/me")
    memberships.value = result.memberships.filter((membership) => membership.role === "CONDUCTOR")
    teacherName.value = result.user.name
    instituteId.value = memberships.value[0]?.institute.id || ""
    if (!instituteId.value) {
      error.value = "No teacher account is assigned to this profile. Ask your institute admin to invite you and assign classes."
      return
    }
    await loadWorkspace()
  } catch (reason) {
    if (reason instanceof Error && reason.message.toLowerCase().includes("sign in")) {
      await router.replace("/platform/sign-in")
    } else {
      error.value = reason instanceof Error ? reason.message : String(reason)
    }
  } finally {
    loading.value = false
  }
}

async function loadWorkspace() {
  if (!instituteId.value) return
  error.value = ""
  try {
    const [dash, assigned] = await Promise.all([
      apiJson<Dashboard>(`/teacher/dashboard?${instituteParam()}`),
      apiJson<{ assignments: Assignment[] }>(`/teacher/assignments?${instituteParam()}`),
    ])
    dashboard.value = dash
    assignments.value = assigned.assignments
    if (!selectedAssignmentId.value && assignments.value.length) selectedAssignmentId.value = assignments.value[0].id
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadNotes(append = false) {
  if (!instituteId.value) return
  busy.value = true
  error.value = ""
  const params = new URLSearchParams({ instituteId: instituteId.value, limit: "50" })
  if (append && notesCursor.value) params.set("cursor", notesCursor.value)
  if (search.value.trim()) params.set("search", search.value.trim())
  if (filterSubject.value) params.set("subject", filterSubject.value)
  if (filterStandard.value) params.set("standard", filterStandard.value)
  if (filterCategory.value) params.set("category", filterCategory.value)
  if (filterAcademicYear.value) params.set("academicYear", filterAcademicYear.value)
  if (filterStatus.value) params.set("status", filterStatus.value)
  try {
    const result = await apiJson<{ notes: Note[]; nextCursor: string | null }>(`/teacher/notes?${params.toString()}`)
    notes.value = append ? [...notes.value, ...result.notes] : result.notes
    notesCursor.value = result.nextCursor
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function selectTab(tab: typeof activeTab.value) {
  if (activeTab.value === "Attendance" && tab !== "Attendance" && attendancePanel.value?.hasUnsavedChanges() &&
    !window.confirm("You have unsaved attendance. Leave without saving?")) return
  activeTab.value = tab
  success.value = ""
  if (tab === "Dashboard") await loadWorkspace()
  if (tab === "Manage Notes") await loadNotes()
}

function formatBytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function dateTime(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "—"
}

function handleFileDrop(event: DragEvent) {
  event.preventDefault()
  const file = event.dataTransfer?.files[0]
  if (!file) return
  uploadFile.value = file
}

function openExamNixCompressor() {
  if (!uploadFile.value || uploadFile.value.size <= MAX_PDF_SIZE) return
  const popup = window.open('/examnix-compressor/index.html?examnix=1', '_blank')
  if (!popup) {
    error.value = "Allow pop-ups to open the Examnix PDF compressor."
    return
  }
  compressorWindow = popup
  const sourceFile = uploadFile.value
  popup.addEventListener("load", () => {
    if (compressorWindow === popup && !popup.closed) {
      popup.postMessage({ type: "examnix-compress-file", file: sourceFile }, window.location.origin)
    }
  }, { once: true })
}

function handleCompressorMessage(event: MessageEvent) {
  if (event.origin !== window.location.origin || event.source !== compressorWindow || event.data?.type !== "examnix-compressed-pdf" || !(event.data.file instanceof File)) return
  uploadFile.value = event.data.file
  compressorWindow = null
  const input = document.getElementById("teacher-pdf-upload") as HTMLInputElement | null
  if (input) input.value = ""
  if (event.data.file.size <= MAX_PDF_SIZE) {
    success.value = `Compressed PDF ready (${formatBytes(event.data.file.size)}). Review it, then upload as a draft.`
    error.value = ""
  } else {
    error.value = `The compressed PDF is still ${(event.data.file.size / 1_000_000).toFixed(1)} MB, above the 4.5 MB upload limit. Try a stronger compression mode.`
  }
}

function handleFileSelect(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  uploadFile.value = input.files?.[0] || null
}

async function uploadNote() {
  if (!selectedAssignment.value) {
    error.value = "Select one of your assigned classes first."
    return
  }
  if (!uploadFile.value) {
    error.value = "Choose a PDF to upload."
    return
  }
  if (uploadFileProblem.value) {
    error.value = uploadFileProblem.value
    return
  }
  busy.value = true
  error.value = ""
  success.value = ""
  try {
    const metadata = {
      title: form.value.title,
      description: form.value.description,
      standard: selectedAssignment.value.standard,
      subject: selectedAssignment.value.subject,
      batch: selectedAssignment.value.batch,
      category: category.value,
      academicYear: form.value.academicYear || null,
      pyqYear: category.value === "PYQs"
        ? Number(customPyqYear.value === "custom" ? form.value.pyqYear : customPyqYear.value)
        : null,
      chapter: form.value.chapter || null,
      tags: form.value.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      allowDownload: form.value.allowDownload,
      scheduledAt: form.value.scheduledAt || null,
    }
    const response = await fetch(`/api/teacher-material-upload?instituteId=${encodeURIComponent(instituteId.value)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/pdf",
        "X-Study-Material-Metadata": encodeURIComponent(JSON.stringify(metadata)),
      },
      body: uploadFile.value,
    })
    const result = await response.json() as { error?: string }
    if (!response.ok) throw new Error(result.error || `Upload failed (${response.status}).`)
    success.value = "PDF uploaded as a draft. Publish it when it’s ready for students."
    form.value = { title: "", description: "", academicYear: "", pyqYear: "", chapter: "", tags: "", allowDownload: true, scheduledAt: "" }
    uploadFile.value = null
    const input = document.getElementById("teacher-pdf-upload") as HTMLInputElement | null
    if (input) input.value = ""
    await Promise.all([loadWorkspace(), loadNotes()])
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

function openPdf(note: Note, download = false) {
  const query = new URLSearchParams({ instituteId: instituteId.value })
  if (download) query.set("download", "1")
  window.open(platformApiUrl(`/api/platform/teacher/notes/${encodeURIComponent(note.id)}/file?${query.toString()}`), "_blank", "noopener,noreferrer")
}

function beginEdit(note: Note) {
  editingNote.value = note
  const assignment = assignments.value.find((item) =>
    item.standard.toLowerCase() === note.standard.toLowerCase() &&
    item.subject.toLowerCase() === note.subject.toLowerCase() &&
    (item.batch == null || item.batch.toLowerCase() === (note.batch || "").toLowerCase()),
  )
  editForm.value = {
    title: note.title,
    description: note.description,
    assignmentId: assignment?.id || "",
    category: note.category,
    academicYear: note.academicYear || "",
    pyqYear: note.pyqYear ? String(note.pyqYear) : "",
    chapter: note.chapter || "",
    tags: note.tags.join(", "),
    allowDownload: note.allowDownload,
    scheduledAt: note.scheduledAt ? new Date(note.scheduledAt).toISOString().slice(0, 16) : "",
  }
}

async function saveEdit() {
  if (!editingNote.value) return
  const assignment = assignments.value.find((item) => item.id === editForm.value.assignmentId)
  if (!assignment) {
    error.value = "Choose one of your assigned class and subject combinations."
    return
  }
  busy.value = true
  error.value = ""
  try {
    await apiJson(`/teacher/notes/${encodeURIComponent(editingNote.value.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instituteId: instituteId.value,
        title: editForm.value.title,
        description: editForm.value.description,
        standard: assignment.standard,
        subject: assignment.subject,
        batch: assignment.batch,
        category: editForm.value.category,
        academicYear: editForm.value.academicYear || null,
        pyqYear: editForm.value.category === "PYQs" ? Number(editForm.value.pyqYear) : null,
        chapter: editForm.value.chapter || null,
        tags: editForm.value.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
        allowDownload: editForm.value.allowDownload,
        scheduledAt: editForm.value.scheduledAt || null,
      }),
    })
    editingNote.value = null
    success.value = "Note updated."
    await Promise.all([loadNotes(), loadWorkspace()])
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function setStatus(note: Note, action: "publish" | "unpublish" | "archive") {
  busy.value = true
  error.value = ""
  try {
    await apiJson(`/teacher/notes/${encodeURIComponent(note.id)}/${action}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instituteId: instituteId.value }),
    })
    success.value = action === "publish" ? "Note published for your assigned students."
      : action === "archive" ? "Note archived." : "Note unpublished."
    await Promise.all([loadNotes(), loadWorkspace()])
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function deleteNote(note: Note) {
  if (!window.confirm(`Delete "${note.title}" and its stored PDF? This cannot be undone.`)) return
  busy.value = true
  error.value = ""
  try {
    await apiJson(`/teacher/notes/${encodeURIComponent(note.id)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instituteId: instituteId.value }),
    })
    success.value = "Note deleted."
    await Promise.all([loadNotes(), loadWorkspace()])
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function signOut() {
  await apiJson("/auth/logout", { method: "POST" })
  void refreshSession()
  await router.replace("/platform/sign-in")
}

onMounted(() => {
  window.addEventListener("message", handleCompressorMessage)
  void initialize()
})
</script>

<template>
  <div class="paper-page min-h-screen overflow-x-hidden pb-16 pt-24 text-ink sm:pt-28">
    <AppNav />
    <main class="mx-auto max-w-6xl px-4 sm:px-5">
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div><p class="font-mono text-[11px] uppercase tracking-[0.25em] text-pen">Examnix · Teacher portal</p><h1 class="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Teach. Share. Support.</h1><p class="mt-2 text-sm text-ink/55">{{ activeMembership?.institute.name || "Your assigned classes and materials" }}<span v-if="teacherName"> · {{ teacherName }}</span></p></div>
        <div v-if="activeMembership" class="flex flex-wrap items-center gap-2">
          <a href="/boarddeck" class="inline-flex min-h-[40px] items-center rounded-xl bg-pen/10 px-4 py-2 text-sm font-bold text-pen ring-1 ring-pen/25 hover:bg-pen/15" title="PYQs, mock papers and the question paper / DPP generator">Boarddeck · Paper generator</a>
          <button class="min-h-10 rounded-xl border border-ink/15 bg-white px-4 py-2 text-sm font-bold text-ink/65" @click="signOut">Sign out</button>
        </div>
      </header>

      <p v-if="loading" class="mt-6 rounded-xl bg-white p-5 text-sm text-ink/55">Loading your teacher workspace…</p>
      <p v-if="error" class="mt-5 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>
      <p v-if="success" class="mt-3 rounded-xl border border-correct/20 bg-correct/5 p-3 text-sm text-correct" role="status">{{ success }}</p>

      <template v-if="activeMembership && !loading">
        <nav class="mt-5 hidden flex-wrap gap-2 rounded-2xl bg-white/75 p-2 ring-1 ring-ink/[0.06] sm:flex" aria-label="Teacher portal sections">
          <button v-for="tab in ['Dashboard', 'Attendance', 'Question Bank', 'Upload Notes', 'Manage Notes', 'My Classes', 'My Profile'] as const" :key="tab" class="min-h-10 rounded-xl px-4 py-2 text-sm font-bold" :class="activeTab === tab ? 'bg-pen text-white' : 'text-ink/60 hover:bg-paper'" @click="selectTab(tab)">{{ tab }}</button>
        </nav>

        <AttendancePanel v-if="activeTab === 'Attendance'" ref="attendancePanel" :institute-id="activeMembership.institute.id" :institute-name="activeMembership.institute.name" />
        <QuestionBankPanel v-else-if="activeTab === 'Question Bank'" :institute-id="activeMembership.institute.id" :can-delete="false" />
        <section v-else-if="activeTab === 'Dashboard'" class="mt-5">
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <article class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]"><p class="text-xs text-ink/50">Total notes</p><b class="mt-1 block font-display text-3xl">{{ dashboard?.totalNotes ?? 0 }}</b></article>
            <article class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]"><p class="text-xs text-ink/50">Published</p><b class="mt-1 block font-display text-3xl text-correct">{{ dashboard?.publishedNotes ?? 0 }}</b></article>
            <article class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]"><p class="text-xs text-ink/50">Drafts</p><b class="mt-1 block font-display text-3xl">{{ dashboard?.draftNotes ?? 0 }}</b></article>
            <article class="rounded-2xl bg-hlyellow/25 p-4 ring-1 ring-hlyellow/45"><p class="text-xs text-ink/60">Assigned classes</p><b class="mt-1 block font-display text-3xl">{{ dashboard?.totalAssignedClasses ?? 0 }}</b></article>
          </div>
          <MyPayCard class="mt-5" :institute-id="activeMembership.institute.id" />
          <div class="mt-5 grid gap-4 lg:grid-cols-2">
            <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5"><div class="flex items-center justify-between"><h2 class="font-display text-xl font-bold">Recent uploads</h2><button class="text-sm font-bold text-pen" @click="selectTab('Manage Notes')">Manage →</button></div><div v-if="dashboard?.recentUploads.length" class="mt-3 divide-y divide-ink/[0.07]"><article v-for="note in dashboard.recentUploads" :key="note.id" class="flex items-center justify-between gap-3 py-3"><span class="min-w-0"><b class="block truncate">{{ note.title }}</b><small class="text-ink/50">{{ note.subject }} · {{ dateTime(note.createdAt) }}</small></span><span class="rounded-full bg-paper px-2.5 py-1 font-mono text-[10px] font-bold">{{ note.status }}</span></article></div><p v-else class="mt-3 text-sm text-ink/50">Your uploaded materials will appear here.</p></section>
            <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5"><h2 class="font-display text-xl font-bold">Your assigned classes</h2><div v-if="assignments.length" class="mt-3 flex flex-wrap gap-2"><span v-for="assignment in assignments" :key="assignment.id" class="rounded-xl bg-paper px-3 py-2 text-sm font-semibold">{{ assignment.standard }} · {{ assignment.subject }}<span v-if="assignment.batch"> · {{ assignment.batch }}</span></span></div><p v-else class="mt-3 text-sm text-ink/50">Ask your institute admin to assign your classes and subjects.</p></section>
          </div>
        </section>

        <section v-else-if="activeTab === 'Upload Notes'" class="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.6fr)]">
          <form class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-6" @submit.prevent="uploadNote">
            <p class="font-mono text-[10px] uppercase tracking-wider text-pen">PDF · up to 4.5 MB</p><h2 class="mt-1 font-display text-2xl font-bold">Upload study material</h2>
            <label class="mt-4 block text-sm font-bold">Note title<input v-model.trim="form.title" required maxlength="160" class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm" placeholder="e.g. Chapter 4 — Worked examples" /></label>
            <label class="mt-3 block text-sm font-bold">Description<textarea v-model.trim="form.description" required maxlength="2000" rows="3" class="mt-1 w-full rounded-lg border border-ink/15 bg-paper px-3 py-2 text-sm" placeholder="What should students know about this resource?" /></label>
            <div class="mt-3 grid gap-3 sm:grid-cols-2">
              <label class="text-sm font-bold">Assigned class / subject<select v-model="selectedAssignmentId" required class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="" disabled>Select assignment</option><option v-for="assignment in assignments" :key="assignment.id" :value="assignment.id">{{ assignment.standard }} · {{ assignment.subject }}{{ assignment.batch ? ` · ${assignment.batch}` : " · All batches" }}</option></select></label>
              <label class="text-sm font-bold">Category<select v-model="category" class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option v-for="item in categoryOptions" :key="item">{{ item }}</option></select></label>
            </div>
            <p v-if="!assignments.length" class="mt-2 rounded-lg border border-hlyellow/45 bg-hlyellow/15 p-3 text-sm text-ink/70" role="status">No classes or subjects are assigned to your teacher account yet. Ask your institute admin to add an assignment in the Institute → Teacher class and subject assignments section.</p>
            <div v-if="category === 'PYQs'" class="mt-3 grid gap-3 sm:grid-cols-2">
              <label class="text-sm font-bold">PYQ year<select v-model="customPyqYear" required class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="" disabled>Select a year</option><option v-for="year in pyqYears" :key="year" :value="String(year)">{{ year }}</option><option value="custom">Custom year</option></select></label>
              <label v-if="customPyqYear === 'custom'" class="text-sm font-bold">Custom year<input v-model="form.pyqYear" type="number" min="1900" max="2200" required class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm" /></label>
            </div>
            <div class="mt-3 grid gap-3 sm:grid-cols-2">
              <label class="text-sm font-bold">Academic year (optional)<input v-model.trim="form.academicYear" maxlength="30" class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm" placeholder="2026–27" /></label>
              <label class="text-sm font-bold">Chapter / topic (optional)<input v-model.trim="form.chapter" maxlength="160" class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm" /></label>
              <label class="text-sm font-bold">Tags (comma separated)<input v-model.trim="form.tags" class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm" placeholder="revision, exam prep" /></label>
              <label class="text-sm font-bold">Publication date (optional)<input v-model="form.scheduledAt" type="datetime-local" class="mt-1 min-h-11 w-full rounded-lg border border-ink/15 bg-paper px-3 text-sm" /></label>
            </div>
            <label class="mt-3 flex min-h-11 items-center gap-2 text-sm font-semibold"><input v-model="form.allowDownload" type="checkbox" class="h-4 w-4 accent-[#3D5BD9]" /> Allow students to download this PDF</label>
            <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <label for="teacher-pdf-upload" class="flex min-h-28 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-ink/20 bg-paper/50 p-4 text-center hover:border-pen/50" @dragover.prevent @drop="handleFileDrop">
                <span class="max-w-full truncate text-sm font-bold">{{ uploadFile?.name || "Choose or drop a PDF file" }}</span><span class="mt-1 text-xs text-ink/50">{{ uploadFile ? formatBytes(uploadFile.size) : "PDF only ? maximum 4.5 MB" }}</span>
                <input id="teacher-pdf-upload" type="file" accept="application/pdf,.pdf" class="sr-only" @change="handleFileSelect" />
              </label>
              <button v-if="uploadFile && uploadFile.size > MAX_PDF_SIZE" type="button" class="min-h-12 rounded-xl border border-pen/20 bg-pen/[0.06] px-4 text-sm font-bold text-pen hover:bg-pen/10 sm:min-w-44" @click="openExamNixCompressor">Compress with Examnix</button>
            </div>
            <p v-if="uploadFileProblem" class="mt-2 rounded-lg border border-redmargin/25 bg-redmargin/[0.05] p-3 text-sm text-redmargin" role="alert">{{ uploadFileProblem }}</p>
            <p v-else-if="uploadBlockReason && assignments.length" class="mt-2 text-sm text-ink/55" role="status">{{ uploadBlockReason }}</p>
            <div v-if="busy" class="mt-3" role="progressbar" aria-label="Uploading study material"><div class="h-2 overflow-hidden rounded-full bg-paper"><div class="h-full w-1/2 rounded-full bg-pen" /></div><p class="mt-1 text-xs text-ink/50">Uploading and securely storing your PDF…</p></div>
            <button :disabled="busy || !!uploadBlockReason" class="mt-4 min-h-11 w-full rounded-xl bg-pen px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{{ busy ? "Uploading…" : "Upload as draft" }}</button>
          </form>
          <aside class="rounded-2xl bg-paper/70 p-5 ring-1 ring-ink/[0.06]"><h3 class="font-display text-lg font-bold">Before you publish</h3><ul class="mt-3 space-y-2 text-sm leading-relaxed text-ink/60"><li>• Students only see published materials assigned to their class.</li><li>• Your PDF is stored privately and served through an access-checked endpoint.</li><li>• You can revise, publish or unpublish notes from Manage Notes.</li></ul></aside>
        </section>

        <section v-else-if="activeTab === 'Manage Notes'" class="mt-5 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5">
          <h2 class="font-display text-2xl font-bold">Manage notes</h2>
          <div class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input v-model.trim="search" placeholder="Search title or notes" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <select v-model="filterSubject" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All subjects</option><option v-for="subject in [...new Set(assignments.map((item) => item.subject))]" :key="subject">{{ subject }}</option></select>
            <select v-model="filterStandard" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All standards</option><option v-for="standard in [...new Set(assignments.map((item) => item.standard))]" :key="standard">{{ standard }}</option></select>
            <select v-model="filterCategory" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All categories</option><option v-for="item in categoryOptions" :key="item">{{ item }}</option></select>
            <input v-model.trim="filterAcademicYear" placeholder="Academic year" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <select v-model="filterStatus" class="min-h-10 rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="">All statuses</option><option>DRAFT</option><option>PUBLISHED</option><option>UNPUBLISHED</option><option>ARCHIVED</option></select>
            <button class="min-h-10 rounded-lg bg-pen px-4 text-sm font-bold text-white" @click="loadNotes(false)">Apply filters</button>
          </div>
          <div v-if="editingNote" class="mt-4 rounded-xl border border-pen/15 bg-paper/60 p-4">
            <div class="flex justify-between gap-3"><h3 class="font-display text-lg font-bold">Edit note</h3><button class="text-sm font-bold text-ink/50 underline" @click="editingNote = null">Cancel</button></div>
            <div class="mt-3 grid gap-2 sm:grid-cols-2">
              <input v-model.trim="editForm.title" maxlength="160" aria-label="Note title" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm" />
              <select v-model="editForm.assignmentId" aria-label="Assigned class" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm"><option v-for="assignment in assignments" :key="assignment.id" :value="assignment.id">{{ assignment.standard }} · {{ assignment.subject }}{{ assignment.batch ? ` · ${assignment.batch}` : "" }}</option></select>
              <textarea v-model.trim="editForm.description" maxlength="2000" aria-label="Description" rows="3" class="rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm sm:col-span-2" />
              <select v-model="editForm.category" aria-label="Category" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm"><option v-for="item in categoryOptions" :key="item">{{ item }}</option></select>
              <input v-model.trim="editForm.academicYear" aria-label="Academic year" placeholder="Academic year" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm" />
              <input v-model.trim="editForm.pyqYear" aria-label="PYQ year" type="number" min="1900" max="2200" placeholder="PYQ year" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm" />
              <input v-model.trim="editForm.chapter" aria-label="Chapter / topic" placeholder="Chapter / topic" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm" />
              <input v-model.trim="editForm.tags" aria-label="Tags" placeholder="Tags, comma separated" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm" />
              <label class="flex items-center gap-2 text-sm"><input v-model="editForm.allowDownload" type="checkbox" /> Allow downloads</label>
              <input v-model="editForm.scheduledAt" aria-label="Publication date" type="datetime-local" class="min-h-10 rounded-lg border border-ink/15 bg-white px-3 text-sm" />
            </div>
            <button :disabled="busy" class="mt-3 min-h-10 rounded-lg bg-pen px-4 text-sm font-bold text-white disabled:opacity-50" @click="saveEdit">Save changes</button>
          </div>
          <div v-if="notes.length" class="mt-4 divide-y divide-ink/[0.07]">
            <article v-for="note in notes" :key="note.id" class="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div class="min-w-0"><div class="flex flex-wrap items-center gap-2"><h3 class="break-words font-display text-lg font-bold">{{ note.title }}</h3><span class="rounded-full px-2.5 py-1 font-mono text-[10px] font-bold" :class="note.status === 'PUBLISHED' ? 'bg-correct/10 text-correct' : note.status === 'DRAFT' ? 'bg-hlyellow/30 text-ink/70' : 'bg-ink/10 text-ink/55'">{{ note.status }}</span></div><p class="mt-1 text-xs text-ink/50">{{ note.subject }} · {{ note.standard }}<span v-if="note.batch"> · {{ note.batch }}</span> · {{ note.category }} · {{ formatBytes(note.fileSize) }}</p><p class="mt-1 text-xs text-ink/45">Uploaded {{ dateTime(note.createdAt) }}<span v-if="note.publishedAt"> · Published {{ dateTime(note.publishedAt) }}</span></p></div>
              <div class="flex flex-wrap gap-1.5">
                <button class="min-h-9 rounded-lg border border-ink/15 px-3 text-xs font-bold" @click="openPdf(note)">View</button>
                <button class="min-h-9 rounded-lg border border-ink/15 px-3 text-xs font-bold" @click="beginEdit(note)">Edit</button>
                <button v-if="note.status !== 'PUBLISHED'" :disabled="busy" class="min-h-9 rounded-lg bg-correct px-3 text-xs font-bold text-white disabled:opacity-50" @click="setStatus(note, 'publish')">Publish</button>
                <button v-else :disabled="busy" class="min-h-9 rounded-lg border border-hlyellow/60 px-3 text-xs font-bold disabled:opacity-50" @click="setStatus(note, 'unpublish')">Unpublish</button>
                <button v-if="note.status !== 'ARCHIVED'" :disabled="busy" class="min-h-9 rounded-lg border border-ink/15 px-3 text-xs font-bold disabled:opacity-50" @click="setStatus(note, 'archive')">Archive</button>
                <button :disabled="busy" class="min-h-9 rounded-lg border border-redmargin/25 px-3 text-xs font-bold text-redmargin disabled:opacity-50" @click="deleteNote(note)">Delete</button>
              </div>
            </article>
          </div>
          <p v-else-if="!busy" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-6 text-center text-sm text-ink/55">No notes match your filters.</p>
          <button v-if="notesCursor" :disabled="busy" class="mt-4 min-h-10 rounded-lg border border-ink/15 px-4 text-sm font-bold disabled:opacity-50" @click="loadNotes(true)">{{ busy ? "Loading…" : "Load more notes" }}</button>
        </section>

        <section v-else-if="activeTab === 'My Classes'" class="mt-5 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5"><h2 class="font-display text-2xl font-bold">My assigned classes</h2><div v-if="assignments.length" class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><article v-for="assignment in assignments" :key="assignment.id" class="rounded-xl border border-ink/[0.08] bg-paper/50 p-4"><p class="font-mono text-[10px] uppercase tracking-wide text-pen">Teaching assignment</p><h3 class="mt-1 font-display text-xl font-bold">{{ assignment.standard }}</h3><p class="mt-1 text-sm text-ink/60">{{ assignment.subject }}<span v-if="assignment.batch"> · {{ assignment.batch }}</span><span v-else> · All batches</span></p></article></div><p v-else class="mt-4 text-sm text-ink/50">You have no assigned classes. Contact your institute admin.</p></section>

        <section v-else-if="activeTab === 'My Profile'" class="mt-5 max-w-xl rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07]"><h2 class="font-display text-2xl font-bold">My profile</h2><dl class="mt-4 divide-y divide-ink/[0.07]"><div class="flex justify-between gap-3 py-3"><dt class="text-sm text-ink/50">Teacher</dt><dd class="text-right text-sm font-bold">{{ teacherName }}</dd></div><div class="flex justify-between gap-3 py-3"><dt class="text-sm text-ink/50">Institute</dt><dd class="text-right text-sm font-bold">{{ activeMembership.institute.name }}</dd></div><div class="flex justify-between gap-3 py-3"><dt class="text-sm text-ink/50">Assigned class/subjects</dt><dd class="text-right text-sm font-bold">{{ assignments.length }}</dd></div></dl></section>
      </template>
    </main>
    <nav v-if="activeMembership" class="fixed inset-x-0 bottom-0 z-30 border-t border-ink/10 bg-white/95 px-1 pb-[env(safe-area-inset-bottom)] pt-1 backdrop-blur sm:hidden" aria-label="Teacher portal sections"><div class="mx-auto grid max-w-xl grid-cols-7 gap-1"><button v-for="tab in ['Dashboard', 'Attendance', 'Question Bank', 'Upload Notes', 'Manage Notes', 'My Classes', 'My Profile'] as const" :key="tab" class="min-h-14 rounded-lg px-1 py-2 text-[10px] font-bold leading-tight" :class="activeTab === tab ? 'text-pen' : 'text-ink/45'" @click="selectTab(tab)">{{ tab === "Upload Notes" ? "Upload" : tab === "Manage Notes" ? "Manage" : tab === "My Classes" ? "Classes" : tab === "My Profile" ? "Profile" : tab === "Attendance" ? "Attend." : tab === "Question Bank" ? "Q bank" : "Home" }}</button></div></nav>
  </div>
</template>
