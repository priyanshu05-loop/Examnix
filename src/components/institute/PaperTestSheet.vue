<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import AppSheet from "./AppSheet.vue"
import { errorText, instituteApi, shortDate } from "./api"

// Marks of a test written on paper: first the test, then one mark per student.
const props = defineProps<{ open: boolean; instituteId: string; /** The paper test to correct; empty adds a new one. */ examId?: string | null }>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()

type ClassOption = { standard: string; batches: string[]; subjects: string[] }
type Options = { canManage: boolean; today: string; classes: ClassOption[] }
type Student = { id: string; name: string; rollNumber: string | null; batch: string | null; marks: number | null; left?: boolean }
type SavedTest = { id: string; title: string; subject: string; standard: string; batch: string; date: string; maximumMarks: number }

const options = ref<Options | null>(null)
const form = ref({ standard: "", batch: "", subject: "", date: "", title: "", maximumMarks: "" as string | number })
const students = ref<Student[]>([])
const marks = ref<Record<string, string | number>>({})
const step = ref<"details" | "marks">("details")
const loading = ref(false)
const saving = ref(false)
const error = ref("")
const list = ref<HTMLElement | null>(null)
let savedState = ""

const chosenClass = computed(() => options.value?.classes.find((item) => item.standard === form.value.standard) || null)
const outOf = computed(() => Number(form.value.maximumMarks))
const outOfValid = computed(() => form.value.maximumMarks !== "" && outOf.value > 0 && outOf.value <= 10_000)
const typed = (id: string) => String(marks.value[id] ?? "").trim()
const wrong = (id: string) => typed(id) !== "" && !(Math.abs(Number(typed(id))) <= outOf.value)
const entered = computed(() => students.value.filter((student) => typed(student.id)).length)
const wrongCount = computed(() => students.value.filter((student) => wrong(student.id)).length)
const state = () => JSON.stringify([form.value.title, form.value.date, String(form.value.maximumMarks), students.value.map((student) => typed(student.id))])

let request = 0
watch(() => [props.open, props.examId, props.instituteId] as const, async ([open]) => {
  const current = ++request
  if (!open) return
  step.value = "details"
  error.value = ""
  students.value = []
  marks.value = {}
  options.value = null
  form.value = { standard: "", batch: "", subject: "", date: "", title: "", maximumMarks: "" }
  loading.value = true
  try {
    const [loaded, saved] = await Promise.all([
      instituteApi<Options>(props.instituteId, "/paper-tests/options"),
      props.examId ? instituteApi<{ test: SavedTest; students: Student[] }>(props.instituteId, `/paper-tests/${props.examId}`) : null,
    ])
    if (current !== request) return
    options.value = loaded
    if (saved) {
      const { title, subject, standard, batch, date, maximumMarks } = saved.test
      form.value = { title, subject, standard, batch, date, maximumMarks }
      showStudents(saved.students)
    } else {
      form.value.date = loaded.today
      if (loaded.classes[0]) chooseClass(loaded.classes[0].standard)
    }
  } catch (reason) {
    if (current === request) error.value = errorText(reason)
  } finally {
    if (current === request) loading.value = false
  }
}, { immediate: true })

function chooseClass(standard: string) {
  form.value.standard = standard
  form.value.batch = chosenClass.value?.batches[0] ?? ""
  form.value.subject = chosenClass.value?.subjects[0] ?? ""
}

function showStudents(rows: Student[]) {
  // Marks typed before going back to change the test stay with their student.
  marks.value = Object.fromEntries(rows.map((student) => [student.id, marks.value[student.id] ?? student.marks ?? ""]))
  students.value = rows
  if (!savedState || !props.examId) savedState = JSON.stringify([form.value.title, form.value.date, String(form.value.maximumMarks), rows.map((student) => student.marks ?? "").map(String)])
  step.value = "marks"
  void nextTick(() => list.value?.querySelector("input")?.focus())
}
watch(() => props.open, (open) => { if (!open) savedState = "" })

async function next() {
  if (props.examId) { step.value = "marks"; return }
  loading.value = true
  error.value = ""
  const current = request
  try {
    const { standard, batch, subject } = form.value
    const result = await instituteApi<{ students: Student[] }>(props.instituteId, `/paper-tests/students?${new URLSearchParams({ standard, batch, subject })}`)
    if (current !== request) return
    if (!result.students.length) error.value = "There are no active students in this class and batch."
    else showStudents(result.students)
  } catch (reason) {
    if (current === request) error.value = errorText(reason)
  } finally {
    if (current === request) loading.value = false
  }
}

watch(marks, () => { error.value = "" }, { deep: true })

function focusNext(event: KeyboardEvent) {
  const inputs = [...list.value?.querySelectorAll<HTMLInputElement>("input") ?? []]
  const following = inputs[inputs.indexOf(event.target as HTMLInputElement) + 1]
  if (following) { following.focus(); following.select() }
  else (event.target as HTMLInputElement).blur()
}

async function save() {
  error.value = ""
  if (wrongCount.value) { error.value = `Correct the marks shown in red. They must be between -${outOf.value} and ${outOf.value}.`; return }
  if (!entered.value) { error.value = "Enter marks for at least one student."; return }
  saving.value = true
  try {
    const { standard, batch, subject, date, title } = form.value
    const body = {
      date, title, maximumMarks: outOf.value,
      marks: students.value.filter((student) => typed(student.id)).map((student) => ({ studentId: student.id, marks: Number(typed(student.id)) })),
    }
    if (props.examId) await instituteApi(props.instituteId, `/paper-tests/${props.examId}`, { method: "PUT", body })
    else await instituteApi(props.instituteId, "/paper-tests", { method: "POST", body: { ...body, standard, batch, subject } })
    emit("saved", `Marks saved for ${entered.value} student${entered.value === 1 ? "" : "s"}.`)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

function close() {
  if (saving.value) return
  const unsaved = students.value.length > 0 && state() !== savedState
  if (!unsaved || window.confirm("These marks are not saved. Close without saving?")) emit("close")
}
</script>

<template>
  <AppSheet
    :open="open"
    :title="examId ? 'Edit paper test' : 'Add paper test marks'"
    :subtitle="step === 'marks' ? `${form.title} · Class ${form.standard}${form.batch ? ` ${form.batch}` : ''} · ${form.subject} · ${shortDate(form.date)}` : 'For a test written on paper. The marks count in results, rank and parent reports.'"
    @close="close"
  >
    <div v-if="loading && !options" class="space-y-3" aria-busy="true" aria-label="Loading"><div v-for="n in 4" :key="n" class="h-12 animate-pulse rounded-xl bg-white" /></div>
    <p v-else-if="options && !options.classes.length" class="rounded-xl bg-white p-5 text-sm text-ink/70">{{ options.canManage ? "Add students first. Their classes will show here." : "No classes are assigned to you yet. Ask your institute owner or admin." }}</p>
    <form v-else-if="options && step === 'details'" id="paper-test-details" class="grid gap-4 sm:grid-cols-2" @submit.prevent="next">
      <label class="block sm:col-span-2"><span class="field-label">Test name *</span><input v-model.trim="form.title" required maxlength="160" class="field" placeholder="Unit test 1" /></label>
      <template v-if="!examId">
        <label class="block"><span class="field-label">Class *</span><select :value="form.standard" required class="field" @change="chooseClass(($event.target as HTMLSelectElement).value)"><option v-for="item in options.classes" :key="item.standard" :value="item.standard">{{ item.standard }}</option></select></label>
        <label class="block"><span class="field-label">Batch</span><select v-model="form.batch" class="field"><option v-for="batch in chosenClass?.batches" :key="batch" :value="batch">{{ batch || "Whole class" }}</option></select></label>
        <label class="block"><span class="field-label">Subject *</span>
          <template v-if="options.canManage"><input v-model.trim="form.subject" required maxlength="100" list="paper-test-subjects" class="field" placeholder="Physics, Full mock…" /><datalist id="paper-test-subjects"><option v-for="subject in chosenClass?.subjects" :key="subject" :value="subject" /></datalist></template>
          <select v-else v-model="form.subject" required class="field"><option v-for="subject in chosenClass?.subjects" :key="subject" :value="subject">{{ subject }}</option></select>
        </label>
      </template>
      <label class="block"><span class="field-label">Test date *</span><input v-model="form.date" type="date" required :max="options.today" class="field" /></label>
      <label class="block"><span class="field-label">Out of (total marks) *</span><input v-model="form.maximumMarks" type="number" inputmode="decimal" required min="0.01" max="10000" step="0.01" class="field" placeholder="50" /></label>
    </form>
    <template v-else-if="options">
      <p class="text-sm text-ink/70">Leave the box empty if the student did not take the test.</p>
      <ul ref="list" class="mt-3 divide-y divide-ink/[0.07] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
        <li v-for="student in students" :key="student.id" class="flex items-center gap-3 px-3 py-2">
          <span class="w-9 shrink-0 text-center text-sm font-bold tabular-nums text-ink/60">{{ student.rollNumber || "—" }}</span>
          <label :for="`mark-${student.id}`" class="min-w-0 flex-1 break-words text-sm font-semibold">{{ student.name }}<small v-if="student.left" class="block font-normal text-ink/60">Not in this class now</small></label>
          <input
            :id="`mark-${student.id}`" v-model="marks[student.id]" type="number" inputmode="decimal" step="0.01" enterkeyhint="next" placeholder="—"
            class="min-h-[44px] w-20 rounded-xl border bg-white text-center font-bold tabular-nums focus:outline-2 focus:outline-pen"
            :class="wrong(student.id) ? 'border-redmargin text-redmargin' : 'border-ink/15'" :aria-invalid="wrong(student.id)"
            @keydown.enter.prevent="focusNext"
          />
          <span class="w-10 shrink-0 text-sm tabular-nums text-ink/60">/ {{ form.maximumMarks }}</span>
        </li>
      </ul>
    </template>
    <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>

    <template v-if="options?.classes.length" #footer>
      <button v-if="step === 'details'" type="submit" form="paper-test-details" :disabled="loading" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">{{ loading ? "Loading…" : "Next: enter marks" }}</button>
      <template v-else>
        <p class="mb-2 text-sm text-ink/70" role="status">{{ entered }} of {{ students.length }} entered<template v-if="entered < students.length">. {{ students.length - entered }} blank will count as not taken</template>.</p>
        <div class="flex gap-2">
          <button type="button" class="min-h-[48px] rounded-xl bg-white px-4 text-sm font-bold ring-1 ring-ink/15" @click="step = 'details'">{{ examId ? "Edit test" : "Back" }}</button>
          <button type="button" :disabled="saving || !outOfValid" class="min-h-[48px] flex-1 rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50" @click="save">{{ saving ? "Saving…" : "Save marks" }}</button>
        </div>
      </template>
    </template>
  </AppSheet>
</template>

<style scoped src="./form.css"></style>
