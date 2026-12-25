<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import { BookOpenCheck, ClipboardList, Pencil, Trash2 } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import { errorText, instituteApi } from "./api"

// Owner/admin types how many lectures/hours a teacher taught on a day.
// For that teacher + day it replaces the attendance count in teacher pay.
const props = defineProps<{ instituteId: string; month: string }>()
const emit = defineEmits<{ changed: [] }>()

type WorkDay = { date: string; source: "MANUAL" | "ATTENDANCE"; lectures: number; hours: number; logId?: string; note?: string | null; subject?: string | null; standard?: string | null }
type TeacherWork = { id: string; name: string; isActive: boolean; payType: string | null; payRate: number | null; lectures: number; hours: number; manualDays: number; days: WorkDay[] }
type Entry = { id: string; teacherProfileId: string; teacherName: string; date: string; lectures: number; hours: number; subject: string | null; standard: string | null; note: string | null; recordedByName: string }
type LogData = { month: string; today: string; teachers: TeacherWork[]; entries: Entry[] }

const data = ref<LogData | null>(null)
const error = ref("")
const formEl = ref<HTMLElement | null>(null)
const form = ref({ teacherProfileId: "", date: "", lectures: "", hours: "", subject: "", standard: "", note: "" })
const more = ref(false)
const saving = ref(false)
const formError = ref("")
const savedText = ref("")
const daysFor = ref<TeacherWork | null>(null)
const showAll = ref(false)

const activeTeachers = computed(() => data.value?.teachers.filter((teacher) => teacher.isActive) ?? [])
const editing = computed(() => data.value?.entries.find((entry) => entry.teacherProfileId === form.value.teacherProfileId && entry.date === form.value.date) ?? null)
const attendanceThatDay = computed(() => {
  const teacher = data.value?.teachers.find((item) => item.id === form.value.teacherProfileId)
  const day = teacher?.days.find((item) => item.date === form.value.date)
  return day && day.source === "ATTENDANCE" ? day : null
})
const shownEntries = computed(() => (showAll.value ? data.value?.entries : data.value?.entries.slice(0, 8)) ?? [])

function today(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
}
function prettyDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}
function workText(lectures: number, hours: number): string {
  return `${lectures} lecture${lectures === 1 ? "" : "s"} · ${hours} h`
}
function defaultDate(): string {
  // In the current month default to today, otherwise to the month's last day.
  const now = today()
  if (now.startsWith(props.month)) return now
  const [year, month] = props.month.split("-").map(Number)
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

async function load() {
  error.value = ""
  try {
    data.value = await instituteApi<LogData>(props.instituteId, `/fees/work-log?month=${props.month}`)
    if (!form.value.teacherProfileId && activeTeachers.value.length === 1) form.value.teacherProfileId = activeTeachers.value[0].id
    if (daysFor.value) daysFor.value = data.value.teachers.find((teacher) => teacher.id === daysFor.value?.id) ?? null
  } catch (reason) {
    error.value = errorText(reason)
  }
}

function resetForm(keepTeacher = true) {
  form.value = {
    teacherProfileId: keepTeacher ? form.value.teacherProfileId : "", date: defaultDate(),
    lectures: "", hours: "", subject: "", standard: "", note: "",
  }
  more.value = false
  formError.value = ""
}

async function fillForm(teacherId: string, day: WorkDay | Entry | null, date: string) {
  form.value = {
    teacherProfileId: teacherId, date,
    lectures: day ? String(day.lectures) : "", hours: day ? String(day.hours) : "",
    subject: day?.subject || "", standard: day?.standard || "", note: day?.note || "",
  }
  more.value = Boolean(day?.subject || day?.standard || day?.note)
  formError.value = ""
  savedText.value = ""
  daysFor.value = null
  await nextTick()
  formEl.value?.scrollIntoView({ behavior: "smooth", block: "center" })
  formEl.value?.querySelector<HTMLInputElement>("input[name=lectures]")?.focus()
}

async function save() {
  saving.value = true
  formError.value = ""
  savedText.value = ""
  try {
    await instituteApi(props.instituteId, "/fees/work-log", { method: "PUT", body: form.value })
    const name = data.value?.teachers.find((teacher) => teacher.id === form.value.teacherProfileId)?.name || "Teacher"
    savedText.value = `Saved: ${name}, ${prettyDate(form.value.date)}. Teacher pay is updated.`
    resetForm()
    await load()
    emit("changed")
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function remove(logId: string, label: string) {
  if (!window.confirm(`Delete the entry for ${label}? That day will use the attendance count again.`)) return
  try {
    await instituteApi(props.instituteId, `/fees/work-log/${logId}`, { method: "DELETE", body: {} })
    await load()
    emit("changed")
  } catch (reason) {
    error.value = errorText(reason)
  }
}

function openDays(teacherId: string) {
  daysFor.value = data.value?.teachers.find((teacher) => teacher.id === teacherId) ?? null
}

watch([() => props.instituteId, () => props.month], () => {
  resetForm(true)
  savedText.value = ""
  void load()
}, { immediate: true })

defineExpose({ openDays, reload: load })
</script>

<template>
  <section class="mt-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.07]" aria-labelledby="lecture-log-heading">
    <div class="flex items-center gap-3">
      <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-hlblue/50"><ClipboardList class="h-5 w-5" aria-hidden="true" /></span>
      <div>
        <h3 id="lecture-log-heading" class="font-display text-lg font-bold">Lecture log</h3>
        <p class="text-xs text-ink/55">Type a teacher's lectures and hours for a day. It replaces that day's attendance count in their pay.</p>
      </div>
    </div>

    <p v-if="error" class="mt-3 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>

    <form ref="formEl" class="mt-3 space-y-3" @submit.prevent="save">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block"><span class="field-label">Teacher</span>
          <select v-model="form.teacherProfileId" required class="field">
            <option value="" disabled>Choose teacher…</option>
            <option v-for="teacher in activeTeachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option>
          </select>
        </label>
        <label class="block"><span class="field-label">Date</span><input v-model="form.date" type="date" required :max="data?.today" class="field" /></label>
      </div>
      <p v-if="attendanceThatDay && !editing" class="rounded-lg bg-hlyellow/40 px-3 py-2 text-xs">Attendance already shows {{ workText(attendanceThatDay.lectures, attendanceThatDay.hours) }} for this day. Saving replaces it.</p>
      <p v-if="editing" class="rounded-lg bg-hlblue/40 px-3 py-2 text-xs">This teacher already has an entry for this day ({{ workText(editing.lectures, editing.hours) }}). Saving updates it.</p>
      <div class="grid grid-cols-2 gap-3">
        <label class="block"><span class="field-label">Lectures</span><input v-model="form.lectures" name="lectures" type="number" min="0" max="20" inputmode="numeric" required placeholder="0" class="field" /></label>
        <label class="block"><span class="field-label">Hours <small class="font-normal text-ink/45">(blank = 1 h each)</small></span><input v-model="form.hours" type="number" min="0" max="16" step="0.25" inputmode="decimal" :placeholder="form.lectures || '0'" class="field" /></label>
      </div>
      <button v-if="!more" type="button" class="text-sm font-bold text-pen" @click="more = true">+ Subject, class or note</button>
      <div v-else class="grid gap-3 sm:grid-cols-3">
        <label class="block"><span class="field-label">Subject</span><input v-model="form.subject" maxlength="60" class="field" /></label>
        <label class="block"><span class="field-label">Class</span><input v-model="form.standard" maxlength="20" class="field" /></label>
        <label class="block"><span class="field-label">Note</span><input v-model="form.note" maxlength="200" placeholder="e.g. extra doubt class" class="field" /></label>
      </div>
      <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>
      <p v-if="savedText" class="rounded-xl bg-hlgreen/40 p-3 text-sm font-bold" role="status">{{ savedText }}</p>
      <div class="flex gap-2">
        <button type="submit" class="min-h-[48px] flex-1 rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50" :disabled="saving || !form.teacherProfileId || form.lectures === ''">{{ saving ? "Saving…" : editing ? "Update entry" : "Save" }}</button>
        <button v-if="form.lectures || form.hours || form.note" type="button" class="min-h-[48px] rounded-xl border-2 border-ink/10 px-4 text-sm font-bold" @click="resetForm()">Clear</button>
      </div>
    </form>

    <div v-if="data?.entries.length" class="mt-4">
      <p class="text-xs font-bold uppercase tracking-wide text-ink/50">Entered this month ({{ data.entries.length }})</p>
      <ul class="mt-1 divide-y divide-ink/[0.06]">
        <li v-for="entry in shownEntries" :key="entry.id" class="flex items-center gap-2 py-2 text-sm">
          <span class="min-w-0 flex-1">
            <b class="block truncate">{{ entry.teacherName }} · {{ prettyDate(entry.date) }}</b>
            <small class="block truncate text-ink/55">{{ workText(entry.lectures, entry.hours) }}<template v-if="entry.subject"> · {{ entry.subject }}</template><template v-if="entry.standard"> · Class {{ entry.standard }}</template><template v-if="entry.note"> · {{ entry.note }}</template></small>
          </span>
          <button class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Edit entry of ${entry.teacherName} on ${prettyDate(entry.date)}`" @click="fillForm(entry.teacherProfileId, entry, entry.date)"><Pencil class="h-4 w-4" /></button>
          <button class="grid h-9 w-9 place-items-center rounded-full text-ink/40 hover:bg-redmargin/10 hover:text-redmargin" :aria-label="`Delete entry of ${entry.teacherName} on ${prettyDate(entry.date)}`" @click="remove(entry.id, `${entry.teacherName}, ${prettyDate(entry.date)}`)"><Trash2 class="h-4 w-4" /></button>
        </li>
      </ul>
      <button v-if="data.entries.length > 8" class="mt-1 text-sm font-bold text-pen" @click="showAll = !showAll">{{ showAll ? "Show fewer" : `Show all ${data.entries.length}` }}</button>
    </div>

    <!-- Day by day for one teacher -->
    <AppSheet :open="Boolean(daysFor)" :title="daysFor ? `${daysFor.name} · day by day` : ''" :subtitle="daysFor ? `${workText(daysFor.lectures, daysFor.hours)} this month` : undefined" @close="daysFor = null">
      <template v-if="daysFor">
        <p v-if="!daysFor.days.length" class="rounded-xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No lectures this month yet. Add them in the Lecture log, or they'll appear when this teacher takes attendance.</p>
        <ul v-else class="divide-y divide-ink/[0.06] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
          <li v-for="day in daysFor.days" :key="day.date" class="flex items-center gap-2 px-4 py-2.5">
            <span class="min-w-0 flex-1">
              <b class="block text-sm">{{ prettyDate(day.date) }}</b>
              <small class="text-ink/60">{{ workText(day.lectures, day.hours) }}<template v-if="day.note"> · {{ day.note }}</template></small>
            </span>
            <span class="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold" :class="day.source === 'MANUAL' ? 'bg-hlblue/60' : 'bg-hlgreen/60'">
              <component :is="day.source === 'MANUAL' ? Pencil : BookOpenCheck" class="h-3 w-3" aria-hidden="true" />{{ day.source === "MANUAL" ? "Manual" : "Attendance" }}
            </span>
            <button class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Edit ${prettyDate(day.date)}`" @click="fillForm(daysFor.id, day, day.date)"><Pencil class="h-4 w-4" /></button>
            <button v-if="day.logId" class="rounded-lg px-2 py-1 text-xs font-bold text-ink/55 hover:bg-paper" @click="remove(day.logId, prettyDate(day.date))">Use attendance</button>
          </li>
        </ul>
        <button class="mt-3 min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white" @click="fillForm(daysFor.id, null, defaultDate())">Add a day</button>
      </template>
    </AppSheet>
  </section>
</template>

<style scoped src="./form.css"></style>
