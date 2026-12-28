<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import { CalendarCheck, ChevronLeft, ChevronRight, Plus, StickyNote } from "lucide-vue-next"
import AppSheet from "@/components/institute/AppSheet.vue"
import LectureCard from "./LectureCard.vue"
import MonthCalendar from "./MonthCalendar.vue"
import PortalToast from "./PortalToast.vue"
import { portalGet, portalPath, type Lecture, type Timetable } from "./lectures"
import { clock, dayLabel, errorText, indiaToday, instituteApi } from "@/components/institute/api"
import { useToast } from "@/components/institute/useToast"
import { festivalsBetween, festivalsOn, type Festival } from "@/config/festivals"

// The week's or month's lectures, with festivals. Owners and admins edit; teachers and students see their own.
const props = defineProps<{ instituteId: string | null; hideClass?: boolean }>()
const emit = defineEmits<{ attendance: [lecture: Lecture] }>()

const WEEKDAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]] as const
const DAY_MS = 86_400_000

function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10)
}
function mondayOf(day: string): string {
  return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))
}

const today = ref(indiaToday())
const selected = ref(today.value)
const weekStart = computed(() => mondayOf(selected.value))
const days = computed(() => WEEKDAYS.map(([, name], index) => ({ name, date: addDays(weekStart.value, index) })))
const view = ref<"WEEK" | "MONTH">("WEEK")
const month = computed(() => selected.value.slice(0, 7))
const monthDays = computed(() => Array.from({ length: 42 }, (_, index) => addDays(mondayOf(`${month.value}-01`), index)))
const from = computed(() => view.value === "MONTH" ? monthDays.value[0] : weekStart.value)
const to = computed(() => addDays(from.value, view.value === "MONTH" ? 41 : 6))
const periodLabel = computed(() => view.value === "MONTH"
  ? new Date(`${month.value}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
  : `${dayLabel(weekStart.value)} – ${dayLabel(to.value)}`)
function move(step: 1 | -1) {
  if (view.value === "WEEK") selected.value = addDays(selected.value, step * 7)
  else selected.value = `${addDays(`${month.value}-01`, step === 1 ? 31 : -1).slice(0, 7)}-01`
}
const data = ref<Timetable | null>(null)
const loading = ref(false)
const loadError = ref("")
const classFilter = ref("")
const teacherFilter = ref("")
const { toast, showToast } = useToast()
const canManage = computed(() => Boolean(data.value?.canManage))
const classNames = computed(() => [...new Set((data.value?.lectures || []).map((lecture) => lecture.standard))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
const shown = computed(() => (data.value?.lectures || []).filter((lecture) =>
  (!classFilter.value || lecture.standard === classFilter.value) && (!teacherFilter.value || lecture.teacherProfileId === teacherFilter.value)))
const on = (day: string) => shown.value.filter((lecture) => lecture.date === day)
const counts = computed(() => {
  const result = new Map<string, number>()
  for (const lecture of shown.value) if (lecture.status === "ON") result.set(lecture.date, (result.get(lecture.date) || 0) + 1)
  return result
})

let request = 0
async function load() {
  const current = ++request
  loading.value = true
  loadError.value = ""
  try {
    const result = await portalGet<Timetable>(`${portalPath(props.instituteId, "timetable")}?from=${from.value}&to=${to.value}`)
    if (current !== request) return
    data.value = result
    today.value = result.today
  } catch (reason) {
    if (current === request) loadError.value = errorText(reason)
  } finally {
    if (current === request) loading.value = false
  }
}
watch(() => props.instituteId, () => { data.value = null; options.value = []; classFilter.value = teacherFilter.value = ""; dayOpen.value = "" })
watch([() => props.instituteId, from, to], load, { immediate: true })

// ── One date: festivals, lectures and the owner's private note ──────────────
const notes = ref(new Map<string, string>())
const notesReady = ref(false)
const notesError = ref("")
const dayOpen = ref("")
const noteText = ref("")
const noteError = ref("")
const savingNote = ref(false)
const noteChanged = computed(() => notesReady.value && noteText.value.trim() !== (notes.value.get(dayOpen.value) || ""))

async function loadNotes() {
  const id = props.instituteId
  notes.value = new Map()
  notesReady.value = false
  notesError.value = ""
  if (!id || !canManage.value) return
  try {
    const result = await instituteApi<{ notes: { date: string; text: string }[] }>(id, "/calendar-notes")
    if (id !== props.instituteId) return
    notes.value = new Map(result.notes.map((item) => [item.date, item.text]))
    notesReady.value = true
    if (dayOpen.value) noteText.value = notes.value.get(dayOpen.value) || ""
  } catch (reason) {
    if (id === props.instituteId) notesError.value = `Your notes could not be loaded. ${errorText(reason)}`
  }
}
watch([() => props.instituteId, canManage], loadNotes, { immediate: true })

function openDay(day: string) {
  dayOpen.value = day
  noteText.value = notes.value.get(day) || ""
  noteError.value = ""
}

/** False when the person wants to keep writing the note. */
function closeDay(): boolean {
  if (noteChanged.value && !window.confirm("Close without saving your note?")) return false
  dayOpen.value = ""
  return true
}

async function saveNote() {
  if (!props.instituteId || !dayOpen.value) return
  const day = dayOpen.value
  savingNote.value = true
  noteError.value = ""
  try {
    const { note: saved } = await instituteApi<{ note: { date: string; text: string } }>(props.instituteId, "/calendar-notes", { method: "PUT", body: { date: day, text: noteText.value } })
    const next = new Map(notes.value)
    if (saved.text) next.set(day, saved.text)
    else next.delete(day)
    notes.value = next
    noteText.value = saved.text
    showToast(saved.text ? "Note saved." : "Note removed.")
  } catch (reason) {
    noteError.value = errorText(reason)
  } finally {
    savingNote.value = false
  }
}

function addOnDay() {
  const day = dayOpen.value
  if (closeDay()) openAdd(day)
}

function pickFromDay(lecture: Lecture) {
  if (canManage.value && closeDay()) pick(lecture)
}

// ── Add / edit ──────────────────────────────────────────────────────────────
type ClassOption = { standard: string; batches: string[]; subjects: string[] }
const options = ref<ClassOption[]>([])
const formOpen = ref(false)
const editingId = ref("")
const saving = ref(false)
const formError = ref("")
const clashes = ref<string[]>([])
const clashBox = ref<HTMLElement | null>(null)
const emptyForm = () => ({
  repeat: "WEEKLY" as "WEEKLY" | "ONCE", weekdays: [new Date(`${selected.value}T00:00:00Z`).getUTCDay()] as number[], date: selected.value,
  startsOn: today.value, endsOn: "", startTime: "16:00", endTime: "17:00", standard: classFilter.value, batch: "", subject: "", teacherProfileId: "", room: "",
})
const form = ref(emptyForm())
const option = computed(() => options.value.find((item) => item.standard.toLowerCase() === form.value.standard.trim().toLowerCase()))
watch(form, () => { clashes.value = [] }, { deep: true })

// Festivals on the chosen date(s). Only a warning: it never stops saving.
const formFestivals = computed<Festival[]>(() => form.value.repeat === "ONCE"
  ? festivalsOn(form.value.date)
  : festivalsBetween(form.value.startsOn > today.value ? form.value.startsOn : today.value, form.value.endsOn, form.value.weekdays))
const formNote = computed(() => form.value.repeat === "ONCE" ? notes.value.get(form.value.date) || "" : "")
const names = (items: Festival[]) => items.map((item) => item.name).join(", ")

async function loadOptions() {
  if (options.value.length || !props.instituteId) return
  try {
    options.value = (await instituteApi<{ classes: ClassOption[] }>(props.instituteId, "/attendance/options")).classes
  } catch {
    // Only suggestions: class and subject can still be typed.
  }
}

/** With a day: starts as a lecture on that one day. */
function openAdd(day = "") {
  editingId.value = ""
  form.value = { ...emptyForm(), ...(day ? { repeat: "ONCE" as const, date: day, weekdays: [new Date(`${day}T00:00:00Z`).getUTCDay()] } : {}) }
  formError.value = ""
  formOpen.value = true
  void loadOptions()
}

function openEdit(slotId: string) {
  const slot = data.value?.slots?.find((item) => item.id === slotId)
  if (!slot) return
  picked.value = null
  editingId.value = slotId
  form.value = {
    repeat: slot.weekday === null ? "ONCE" : "WEEKLY", weekdays: slot.weekday === null ? [] : [slot.weekday], date: slot.date || selected.value,
    startsOn: slot.startsOn || today.value, endsOn: slot.endsOn || "", startTime: slot.startTime, endTime: slot.endTime,
    standard: slot.standard, batch: slot.batch, subject: slot.subject, teacherProfileId: slot.teacherProfileId || "", room: slot.room || "",
  }
  formError.value = ""
  formOpen.value = true
  void loadOptions()
}

function toggleDay(day: number) {
  if (editingId.value) form.value.weekdays = [day]
  else form.value.weekdays = form.value.weekdays.includes(day) ? form.value.weekdays.filter((item) => item !== day) : [...form.value.weekdays, day]
}

async function save(force = false) {
  if (!props.instituteId) return
  const weekly = form.value.repeat === "WEEKLY"
  if (weekly && !form.value.weekdays.length) {
    formError.value = "Choose at least one day."
    return
  }
  saving.value = true
  formError.value = ""
  const found: string[] = []
  const waiting: number[] = []
  const targets = weekly ? [...form.value.weekdays] : [-1]
  try {
    for (const [index, weekday] of targets.entries()) {
      try {
        const result = await instituteApi<{ saved: boolean; clashes: string[] }>(props.instituteId, `/timetable${editingId.value ? `/${editingId.value}` : ""}`, {
          method: editingId.value ? "PATCH" : "POST", body: { ...form.value, weekday, force },
        })
        if (!result.saved) {
          waiting.push(weekday)
          const day = weekly ? `${WEEKDAYS.find(([value]) => value === weekday)?.[1]}: ` : ""
          found.push(...result.clashes.map((clash) => day + clash))
        }
      } catch (reason) {
        // Days already saved are taken out, so trying again never adds them twice.
        if (weekly) form.value.weekdays = [...waiting, ...targets.slice(index)]
        throw reason
      }
    }
    if (waiting.length) {
      if (weekly) form.value.weekdays = waiting
      await nextTick() // let the "form changed" watcher clear old clashes first
      clashes.value = found
      await nextTick()
      clashBox.value?.scrollIntoView({ block: "nearest" })
      void load()
      return
    }
    formOpen.value = false
    showToast(editingId.value ? "Lecture updated." : "Added to the timetable.")
    await load()
  } catch (reason) {
    formError.value = errorText(reason)
    void load()
  } finally {
    saving.value = false
  }
}

// ── One lecture: cancel, substitute, edit, remove ───────────────────────────
const picked = ref<Lecture | null>(null)
const substituteId = ref("")
const note = ref("")
const changeError = ref("")
const notify = ref(true)
const changeClashes = ref<string[]>([])
const activeTeachers = computed(() => (data.value?.teachers || []).filter((teacher) => teacher.isActive))

function pick(lecture: Lecture) {
  if (!canManage.value) return
  picked.value = lecture
  substituteId.value = ""
  note.value = ""
  changeError.value = ""
  changeClashes.value = []
  notify.value = true
}

async function change(status: "ON" | "CANCELLED" | "SUBSTITUTE", force = false) {
  if (!picked.value || !props.instituteId) return
  saving.value = true
  changeError.value = ""
  try {
    const result = await instituteApi<{ saved: boolean; clashes: string[]; devices?: number | null }>(props.instituteId, `/timetable/${picked.value.slotId}/change`, {
      method: "PUT", body: { date: picked.value.date, status, teacherProfileId: substituteId.value, note: note.value, force, notify: notify.value },
    })
    if (!result.saved) {
      changeClashes.value = result.clashes
      return
    }
    showToast((status === "CANCELLED" ? "Lecture cancelled for this day." : status === "ON" ? "Back to normal for this day." : "Teacher changed for this day.") + (result.devices ? ` Sent to ${result.devices} device${result.devices === 1 ? "" : "s"}.` : ""))
    picked.value = null
    await load()
  } catch (reason) {
    changeError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function remove() {
  if (!picked.value || !props.instituteId) return
  if (!window.confirm(picked.value.weekly ? "Remove this lecture from every week from today? Past weeks stay as they are." : "Remove this lecture?")) return
  saving.value = true
  try {
    await instituteApi(props.instituteId, `/timetable/${picked.value.slotId}`, { method: "DELETE", body: {} })
    picked.value = null
    showToast("Removed from the timetable.")
    await load()
  } catch (reason) {
    changeError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="mt-6" aria-labelledby="timetable-heading">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="timetable-heading" class="font-display text-2xl font-bold">Timetable</h2>
      <button v-if="canManage" class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="openAdd()"><Plus class="h-4 w-4" aria-hidden="true" />Add lecture</button>
    </div>

    <div class="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-white p-1 ring-1 ring-ink/10 sm:w-64">
      <button v-for="[value, label] in ([['WEEK', 'Week'], ['MONTH', 'Month']] as const)" :key="value" type="button" :aria-pressed="view === value" class="min-h-[44px] rounded-lg text-sm font-bold" :class="view === value ? 'bg-pen text-white' : 'text-ink/65'" @click="view = value">{{ label }}</button>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <button class="grid h-11 w-11 place-items-center rounded-xl bg-white ring-1 ring-ink/10 hover:ring-pen/50" :aria-label="view === 'MONTH' ? 'Previous month' : 'Previous week'" @click="move(-1)"><ChevronLeft class="h-5 w-5" /></button>
      <button class="grid h-11 w-11 place-items-center rounded-xl bg-white ring-1 ring-ink/10 hover:ring-pen/50" :aria-label="view === 'MONTH' ? 'Next month' : 'Next week'" @click="move(1)"><ChevronRight class="h-5 w-5" /></button>
      <p class="px-1 text-sm font-bold" aria-live="polite">{{ periodLabel }}</p>
      <button v-if="selected !== today" class="min-h-[44px] rounded-xl px-3 text-sm font-bold text-pen hover:bg-pen/10" @click="selected = today">Today</button>
      <template v-if="canManage">
        <select v-model="classFilter" aria-label="Show class" class="min-h-[44px] min-w-[40%] flex-1 sm:min-w-0 rounded-xl border border-ink/15 bg-white px-3 text-sm sm:ml-auto sm:flex-none"><option value="">All classes</option><option v-for="name in classNames" :key="name" :value="name">Class {{ name }}</option></select>
        <select v-model="teacherFilter" aria-label="Show teacher" class="min-h-[44px] min-w-[40%] flex-1 sm:min-w-0 rounded-xl border border-ink/15 bg-white px-3 text-sm sm:flex-none"><option value="">All teachers</option><option v-for="teacher in data?.teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select>
      </template>
    </div>

    <p v-if="notesError" class="mt-3 text-sm text-redmargin" role="alert">{{ notesError }}</p>
    <p v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }}</p>
    <div v-else-if="!data" class="mt-4 h-48 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
    <MonthCalendar v-else-if="view === 'MONTH'" class="mt-4" :class="loading ? 'opacity-60' : ''" :month="month" :days="monthDays" :today="today" :counts="counts" :notes="notes" @open="openDay" />
    <template v-else>
      <!-- Phones and tablets: one day at a time -->
      <div class="mt-4 xl:hidden" :class="loading ? 'opacity-60' : ''">
        <div class="grid grid-cols-7 gap-1">
          <button v-for="day in days" :key="day.date" class="flex min-h-[58px] flex-col items-center justify-center rounded-xl text-xs font-bold" :class="selected === day.date ? 'bg-pen text-white' : day.date === today ? 'bg-hlblue text-ink' : 'bg-white text-ink/70 ring-1 ring-ink/[0.07]'" :aria-pressed="selected === day.date" :aria-label="[dayLabel(day.date), ...festivalsOn(day.date).map((item) => item.name), `${on(day.date).length} lectures`].join(', ')" @click="selected = day.date">
            {{ day.name }}<span class="text-base">{{ Number(day.date.slice(8)) }}</span><span class="flex h-1.5 gap-1"><span v-if="on(day.date).length" class="h-1.5 w-1.5 rounded-full bg-current" /><span v-if="festivalsOn(day.date).length" class="h-1.5 w-3 rounded-full" :class="festivalsOn(day.date).some((item) => item.holiday) ? 'bg-hlpink' : 'bg-hlyellow'" /></span>
          </button>
        </div>
        <p v-if="festivalsOn(selected).length" class="mt-3 rounded-xl px-4 py-3 text-sm font-bold" :class="festivalsOn(selected).some((item) => item.holiday) ? 'bg-hlpink/60' : 'bg-hlyellow/60'">{{ names(festivalsOn(selected)) }}</p>
        <button v-if="canManage" class="mt-3 flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-white px-4 py-2 text-left text-sm ring-1 ring-ink/[0.07]" @click="openDay(selected)"><StickyNote class="h-4 w-4 shrink-0 text-pen" aria-hidden="true" /><span class="line-clamp-2 min-w-0 break-words">{{ notes.get(selected) || "Write a note for this day" }}</span></button>
        <ul v-if="on(selected).length" class="mt-4 space-y-2">
          <li v-for="lecture in on(selected)" :key="lecture.slotId">
            <LectureCard :lecture="lecture" :hide-class="hideClass" :clickable="canManage" @open="pick(lecture)">
              <button v-if="lecture.canTakeAttendance && lecture.mine && lecture.status === 'ON' && lecture.date <= today" class="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-pen/10 text-sm font-bold text-pen" @click="emit('attendance', lecture)"><CalendarCheck class="h-4 w-4" aria-hidden="true" />Take attendance</button>
            </LectureCard>
          </li>
        </ul>
        <p v-else class="mt-4 rounded-2xl bg-white p-6 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">No lectures on {{ dayLabel(selected) }}.</p>
      </div>
      <!-- Computers: the whole week -->
      <div class="mt-4 hidden grid-cols-7 items-start gap-2 xl:grid" :class="loading ? 'opacity-60' : ''">
        <div v-for="day in days" :key="day.date" class="min-w-0">
          <button class="mb-2 flex w-full items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-bold hover:ring-2 hover:ring-pen/50" :class="day.date === today ? 'bg-pen text-white' : 'bg-white ring-1 ring-ink/[0.07]'" :aria-label="`Open ${dayLabel(day.date)}${notes.has(day.date) ? ', has a note' : ''}`" @click="openDay(day.date)">{{ day.name }} {{ Number(day.date.slice(8)) }}<StickyNote v-if="notes.has(day.date)" class="h-3.5 w-3.5" aria-hidden="true" /></button>
          <p v-for="item in festivalsOn(day.date)" :key="item.name" class="mb-2 break-words rounded-lg px-2 py-1.5 text-center text-xs font-bold" :class="item.holiday ? 'bg-hlpink/60' : 'bg-hlyellow/60'">{{ item.name }}</p>
          <div class="space-y-2">
            <LectureCard v-for="lecture in on(day.date)" :key="lecture.slotId" :lecture="lecture" :hide-class="hideClass" :clickable="canManage" compact @open="pick(lecture)">
              <button v-if="lecture.canTakeAttendance && lecture.mine && lecture.status === 'ON' && lecture.date <= today" class="mt-2 min-h-[40px] w-full rounded-lg bg-pen/10 text-xs font-bold text-pen" @click="emit('attendance', lecture)">Take attendance</button>
            </LectureCard>
            <p v-if="!on(day.date).length" class="py-3 text-center text-xs text-ink/50">No lectures</p>
          </div>
        </div>
      </div>
      <p v-if="canManage && !data.slots?.length" class="mt-4 rounded-2xl bg-hlyellow/50 p-4 text-sm">Add a lecture once and it repeats every week. Teachers and students see it in their own portal.</p>
    </template>

    <AppSheet :open="Boolean(dayOpen)" :title="dayOpen ? dayLabel(dayOpen) : ''" @close="closeDay">
      <div v-if="dayOpen" class="space-y-5">
        <div v-if="festivalsOn(dayOpen).length" class="space-y-1 rounded-xl p-4 text-sm" :class="festivalsOn(dayOpen).some((item) => item.holiday) ? 'bg-hlpink/60' : 'bg-hlyellow/60'">
          <p v-for="item in festivalsOn(dayOpen)" :key="item.name"><b>{{ item.name }}</b>{{ item.holiday ? ", public holiday" : "" }}<template v-if="item.moon">. Depends on the moon; may change by a day</template></p>
        </div>
        <form v-if="canManage" @submit.prevent="saveNote">
          <label class="block"><span class="field-label">My note (only the owner and admins see it)</span><textarea v-model="noteText" rows="4" maxlength="1000" :disabled="!notesReady" class="field !py-3" placeholder="e.g. Half day, call the guest teacher" /></label>
          <p v-if="notesError || noteError" class="mt-2 text-sm text-redmargin" role="alert">{{ noteError || notesError }}</p>
          <button type="submit" :disabled="savingNote || !noteChanged" class="mt-2 min-h-[46px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-40">{{ savingNote ? "Saving…" : noteChanged && !noteText.trim() ? "Remove note" : "Save note" }}</button>
        </form>
        <div>
          <h3 class="font-bold">Lectures</h3>
          <ul v-if="on(dayOpen).length" class="mt-2 space-y-2"><li v-for="lecture in on(dayOpen)" :key="lecture.slotId"><LectureCard :lecture="lecture" :hide-class="hideClass" :clickable="canManage" @open="pickFromDay(lecture)" /></li></ul>
          <p v-else class="mt-1 text-sm text-ink/65">No lectures on this day.</p>
          <button v-if="canManage" type="button" class="mt-3 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold ring-1 ring-ink/15" @click="addOnDay"><Plus class="h-4 w-4" aria-hidden="true" />Add lecture on this day</button>
        </div>
      </div>
    </AppSheet>

    <AppSheet :open="formOpen" :title="editingId ? 'Edit lecture' : 'Add lecture'" @close="formOpen = false">
      <form id="slot-form" class="space-y-4" @submit.prevent="save(false)">
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="field-label">Class *</span><input v-model.trim="form.standard" required maxlength="80" list="slot-classes" class="field" placeholder="e.g. 12" /></label>
          <label class="block"><span class="field-label">Batch</span><input v-model.trim="form.batch" maxlength="100" list="slot-batches" class="field" placeholder="Whole class" /></label>
          <label class="block"><span class="field-label">Subject *</span><input v-model.trim="form.subject" required maxlength="100" list="slot-subjects" class="field" placeholder="e.g. Physics" /></label>
          <label class="block"><span class="field-label">Teacher</span><select v-model="form.teacherProfileId" class="field"><option value="">Decide later</option><option v-for="teacher in data?.teachers?.filter((item) => item.isActive || item.id === form.teacherProfileId)" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select></label>
          <label class="block"><span class="field-label">Starts *</span><input v-model="form.startTime" type="time" required class="field" /></label>
          <label class="block"><span class="field-label">Ends *</span><input v-model="form.endTime" type="time" required class="field" /></label>
        </div>
        <datalist id="slot-classes"><option v-for="item in options" :key="item.standard" :value="item.standard" /></datalist>
        <datalist id="slot-batches"><option v-for="item in option?.batches.filter(Boolean)" :key="item" :value="item" /></datalist>
        <datalist id="slot-subjects"><option v-for="item in option?.subjects" :key="item" :value="item" /></datalist>
        <div class="grid grid-cols-2 gap-1 rounded-xl bg-white p-1 ring-1 ring-ink/10">
          <button v-for="[value, label] in ([['WEEKLY', 'Every week'], ['ONCE', 'Only one day']] as const)" :key="value" type="button" :aria-pressed="form.repeat === value" class="min-h-[44px] rounded-lg text-sm font-bold" :class="form.repeat === value ? 'bg-pen text-white' : 'text-ink/65'" @click="form.repeat = value">{{ label }}</button>
        </div>
        <template v-if="form.repeat === 'WEEKLY'">
          <div>
            <p class="field-label">{{ editingId ? "Day" : "Days" }} *</p>
            <div class="grid grid-cols-7 gap-1"><button v-for="[value, label] in WEEKDAYS" :key="value" type="button" :aria-pressed="form.weekdays.includes(value)" class="min-h-[46px] rounded-xl text-xs font-bold" :class="form.weekdays.includes(value) ? 'bg-pen text-white' : 'bg-white text-ink/70 ring-1 ring-ink/10'" @click="toggleDay(value)">{{ label }}</button></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="field-label">From *</span><input v-model="form.startsOn" type="date" required class="field" /></label>
            <label class="block"><span class="field-label">Until</span><input v-model="form.endsOn" type="date" :min="form.startsOn" class="field" /></label>
          </div>
        </template>
        <label v-else class="block"><span class="field-label">Date *</span><input v-model="form.date" type="date" required class="field" /></label>
        <div aria-live="polite" class="space-y-3 empty:hidden">
          <div v-if="formFestivals.length" class="rounded-xl bg-hlpink/60 p-3 text-sm">
            <template v-if="form.repeat === 'ONCE'">
              <p class="font-bold">{{ dayLabel(form.date) }} is {{ names(formFestivals) }}{{ formFestivals.some((item) => item.holiday) ? ", a public holiday" : "" }}.</p>
              <p v-if="formFestivals.some((item) => item.moon)" class="mt-1">A festival that depends on the moon may change by a day.</p>
              <p class="mt-1">You can still {{ editingId ? "save" : "add" }} this lecture.</p>
            </template>
            <template v-else>
              <p class="font-bold">This lecture will also fall on:</p>
              <ul class="mt-1 max-h-44 list-disc overflow-y-auto pl-5" tabindex="0" aria-label="Festivals on these days"><li v-for="item in formFestivals" :key="item.date + item.name">{{ dayLabel(item.date) }}: {{ item.name }}{{ item.holiday ? " (public holiday)" : "" }}</li></ul>
              <p class="mt-1">You can still {{ editingId ? "save" : "add" }} it. To skip one of these days, open the lecture on that day and cancel it.</p>
            </template>
          </div>
          <p v-if="formNote" class="whitespace-pre-line break-words rounded-xl bg-hlblue/50 p-3 text-sm"><b>Your note for this day:</b> {{ formNote }}</p>
        </div>
        <label class="block"><span class="field-label">Room</span><input v-model.trim="form.room" maxlength="40" class="field" placeholder="e.g. Room 2" /></label>
        <div v-if="clashes.length" ref="clashBox" class="rounded-xl bg-hlyellow p-3 text-sm" role="alert">
          <p class="font-bold">The time clashes with another lecture:</p>
          <ul class="mt-1 list-disc space-y-1 pl-5"><li v-for="clash in clashes" :key="clash">{{ clash }}</li></ul>
          <button type="button" class="mt-3 min-h-[44px] rounded-xl bg-ink px-4 text-sm font-bold text-white" :disabled="saving" @click="save(true)">Save anyway</button>
        </div>
        <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>
      </form>
      <template #footer><button type="submit" form="slot-form" :disabled="saving" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">{{ saving ? "Saving…" : editingId ? "Save changes" : "Add to timetable" }}</button></template>
    </AppSheet>

    <AppSheet :open="Boolean(picked)" :title="picked ? `${picked.subject}, Class ${picked.standard}` : ''" :subtitle="picked ? `${dayLabel(picked.date)}, ${clock(picked.startTime)} – ${clock(picked.endTime)}` : ''" @close="picked = null">
      <div v-if="picked" class="space-y-5">
        <div v-if="picked.date >= today">
          <h3 class="font-bold">Only this day</h3>
          <label class="mt-1 flex min-h-[44px] items-center gap-3 text-sm"><input v-model="notify" type="checkbox" class="h-5 w-5 shrink-0 accent-pen" />Send a phone notification to the class, parents and teacher</label>
          <button v-if="picked.status === 'CANCELLED' || picked.substitute" class="mt-2 min-h-[46px] w-full rounded-xl bg-white text-sm font-bold ring-1 ring-ink/15" :disabled="saving" @click="change('ON')">Undo and run it as usual</button>
          <template v-else>
            <label class="mt-2 block"><span class="field-label">Reason (shown to students)</span><input v-model.trim="note" maxlength="200" class="field" placeholder="Optional" /></label>
            <div class="mt-3 flex gap-2">
              <select v-model="substituteId" aria-label="Another teacher" class="field min-w-0 flex-1" @change="changeClashes = []"><option value="">Another teacher…</option><option v-for="teacher in activeTeachers.filter((item) => item.id !== picked?.teacherProfileId)" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select>
              <button class="min-h-[46px] shrink-0 rounded-xl bg-pen px-4 text-sm font-bold text-white disabled:opacity-40" :disabled="saving || !substituteId" @click="change('SUBSTITUTE')">Change</button>
            </div>
            <p class="mt-1.5 text-xs text-ink/65">A teacher who is not assigned this class can see the lecture, but you must take its attendance.</p>
            <div v-if="changeClashes.length" class="mt-3 rounded-xl bg-hlyellow p-3 text-sm" role="alert"><p v-for="clash in changeClashes" :key="clash">{{ clash }}</p><button class="mt-2 min-h-[44px] rounded-xl bg-ink px-4 font-bold text-white" :disabled="saving" @click="change('SUBSTITUTE', true)">Change anyway</button></div>
            <button class="mt-3 min-h-[46px] w-full rounded-xl bg-white text-sm font-bold text-redmargin ring-1 ring-redmargin/30" :disabled="saving" @click="change('CANCELLED')">Cancel this lecture</button>
          </template>
        </div>
        <div>
          <h3 class="font-bold">{{ picked.weekly ? "Every week" : "This lecture" }}</h3>
          <div class="mt-2 grid grid-cols-2 gap-2">
            <button class="min-h-[46px] rounded-xl bg-white text-sm font-bold ring-1 ring-ink/15" @click="openEdit(picked.slotId)">Edit</button>
            <button class="min-h-[46px] rounded-xl bg-white text-sm font-bold text-redmargin ring-1 ring-redmargin/30" :disabled="saving" @click="remove">Remove</button>
          </div>
        </div>
        <p v-if="changeError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ changeError }}</p>
      </div>
    </AppSheet>
    <PortalToast :message="toast" />
  </section>
</template>

<style scoped src="../institute/form.css"></style>
