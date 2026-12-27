<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import ExcelJS from "exceljs"
import { ArrowLeft, CalendarCheck, Check, Copy, Download, History, MessageCircle, RotateCcw, Search, Sheet, Trash2 } from "lucide-vue-next"
import { errorText, initials, instituteApi, photoUrl, whatsappLink } from "./api"

type StartWith = { standard: string; batch: string; subject: string; date: string }
const props = defineProps<{ instituteId: string; instituteName: string; startWith?: StartWith | null }>()
const emit = defineEmits<{ started: [] }>()

type Status = "PRESENT" | "ABSENT" | "LATE" | "LEAVE"
type ClassOption = { standard: string; batches: string[]; subjects: string[]; studentCount: number }
type Options = { role: string; canManage: boolean; today: string; classes: ClassOption[]; teachers: { id: string; name: string; isActive: boolean }[] }
type SheetStudent = {
  id: string; name: string; rollNumber: string | null; batch: string | null; hasPhoto: boolean; photoVersion: number | null
  parentName: string | null; parentPhone: string | null; status: Status | null; note: string | null
}
type SessionSummary = {
  id: string; standard: string; batch: string; subject: string; date: string; lectureNo: number; takenByName: string; taughtByName: string | null; durationMinutes: number | null
  presentCount: number; absentCount: number; lateCount: number; leaveCount: number; totalCount: number; canEdit?: boolean
  toNotify?: number
}
type Sheet = { session: SessionSummary | null; taughtByProfileId?: string | null; durationMinutes: number; durationSaved: boolean; locked: boolean; canEdit: boolean; students: SheetStudent[] }
type NotifyEntry = {
  studentId: string; name: string; rollNumber: string | null; status: Exclude<Status, "PRESENT">
  parentName: string | null; parentPhone: string | null; message: string; notifiedAt: string | null
}
type SaveResult = { session: SessionSummary; notify: NotifyEntry[]; pushed?: number }
type Register = {
  month: string; standard: string; batch: string; subject: string
  sessions: { id: string; date: string; subject: string; lectureNo: number; batch: string; takenByName: string }[]
  students: { id: string; name: string; rollNumber: string | null; marks: Record<string, Status>; present: number; absent: number; late: number; leave: number; percent: number | null }[]
}

const STATUS_INFO: Record<Status, { label: string; short: string; chip: string; row: string }> = {
  PRESENT: { label: "Present", short: "P", chip: "bg-hlgreen/70 text-ink", row: "" },
  ABSENT: { label: "Absent", short: "A", chip: "bg-redmargin text-white", row: "bg-redmargin/[0.06]" },
  LATE: { label: "Late", short: "L", chip: "bg-hlyellow text-ink", row: "bg-hlyellow/[0.15]" },
  LEAVE: { label: "Leave", short: "Lv", chip: "bg-hlblue/80 text-ink", row: "bg-hlblue/[0.12]" },
}
const CYCLE: Status[] = ["PRESENT", "ABSENT", "LATE", "LEAVE"]

const view = ref<"take" | "history" | "register">("take")
const options = ref<Options | null>(null)
const optionsError = ref("")
const toast = ref("")
let toastTimer: ReturnType<typeof setTimeout> | undefined

function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3500)
}

function batchLabel(batch: string): string {
  return batch ? batch : "Whole class"
}

function prettyDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

async function loadOptions() {
  optionsError.value = ""
  try {
    options.value = await instituteApi<Options>(props.instituteId, "/attendance/options")
    pick.value.date = options.value.today
    registerPick.value.month = options.value.today.slice(0, 7)
    historyMonth.value = options.value.today.slice(0, 7)
    const first = options.value.classes[0]
    if (first && !pick.value.standard) choosePickClass(first.standard)
    if (props.startWith) await startFromTimetable(props.startWith)
  } catch (reason) {
    optionsError.value = errorText(reason)
  }
}

// ── Take attendance ─────────────────────────────────────────────────────────
const pick = ref({ standard: "", batch: "", subject: "", date: "", lectureNo: 1 })
const pickClass = computed(() => options.value?.classes.find((item) => item.standard === pick.value.standard) || null)
const sheet = ref<Sheet | null>(null)
const marks = ref<Record<string, Status>>({})
const savedMarks = ref("")
// Who gets the hours of this lecture. Only the owner/admin sees and chooses it.
const taughtBy = ref("")
const teacherChoices = computed(() => options.value?.teachers.filter((teacher) => teacher.isActive || teacher.id === sheet.value?.taughtByProfileId) ?? [])
const LENGTHS = [45, 60, 90, 120]
const minutes = ref<number | "">(60)
function lengthText(value: number): string {
  const hours = Math.floor(value / 60)
  return [hours ? `${hours} h` : "", value % 60 ? `${value % 60} min` : ""].filter(Boolean).join(" ")
}
const snapshot = () => JSON.stringify([marks.value, taughtBy.value, minutes.value])
const sheetLoading = ref(false)
const sheetError = ref("")
const saving = ref(false)
const saveError = ref("")
const search = ref("")
const result = ref<SaveResult | null>(null)
// Students in the WhatsApp queue the user chose to skip this time.
const skipped = ref<Set<string>>(new Set())
const reachable = computed(() => result.value?.notify.filter((entry) => entry.parentPhone) ?? [])
const unreachable = computed(() => result.value?.notify.filter((entry) => !entry.parentPhone) ?? [])
const sentCount = computed(() => reachable.value.filter((entry) => entry.notifiedAt).length)
const nextParent = computed(() => reachable.value.find((entry) => !entry.notifiedAt && !skipped.value.has(entry.studentId)) ?? null)

const dirty = computed(() => Boolean(sheet.value) && snapshot() !== savedMarks.value)
const counts = computed(() => {
  const values = Object.values(marks.value)
  return {
    present: values.filter((value) => value === "PRESENT").length,
    absent: values.filter((value) => value === "ABSENT").length,
    late: values.filter((value) => value === "LATE").length,
    leave: values.filter((value) => value === "LEAVE").length,
    total: values.length,
  }
})
const visibleStudents = computed(() => {
  const query = search.value.trim().toLowerCase()
  const list = sheet.value?.students || []
  return query ? list.filter((student) => student.name.toLowerCase().includes(query) || (student.rollNumber || "").includes(query)) : list
})

function choosePickClass(standard: string) {
  pick.value.standard = standard
  const option = options.value?.classes.find((item) => item.standard === standard)
  pick.value.batch = option?.batches[0] ?? ""
  pick.value.subject = option?.subjects.length === 1 ? option.subjects[0] : option?.subjects.includes(pick.value.subject) ? pick.value.subject : ""
}

// Came from a timetable lecture: open its sheet. A lecture for the whole class with separate batches
// has one sheet per batch, so there the batch is still to be chosen.
async function startFromTimetable(lecture: StartWith) {
  const known = options.value?.classes.find((item) => item.standard.toLowerCase() === lecture.standard.toLowerCase())
  emit("started")
  if (!known) return
  choosePickClass(known.standard)
  pick.value.date = lecture.date
  pick.value.subject = known.subjects.find((subject) => subject.toLowerCase() === lecture.subject.toLowerCase()) || lecture.subject
  const batch = known.batches.find((item) => item.toLowerCase() === lecture.batch.toLowerCase())
  if (batch === undefined) return
  pick.value.batch = batch
  await openSheet()
}

async function openSheet(target?: { standard: string; batch: string; subject: string; date: string; lectureNo: number }) {
  if (target) pick.value = { ...target }
  if (!pick.value.standard || !pick.value.subject) {
    sheetError.value = "Choose a class and a subject first."
    return
  }
  sheetLoading.value = true
  sheetError.value = ""
  saveError.value = ""
  result.value = null
  search.value = ""
  try {
    const params = new URLSearchParams({
      standard: pick.value.standard, batch: pick.value.batch, subject: pick.value.subject,
      date: pick.value.date, lectureNo: String(pick.value.lectureNo),
    })
    const loaded = await instituteApi<Sheet>(props.instituteId, `/attendance/sheet?${params}`)
    // Everyone starts Present; a saved sheet re-opens exactly as it was saved.
    marks.value = Object.fromEntries(loaded.students.map((student) => [student.id, student.status || "PRESENT"]))
    taughtBy.value = loaded.taughtByProfileId || ""
    minutes.value = loaded.durationMinutes
    savedMarks.value = loaded.session ? snapshot() : ""
    sheet.value = loaded
    view.value = "take"
  } catch (reason) {
    sheetError.value = errorText(reason)
  } finally {
    sheetLoading.value = false
  }
}

function closeSheet(force = false) {
  if (!force && dirty.value && !window.confirm("You have unsaved attendance. Leave without saving?")) return false
  sheet.value = null
  result.value = null
  return true
}

function cycle(student: SheetStudent) {
  if (!sheet.value?.canEdit) return
  const current = marks.value[student.id] || "PRESENT"
  marks.value[student.id] = CYCLE[(CYCLE.indexOf(current) + 1) % CYCLE.length]
}

function setStatus(student: SheetStudent, status: Status) {
  if (!sheet.value?.canEdit) return
  marks.value[student.id] = status
}

function markAll(status: Status) {
  if (!sheet.value?.canEdit) return
  for (const student of sheet.value.students) marks.value[student.id] = status
}

async function saveSheet() {
  if (!sheet.value) return
  if (options.value?.canManage && (!Number.isInteger(minutes.value) || Number(minutes.value) < 5 || Number(minutes.value) > 600)) {
    saveError.value = "Lecture length must be from 5 to 600 minutes."
    return
  }
  saving.value = true
  saveError.value = ""
  try {
    const saved = await instituteApi<SaveResult>(props.instituteId, "/attendance/sheet", {
      method: "PUT",
      body: {
        ...pick.value,
        ...(options.value?.canManage ? { durationMinutes: minutes.value } : {}),
        ...(taughtBy.value ? { taughtByProfileId: taughtBy.value } : {}),
        records: sheet.value.students.map((student) => ({ studentId: student.id, status: marks.value[student.id] || "PRESENT" })),
      },
    })
    savedMarks.value = snapshot()
    skipped.value = new Set()
    result.value = saved
    sheet.value = null
    if (historyLoaded.value) void loadHistory()
  } catch (reason) {
    // Keep everything that was marked so nothing has to be redone.
    saveError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

const STATUS_WORD: Record<NotifyEntry["status"], string> = { ABSENT: "Absent", LATE: "Late", LEAVE: "Leave" }

// Opens WhatsApp with the message typed (the user presses Send there), then records it as sent.
function sendToParent(entry: NotifyEntry) {
  if (!result.value || !entry.parentPhone) return
  window.open(whatsappLink(entry.parentPhone, entry.message), "_blank", "noopener")
  const firstTime = !entry.notifiedAt
  entry.notifiedAt = new Date().toISOString()
  skipped.value.delete(entry.studentId)
  if (firstTime) void markNotified(result.value.session.id, [entry.studentId])
}

async function markNotified(sessionId: string, studentIds: string[]) {
  try {
    await instituteApi(props.instituteId, `/attendance/sessions/${sessionId}/notified`, { method: "POST", body: { studentIds } })
    const row = history.value.find((session) => session.id === sessionId)
    if (row?.toNotify) row.toNotify = Math.max(0, row.toNotify - studentIds.length)
  } catch {
    // The message itself went through WhatsApp; only the "sent" tick failed to save.
    showToast("Sent, but couldn't save the ✓ — it may show as pending later.")
  }
}

function skipParent(entry: NotifyEntry) {
  skipped.value = new Set([...skipped.value, entry.studentId])
}

async function openNotifyQueue(session: SessionSummary) {
  try {
    const loaded = await instituteApi<SaveResult>(props.instituteId, `/attendance/sessions/${session.id}/notify`)
    sheet.value = null
    skipped.value = new Set()
    result.value = loaded
    view.value = "take"
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function copyAllAbsent() {
  if (!result.value) return
  const session = result.value.session
  const lines = result.value.notify.map((entry) => `${entry.name} — ${STATUS_WORD[entry.status]}${entry.parentPhone ? ` (${entry.parentPhone})` : ""}`)
  const textBlock = `${session.standard}${session.batch ? ` ${session.batch}` : ""} · ${session.subject} · ${prettyDate(session.date)}\n${lines.join("\n")}`
  try {
    await navigator.clipboard.writeText(textBlock)
    showToast("List copied")
  } catch {
    showToast("Could not copy. Please copy it manually.")
  }
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) event.preventDefault()
}

// ── History ─────────────────────────────────────────────────────────────────
const historyMonth = ref("")
const historyClass = ref("all")
const history = ref<SessionSummary[]>([])
const historyLoading = ref(false)
const historyLoaded = ref(false)
const historyError = ref("")

async function loadHistory() {
  if (!historyMonth.value) return
  historyLoading.value = true
  historyError.value = ""
  try {
    const [year, month] = historyMonth.value.split("-").map(Number)
    const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    const to = options.value && last > options.value.today ? options.value.today : last
    const params = new URLSearchParams({ from: `${historyMonth.value}-01`, to })
    if (historyClass.value !== "all") params.set("standard", historyClass.value)
    history.value = (await instituteApi<{ sessions: SessionSummary[] }>(props.instituteId, `/attendance/sessions?${params}`)).sessions
    historyLoaded.value = true
  } catch (reason) {
    historyError.value = errorText(reason)
  } finally {
    historyLoading.value = false
  }
}

async function deleteSession(session: SessionSummary) {
  if (!window.confirm(`Delete the ${session.subject} attendance of ${prettyDate(session.date)} for class ${session.standard}? This can't be undone.`)) return
  try {
    await instituteApi(props.instituteId, `/attendance/sessions/${session.id}`, { method: "DELETE", body: {} })
    history.value = history.value.filter((item) => item.id !== session.id)
    showToast("Attendance sheet deleted.")
  } catch (reason) {
    showToast(errorText(reason))
  }
}

// ── Monthly register ────────────────────────────────────────────────────────
const registerPick = ref({ standard: "", batch: "", subject: "", month: "" })
const registerClass = computed(() => options.value?.classes.find((item) => item.standard === registerPick.value.standard) || null)
const registerData = ref<Register | null>(null)
const registerLoading = ref(false)
const registerError = ref("")

async function loadRegister() {
  if (!registerPick.value.standard) {
    registerError.value = "Choose a class."
    return
  }
  registerLoading.value = true
  registerError.value = ""
  try {
    const params = new URLSearchParams({ standard: registerPick.value.standard, batch: registerPick.value.batch, month: registerPick.value.month })
    if (registerPick.value.subject) params.set("subject", registerPick.value.subject)
    registerData.value = await instituteApi<Register>(props.instituteId, `/attendance/register?${params}`)
  } catch (reason) {
    registerError.value = errorText(reason)
  } finally {
    registerLoading.value = false
  }
}

async function downloadRegister() {
  const data = registerData.value
  if (!data) return
  const workbook = new ExcelJS.Workbook()
  const sheetName = `Class ${data.standard}${data.batch ? ` ${data.batch}` : ""}`.slice(0, 31)
  const worksheet = workbook.addWorksheet(sheetName)
  worksheet.addRow([`${props.instituteName} · Attendance register`])
  worksheet.addRow([`Class ${data.standard} · ${batchLabel(data.batch)} · ${data.subject || "All subjects"} · ${data.month}`])
  worksheet.addRow([])
  const header = ["Roll no.", "Name", ...data.sessions.map((session) => `${session.date.slice(8)} ${session.subject.slice(0, 4)}${session.lectureNo > 1 ? ` #${session.lectureNo}` : ""}`), "Present", "Late", "Absent", "Leave", "%"]
  worksheet.addRow(header).font = { bold: true }
  for (const student of data.students) {
    worksheet.addRow([
      student.rollNumber || "", student.name,
      ...data.sessions.map((session) => student.marks[session.id] ? STATUS_INFO[student.marks[session.id]].short : "–"),
      student.present, student.late, student.absent, student.leave, student.percent ?? "",
    ])
  }
  worksheet.getRow(1).font = { bold: true, size: 13 }
  worksheet.getColumn(2).width = 26
  const buffer = await workbook.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const link = document.createElement("a")
  link.href = url
  link.download = `attendance-${data.standard}${data.batch ? `-${data.batch}` : ""}-${data.month}.xlsx`.replace(/\s+/g, "-")
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function switchView(next: typeof view.value) {
  if (view.value === "take" && sheet.value && !closeSheet()) return
  view.value = next
  if (next === "history" && !historyLoaded.value) void loadHistory()
  if (next === "register" && !registerPick.value.standard && options.value?.classes[0]) {
    registerPick.value.standard = options.value.classes[0].standard
    registerPick.value.batch = options.value.classes[0].batches[0] ?? ""
  }
}

watch(() => props.instituteId, () => {
  sheet.value = null
  result.value = null
  history.value = []
  historyLoaded.value = false
  registerData.value = null
  pick.value = { standard: "", batch: "", subject: "", date: "", lectureNo: 1 }
  void loadOptions()
}, { immediate: true })
watch(historyMonth, () => { if (historyLoaded.value) void loadHistory() })
watch(historyClass, () => { if (historyLoaded.value) void loadHistory() })

onMounted(() => window.addEventListener("beforeunload", beforeUnload))
onBeforeUnmount(() => window.removeEventListener("beforeunload", beforeUnload))
defineExpose({ hasUnsavedChanges: () => dirty.value })
</script>

<template>
  <section class="mt-6" aria-labelledby="attendance-heading">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="attendance-heading" class="font-display text-2xl font-bold">Attendance</h2>
      </div>
      <div class="inline-flex rounded-xl bg-white p-1 shadow-sm ring-1 ring-ink/[0.07]" role="tablist" aria-label="Attendance views">
        <button v-for="item in ([['take', 'Take', CalendarCheck], ['history', 'History', History], ['register', 'Register', Sheet]] as const)" :key="item[0]" role="tab" :aria-selected="view === item[0]" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-bold" :class="view === item[0] ? 'bg-pen text-white' : 'text-ink/60 hover:bg-paper'" @click="switchView(item[0])">
          <component :is="item[2]" class="h-4 w-4" aria-hidden="true" />{{ item[1] }}
        </button>
      </div>
    </div>

    <p v-if="optionsError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ optionsError }}</p>
    <div v-else-if="!options" class="mt-4 h-40 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
    <div v-else-if="!options.classes.length" class="mt-4 rounded-2xl border-2 border-dashed border-ink/15 bg-white/70 p-8 text-center">
      <p class="font-display text-xl font-bold">No classes to mark yet</p>
      <p class="mx-auto mt-1 max-w-md text-sm text-ink/55">{{ options.canManage ? "Add students (with their class) first — then you can take attendance here." : "Ask your institute owner or admin to assign your classes and subjects." }}</p>
    </div>

    <!-- TAKE -->
    <template v-else-if="view === 'take'">
      <!-- Saved: summary + parent WhatsApp queue -->
      <div v-if="result" class="mt-4 space-y-3">
        <div class="rounded-2xl bg-hlgreen/40 p-5">
          <p class="flex items-center gap-2 font-display text-xl font-bold"><Check class="h-6 w-6 text-correct" aria-hidden="true" />Attendance saved</p>
          <p class="mt-1 text-sm text-ink/70">Class {{ result.session.standard }} · {{ batchLabel(result.session.batch) }} · {{ result.session.subject }} · {{ prettyDate(result.session.date) }}</p>
          <p v-if="result.session.taughtByName || result.session.durationMinutes" class="mt-1 text-sm text-ink/70"><template v-if="result.session.taughtByName">Taught by <b>{{ result.session.taughtByName }}</b></template><template v-if="result.session.taughtByName && result.session.durationMinutes"> · </template><b v-if="result.session.durationMinutes">{{ lengthText(result.session.durationMinutes) }}</b></p>
          <p class="mt-2 text-sm font-bold">{{ result.session.presentCount + result.session.lateCount }} present<template v-if="result.session.lateCount"> ({{ result.session.lateCount }} late)</template> · {{ result.session.absentCount }} absent<template v-if="result.session.leaveCount"> · {{ result.session.leaveCount }} on leave</template></p>
          <p v-if="result.pushed" class="mt-1 text-sm">{{ result.pushed }} parent{{ result.pushed === 1 ? "" : "s" }} got a phone notification.</p>
        </div>
        <!-- Parent WhatsApp queue: opens by itself after saving -->
        <div v-if="result.notify.length" class="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="font-display text-lg font-bold">Message parents ({{ reachable.length }})</h3>
              <p v-if="reachable.length" class="text-sm text-ink/60">{{ sentCount }} of {{ reachable.length }} sent</p>
            </div>
            <button class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border-2 border-ink/10 px-3 text-sm font-bold" @click="copyAllAbsent"><Copy class="h-4 w-4" aria-hidden="true" />Copy list</button>
          </div>
          <div v-if="reachable.length" class="mt-2 h-2 overflow-hidden rounded-full bg-ink/[0.07]" role="progressbar" :aria-valuenow="sentCount" :aria-valuemax="reachable.length" aria-label="Parents messaged">
            <div class="h-full rounded-full bg-[#1FA45C] transition-all" :style="{ width: `${(sentCount / reachable.length) * 100}%` }" />
          </div>

          <!-- Next parent: one big button -->
          <div v-if="nextParent" class="mt-4 rounded-2xl border-2 border-[#1FA45C]/30 bg-[#1FA45C]/[0.05] p-4">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate font-display text-xl font-bold">{{ nextParent.name }}</p>
                <p class="text-sm text-ink/60">Roll {{ nextParent.rollNumber || "—" }} · to {{ nextParent.parentName || "Parent" }} · {{ nextParent.parentPhone }}</p>
              </div>
              <span class="shrink-0 rounded-lg px-2 py-1 text-xs font-bold" :class="STATUS_INFO[nextParent.status].chip">{{ STATUS_WORD[nextParent.status] }}</span>
            </div>
            <p class="mt-3 rounded-xl bg-white p-3 text-sm text-ink/75 ring-1 ring-ink/[0.06]">{{ nextParent.message }}</p>
            <button class="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1FA45C] text-base font-bold text-white" @click="sendToParent(nextParent)">
              <MessageCircle class="h-5 w-5" aria-hidden="true" />Send on WhatsApp
            </button>
            <button class="mt-2 w-full py-1 text-center text-sm font-bold text-ink/45 underline-offset-2 hover:underline" @click="skipParent(nextParent)">Skip for now</button>
          </div>
          <p v-else-if="reachable.length && sentCount === reachable.length" class="mt-4 rounded-xl bg-hlgreen/40 p-4 text-center font-display text-lg font-bold">All parents messaged 🎉</p>
          <p v-else-if="reachable.length" class="mt-4 rounded-xl bg-hlyellow/50 p-3 text-center text-sm font-bold">{{ reachable.length - sentCount }} skipped — tap ↻ below to send them.</p>

          <ul v-if="reachable.length" class="mt-4 divide-y divide-ink/[0.06]">
            <li v-for="entry in reachable" :key="entry.studentId" class="flex items-center gap-3 py-2">
              <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold" :class="entry.notifiedAt ? 'bg-[#1FA45C] text-white' : 'bg-ink/[0.07] text-ink/40'" :aria-label="entry.notifiedAt ? 'Sent' : 'Not sent yet'">
                <Check v-if="entry.notifiedAt" class="h-4 w-4" aria-hidden="true" /><template v-else>•</template>
              </span>
              <span class="min-w-0 flex-1"><b class="block truncate text-sm">{{ entry.name }}</b><small class="text-ink/50">{{ STATUS_WORD[entry.status] }} · {{ entry.parentName || "Parent" }}</small></span>
              <button class="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#1FA45C] hover:bg-[#1FA45C]/10" :aria-label="`${entry.notifiedAt ? 'Send again to' : 'Send to'} parent of ${entry.name}`" @click="sendToParent(entry)">
                <RotateCcw v-if="entry.notifiedAt" class="h-4 w-4" aria-hidden="true" /><MessageCircle v-else class="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          </ul>

          <div v-if="unreachable.length" class="mt-4 rounded-xl bg-redmargin/[0.05] p-3">
            <p class="text-sm font-bold">Can't message — no parent phone saved</p>
            <ul class="mt-1 text-sm text-ink/70">
              <li v-for="entry in unreachable" :key="entry.studentId">{{ entry.name }} <small class="text-ink/45">({{ STATUS_WORD[entry.status] }})</small></li>
            </ul>
            <p class="mt-1 text-xs text-ink/50">{{ options?.canManage ? "Add a parent phone in the Students tab (Edit → More details) to message them next time." : "Ask the institute office to add a parent phone for them." }}</p>
          </div>
        </div>
        <p v-else class="rounded-2xl bg-white p-4 text-center text-sm font-bold ring-1 ring-ink/[0.07]">Full house — everyone was present. 🎉</p>
        <button class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white" @click="result = null">Take another attendance</button>
      </div>

      <!-- Marking sheet -->
      <div v-else-if="sheet" class="mt-4 pb-28">
        <div class="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
          <div class="flex min-w-0 items-start gap-3">
            <button class="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-paper" aria-label="Back" @click="closeSheet()"><ArrowLeft class="h-5 w-5" /></button>
            <div class="min-w-0">
              <p class="font-display text-lg font-bold">Class {{ pick.standard }} · {{ batchLabel(pick.batch) }}</p>
              <p class="text-sm text-ink/60">{{ pick.subject }} · {{ prettyDate(pick.date) }}<template v-if="pick.lectureNo > 1"> · lecture {{ pick.lectureNo }}</template></p>
              <p v-if="sheet.session" class="mt-1 text-xs font-semibold text-pen">Already saved by {{ sheet.session.takenByName }} — you're editing it.</p>
            </div>
          </div>
          <div v-if="sheet.canEdit" class="flex gap-2">
            <button class="min-h-[40px] rounded-lg border-2 border-ink/10 px-3 text-xs font-bold" @click="markAll('PRESENT')">All present</button>
            <button class="min-h-[40px] rounded-lg border-2 border-ink/10 px-3 text-xs font-bold" @click="markAll('ABSENT')">All absent</button>
          </div>
        </div>
        <div v-if="options.canManage && sheet.students.length" class="mt-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
          <template v-if="teacherChoices.length">
            <label class="block"><span class="field-label">Who taught this?</span>
              <select v-model="taughtBy" class="field" aria-describedby="taught-by-hint">
                <option value="" :disabled="Boolean(sheet.taughtByProfileId)">Choose teacher…</option>
                <option v-for="teacher in teacherChoices" :key="teacher.id" :value="teacher.id">{{ teacher.name }}{{ teacher.isActive ? "" : " (inactive)" }}</option>
              </select>
            </label>
            <p id="taught-by-hint" class="mt-1.5 text-xs text-ink/65">{{ taughtBy ? "This lecture counts in this teacher's hours and pay." : "Choose a teacher, or this lecture won't count in anyone's hours." }}</p>
          </template>
          <p v-else class="text-sm text-ink/65">Add teachers in the Teachers tab to count lectures in their hours.</p>
          <div class="mt-4" role="group" aria-labelledby="length-label">
            <p id="length-label" class="field-label">Lecture length</p>
            <div class="flex flex-wrap items-center gap-2">
              <button v-for="value in LENGTHS" :key="value" type="button" class="min-h-[44px] rounded-xl border-2 px-3 text-sm font-bold" :class="minutes === value ? 'border-pen bg-pen text-white' : 'border-ink/10 hover:border-ink/25'" :aria-pressed="minutes === value" @click="minutes = value">{{ lengthText(value) }}</button>
              <label class="flex items-center gap-2 text-sm font-semibold"><input v-model.number="minutes" type="number" min="5" max="600" step="5" inputmode="numeric" class="field !w-24" aria-label="Lecture length in minutes" />minutes</label>
            </div>
            <p v-if="!sheet.durationSaved" class="mt-1.5 text-xs text-ink/65">This older sheet counts as 1 hour until you save it.</p>
          </div>
        </div>
        <p v-else-if="sheet.students.length" class="mt-3 rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-ink/[0.07]">Lecture length: <b>{{ lengthText(sheet.durationMinutes) }}</b> <span class="text-ink/65">· set by your institute</span></p>
        <p v-if="sheet.locked" class="mt-3 rounded-xl bg-hlyellow/40 p-3 text-sm">This day is locked for teachers (more than 48 hours ago). Ask the owner or an admin to change it.</p>
        <p v-if="!sheet.students.length" class="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No active students in this class{{ pick.batch ? " and batch" : "" }} take {{ pick.subject }}.</p>
        <template v-else>
          <label v-if="sheet.students.length > 20" class="relative mt-3 block">
            <span class="sr-only">Find a student</span>
            <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
            <input v-model="search" type="search" placeholder="Find by name or roll no." class="min-h-[44px] w-full rounded-xl border border-ink/10 bg-white pl-9 pr-3 text-sm" />
          </label>
          <p class="mt-3 text-xs text-ink/50">Tap a student to switch Present → Absent → Late → Leave.</p>
          <ul class="mt-2 divide-y divide-ink/[0.06] overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-ink/[0.07]">
            <li v-for="student in visibleStudents" :key="student.id" :class="STATUS_INFO[marks[student.id] || 'PRESENT'].row">
              <div class="flex items-center gap-3 px-3 py-2">
                <button class="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default" :disabled="!sheet.canEdit" :aria-label="`${student.name}: ${STATUS_INFO[marks[student.id] || 'PRESENT'].label}. Tap to change.`" @click="cycle(student)">
                  <span class="w-8 shrink-0 text-right font-mono text-xs text-ink/45">{{ student.rollNumber || "—" }}</span>
                  <img v-if="student.hasPhoto" :src="photoUrl(instituteId, student.id, student.photoVersion)" alt="" loading="lazy" class="h-10 w-10 shrink-0 rounded-full object-cover" />
                  <span v-else class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-paper font-display text-xs font-bold" aria-hidden="true">{{ initials(student.name) }}</span>
                  <span class="min-w-0 flex-1 truncate font-semibold">{{ student.name }}</span>
                </button>
                <div class="hidden gap-1 sm:flex" role="radiogroup" :aria-label="`Attendance for ${student.name}`">
                  <button v-for="status in CYCLE" :key="status" role="radio" :aria-checked="(marks[student.id] || 'PRESENT') === status" :disabled="!sheet.canEdit" class="h-9 min-w-[2.4rem] rounded-lg px-2 text-xs font-bold transition-colors" :class="(marks[student.id] || 'PRESENT') === status ? STATUS_INFO[status].chip : 'bg-paper text-ink/40 hover:text-ink'" @click="setStatus(student, status)">{{ STATUS_INFO[status].short }}</button>
                </div>
                <span class="grid h-9 min-w-[4.5rem] shrink-0 place-items-center rounded-lg px-2 text-xs font-bold sm:hidden" :class="STATUS_INFO[marks[student.id] || 'PRESENT'].chip">{{ STATUS_INFO[marks[student.id] || "PRESENT"].label }}</span>
              </div>
            </li>
          </ul>
        </template>

        <div v-if="sheet.students.length" class="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-[85] px-3 sm:bottom-4">
          <div class="mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-2xl bg-ink p-3 text-white shadow-2xl">
            <p class="min-w-0 flex-1 text-sm"><b>{{ counts.present + counts.late }}</b> present · <b :class="counts.absent ? 'text-redmargin' : ''">{{ counts.absent }}</b> absent<template v-if="counts.leave"> · {{ counts.leave }} leave</template> <span class="text-white/50">/ {{ counts.total }}</span></p>
            <p v-if="saveError" class="w-full text-sm font-semibold text-hlpink" role="alert">{{ saveError }}</p>
            <button v-if="sheet.canEdit" :disabled="saving" class="min-h-[48px] rounded-xl bg-pen px-5 text-sm font-bold text-white disabled:opacity-60" @click="saveSheet">{{ saving ? "Saving…" : saveError ? "Try again" : sheet.session ? "Save changes" : "Save attendance" }}</button>
          </div>
        </div>
      </div>

      <!-- Picker -->
      <form v-else class="mt-4 space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-ink/[0.07]" @submit.prevent="openSheet()">
        <div>
          <p class="field-label">Class</p>
          <div class="flex flex-wrap gap-2">
            <button v-for="item in options.classes" :key="item.standard" type="button" class="min-h-[44px] rounded-xl border-2 px-4 text-sm font-bold" :class="pick.standard === item.standard ? 'border-pen bg-pen text-white' : 'border-ink/10 hover:border-ink/25'" @click="choosePickClass(item.standard)">{{ item.standard }}</button>
          </div>
        </div>
        <div v-if="pickClass && pickClass.batches.length > 1">
          <p class="field-label">Batch</p>
          <div class="flex flex-wrap gap-2">
            <button v-for="batch in pickClass.batches" :key="batch || '_all'" type="button" class="min-h-[44px] rounded-xl border-2 px-4 text-sm font-bold" :class="pick.batch === batch ? 'border-pen bg-pen text-white' : 'border-ink/10 hover:border-ink/25'" @click="pick.batch = batch">{{ batchLabel(batch) }}</button>
          </div>
        </div>
        <div v-if="pickClass">
          <p class="field-label">Subject</p>
          <div v-if="pickClass.subjects.length" class="flex flex-wrap gap-2">
            <button v-for="subject in pickClass.subjects" :key="subject" type="button" class="min-h-[44px] rounded-xl border-2 px-4 text-sm font-bold" :class="pick.subject === subject ? 'border-pen bg-pen text-white' : 'border-ink/10 hover:border-ink/25'" @click="pick.subject = subject">{{ subject }}</button>
          </div>
          <input v-if="options.canManage" v-model.trim="pick.subject" maxlength="100" class="field mt-2" :placeholder="pickClass.subjects.length ? 'Or type another subject' : 'Type the subject, e.g. Physics'" />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block"><span class="field-label">Date</span><input v-model="pick.date" type="date" :max="options.today" required class="field" /></label>
          <label class="block"><span class="field-label">Lecture</span>
            <select v-model.number="pick.lectureNo" class="field">
              <option :value="1">1st lecture of the day</option><option :value="2">2nd lecture</option><option :value="3">3rd lecture</option><option :value="4">4th lecture</option>
            </select>
          </label>
        </div>
        <p v-if="sheetError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ sheetError }}</p>
        <button type="submit" :disabled="sheetLoading || !pick.standard || !pick.subject" class="min-h-[52px] w-full rounded-xl bg-pen text-base font-bold text-white disabled:opacity-40">{{ sheetLoading ? "Opening…" : "Start attendance" }}</button>
      </form>
    </template>

    <!-- HISTORY -->
    <template v-else-if="view === 'history'">
      <div class="mt-4 grid gap-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-ink/[0.07] sm:grid-cols-2">
        <label class="block"><span class="sr-only">Month</span><input v-model="historyMonth" type="month" :max="options.today.slice(0, 7)" class="field" /></label>
        <select v-model="historyClass" aria-label="Class" class="field"><option value="all">All classes</option><option v-for="item in options.classes" :key="item.standard" :value="item.standard">Class {{ item.standard }}</option></select>
      </div>
      <p v-if="historyError" class="mt-3 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ historyError }}</p>
      <div v-if="historyLoading && !history.length" class="mt-4 h-32 animate-pulse rounded-2xl bg-white" aria-busy="true" />
      <p v-else-if="!history.length" class="mt-4 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No attendance taken in this month yet.</p>
      <ul v-else class="mt-4 divide-y divide-ink/[0.06] overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-ink/[0.07]">
        <li v-for="session in history" :key="session.id" class="flex items-center gap-3 px-4 py-3">
          <button class="min-w-0 flex-1 text-left" @click="openSheet({ standard: session.standard, batch: session.batch, subject: session.subject, date: session.date, lectureNo: session.lectureNo })">
            <b class="block truncate">{{ prettyDate(session.date) }} · Class {{ session.standard }} {{ session.batch }} · {{ session.subject }}<template v-if="session.lectureNo > 1"> #{{ session.lectureNo }}</template></b>
            <small class="text-ink/50">{{ session.taughtByName ? `taught by ${session.taughtByName} · taken` : "taken" }} by {{ session.takenByName }}<template v-if="session.durationMinutes"> · {{ lengthText(session.durationMinutes) }}</template> · {{ session.canEdit ? "tap to edit" : "tap to view" }}</small>
          </button>
          <button v-if="session.toNotify" class="shrink-0 rounded-lg bg-[#1FA45C]/10 px-2 py-1 text-xs font-bold text-[#1FA45C]" :aria-label="`Message ${session.toNotify} parents`" @click="openNotifyQueue(session)">📩 {{ session.toNotify }} to message</button>
          <span class="shrink-0 rounded-lg px-2 py-1 text-xs font-bold" :class="session.absentCount ? 'bg-redmargin/10 text-redmargin' : 'bg-hlgreen/50'">{{ session.presentCount + session.lateCount }}/{{ session.totalCount - session.leaveCount }}</span>
          <button v-if="options.canManage" class="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink/40 hover:bg-redmargin/10 hover:text-redmargin" :aria-label="`Delete ${session.subject} attendance of ${session.date}`" @click="deleteSession(session)"><Trash2 class="h-4 w-4" /></button>
        </li>
      </ul>
    </template>

    <!-- REGISTER -->
    <template v-else>
      <form class="mt-4 grid gap-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-ink/[0.07] sm:grid-cols-5" @submit.prevent="loadRegister">
        <select v-model="registerPick.standard" aria-label="Class" class="field" @change="registerPick.batch = registerClass?.batches[0] ?? ''"><option v-for="item in options.classes" :key="item.standard" :value="item.standard">Class {{ item.standard }}</option></select>
        <select v-model="registerPick.batch" aria-label="Batch" class="field"><option v-for="batch in registerClass?.batches || ['']" :key="batch || '_all'" :value="batch">{{ batchLabel(batch) }}</option></select>
        <select v-model="registerPick.subject" aria-label="Subject" class="field"><option value="">All subjects</option><option v-for="subject in registerClass?.subjects || []" :key="subject" :value="subject">{{ subject }}</option></select>
        <input v-model="registerPick.month" type="month" aria-label="Month" :max="options.today.slice(0, 7)" class="field" />
        <button :disabled="registerLoading" class="min-h-[46px] rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">{{ registerLoading ? "Loading…" : "Show register" }}</button>
      </form>
      <p v-if="registerError" class="mt-3 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ registerError }}</p>
      <div v-if="registerData" class="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-display text-lg font-bold">Class {{ registerData.standard }} · {{ batchLabel(registerData.batch) }} · {{ registerData.month }}</p>
          <button v-if="registerData.students.length" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border-2 border-ink/10 px-3 text-sm font-bold" @click="downloadRegister"><Download class="h-4 w-4" aria-hidden="true" />Excel</button>
        </div>
        <p v-if="!registerData.sessions.length" class="mt-3 text-sm text-ink/55">No lectures marked in this month.</p>
        <div v-else class="mt-3 max-h-[32rem] overflow-auto rounded-xl border border-ink/[0.07]">
          <table class="min-w-full border-collapse text-xs">
            <thead class="sticky top-0 z-10 bg-paper">
              <tr>
                <th class="sticky left-0 z-20 bg-paper px-2 py-2 text-left font-mono text-[10px] uppercase text-ink/50">Student</th>
                <th v-for="session in registerData.sessions" :key="session.id" class="px-1 py-2 text-center font-mono text-[10px] font-semibold text-ink/50" :title="`${session.date} · ${session.subject} · ${session.takenByName}`">{{ session.date.slice(8) }}<br />{{ session.subject.slice(0, 3) }}</th>
                <th class="px-2 py-2 text-right font-mono text-[10px] uppercase text-ink/50">%</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="student in registerData.students" :key="student.id" class="border-t border-ink/[0.05]">
                <td class="sticky left-0 z-10 max-w-[10rem] truncate bg-white px-2 py-1.5 font-semibold">{{ student.rollNumber ? `${student.rollNumber}. ` : "" }}{{ student.name }}</td>
                <td v-for="session in registerData.sessions" :key="session.id" class="px-1 py-1.5 text-center">
                  <span v-if="student.marks[session.id]" class="inline-grid h-6 min-w-6 place-items-center rounded px-1 text-[10px] font-bold" :class="STATUS_INFO[student.marks[session.id]].chip">{{ STATUS_INFO[student.marks[session.id]].short }}</span>
                  <span v-else class="text-ink/25">–</span>
                </td>
                <td class="px-2 py-1.5 text-right font-bold tabular-nums" :class="student.percent !== null && student.percent < 75 ? 'text-redmargin' : ''">{{ student.percent ?? "–" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="registerData.sessions.length" class="mt-2 text-xs text-ink/45">P present · A absent · L late · Lv leave. Below 75% is shown in red.</p>
      </div>
    </template>

    <Transition name="toast">
      <p v-if="toast" class="fixed inset-x-4 bottom-24 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg sm:bottom-8" role="status">{{ toast }}</p>
    </Transition>
  </section>
</template>

<style scoped>
.field {
  display: block;
  width: 100%;
  min-height: 46px;
  border-radius: 0.75rem;
  border: 1px solid rgb(35 32 58 / 0.15);
  background: #fff;
  padding: 0 0.85rem;
  font-size: 0.95rem;
}
.field:focus {
  outline: 2px solid #2F5FE0;
  outline-offset: 1px;
}
.field-label {
  display: block;
  margin-bottom: 0.4rem;
  font-size: 0.8rem;
  font-weight: 700;
  color: rgb(35 32 58 / 0.7);
}
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
