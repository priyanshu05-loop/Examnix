<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { MessageCircle, Phone, Plus, Send, SlidersHorizontal, UserPlus, X } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import TeacherControlView from "./TeacherControlView.vue"
import { sendAppNow } from "./sendApp"
import { dateInput, errorText, initials, instituteApi, rupees, shortDate, whatsappLink, type ClassEntry, type TeacherRow } from "./api"

const props = defineProps<{ instituteId: string; instituteName: string; teacherId?: string; startAdd?: boolean }>()
const emit = defineEmits<{ changed: []; open: [teacherId: string]; started: []; pay: [] }>()

type PayType = "MONTHLY" | "PER_LECTURE" | "PER_HOUR"
type TeacherForm = {
  name: string; email: string; phone: string; subjects: string; qualification: string; joiningDate: string
  payType: PayType | ""; payRate: string
}

const PAY_LABELS: Record<PayType, { label: string; unit: string }> = {
  MONTHLY: { label: "Monthly salary", unit: "month" },
  PER_LECTURE: { label: "Per lecture", unit: "lecture" },
  PER_HOUR: { label: "Per hour", unit: "hour" },
}

const teachers = ref<TeacherRow[]>([])
const loading = ref(false)
const loadError = ref("")
const toast = ref("")
// Shown in the form sheet right after adding.
const added = ref<{ teacher: TeacherRow; invited: boolean } | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | undefined

const chosen = computed(() => teachers.value.find((teacher) => teacher.id === props.teacherId) || null)
const activeCount = computed(() => teachers.value.filter((teacher) => teacher.status !== "INACTIVE").length)

function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3500)
}

async function load() {
  if (!props.instituteId) return
  loading.value = true
  loadError.value = ""
  try {
    teachers.value = (await instituteApi<{ teachers: TeacherRow[] }>(props.instituteId, "/teachers")).teachers
  } catch (reason) {
    loadError.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

watch(() => props.instituteId, load, { immediate: true })

function payText(teacher: TeacherRow): string {
  if (!teacher.payType || teacher.payRate == null) return "Pay not set"
  return `${rupees(teacher.payRate)} / ${PAY_LABELS[teacher.payType].unit}`
}

function classLabel(entry: ClassEntry): string {
  return `${entry.standard} · ${entry.subject}${entry.batch ? ` · ${entry.batch}` : ""}`
}

// ── Add / edit ──────────────────────────────────────────────────────────────
const formOpen = ref(false)
const editing = ref<TeacherRow | null>(null)
const form = ref<TeacherForm>({ name: "", email: "", phone: "", subjects: "", qualification: "", joiningDate: "", payType: "", payRate: "" })
const formClasses = ref<ClassEntry[]>([])
const newClass = ref<ClassEntry>({ standard: "", subject: "", batch: "" })
const showMore = ref(false)
const saving = ref(false)
const classBusy = ref("")
const formError = ref("")

const joinedEditing = computed(() => Boolean(editing.value?.userId && editing.value.status !== "INVITED"))

function openAdd() {
  added.value = null
  editing.value = null
  form.value = { name: "", email: "", phone: "", subjects: "", qualification: "", joiningDate: new Date().toISOString().slice(0, 10), payType: "", payRate: "" }
  formClasses.value = []
  newClass.value = { standard: "", subject: "", batch: "" }
  showMore.value = false
  formError.value = ""
  formOpen.value = true
}

function openEdit(teacher: TeacherRow) {
  added.value = null
  editing.value = teacher
  form.value = {
    name: teacher.name, email: teacher.email, phone: teacher.phone || "", subjects: teacher.subjects.join(", "),
    qualification: teacher.qualification || "", joiningDate: dateInput(teacher.joiningDate),
    payType: teacher.payType || "", payRate: teacher.payRate == null ? "" : String(teacher.payRate),
  }
  formClasses.value = (teacher.userId ? teacher.classes : teacher.pendingClasses).map((entry) => ({ ...entry }))
  newClass.value = { standard: "", subject: "", batch: "" }
  showMore.value = true
  formError.value = ""
  formOpen.value = true
}

async function addClass() {
  const entry = { standard: newClass.value.standard.trim(), subject: newClass.value.subject.trim(), batch: newClass.value.batch?.trim() || null }
  if (!entry.standard || !entry.subject) {
    formError.value = "Enter at least the class and subject."
    return
  }
  formError.value = ""
  if (joinedEditing.value && editing.value?.userId) {
    // Joined teachers: save the class straight away.
    classBusy.value = "new"
    try {
      await instituteApi(props.instituteId, "/teacher-assignments", { method: "POST", body: { teacherId: editing.value.userId, ...entry } })
      await refreshEditing()
    } catch (reason) {
      formError.value = errorText(reason)
    } finally {
      classBusy.value = ""
    }
  } else {
    formClasses.value.push(entry)
  }
  newClass.value = { standard: entry.standard, subject: "", batch: entry.batch || "" }
}

async function removeClass(index: number) {
  const entry = formClasses.value[index]
  if (joinedEditing.value && entry?.id) {
    classBusy.value = entry.id
    try {
      await instituteApi(props.instituteId, `/teacher-assignments/${entry.id}`, { method: "DELETE", body: {} })
      await refreshEditing()
    } catch (reason) {
      formError.value = errorText(reason)
    } finally {
      classBusy.value = ""
    }
  } else {
    formClasses.value.splice(index, 1)
  }
}

async function refreshEditing() {
  await load()
  const fresh = teachers.value.find((teacher) => teacher.id === editing.value?.id)
  if (fresh) {
    editing.value = fresh
    formClasses.value = fresh.classes.map((entry) => ({ ...entry }))
  }
}

async function saveTeacher() {
  saving.value = true
  formError.value = ""
  const details = {
    name: form.value.name, phone: form.value.phone, subjects: form.value.subjects, qualification: form.value.qualification,
    joiningDate: form.value.joiningDate, payType: form.value.payType || null, payRate: form.value.payRate === "" ? null : Number(form.value.payRate),
  }
  try {
    if (editing.value) {
      const body = joinedEditing.value ? details : { ...details, pendingClasses: formClasses.value }
      teachers.value = (await instituteApi<{ teachers: TeacherRow[] }>(props.instituteId, `/teachers/${editing.value.id}`, { method: "PATCH", body })).teachers
      formOpen.value = false
      showToast(`${form.value.name}'s details saved.`)
    } else {
      const result = await instituteApi<{ invited: boolean; teachers: TeacherRow[] }>(props.instituteId, "/teachers", {
        method: "POST",
        body: { ...details, email: form.value.email, classes: formClasses.value },
      })
      teachers.value = result.teachers
      const teacher = result.teachers.find((item) => item.email === form.value.email.trim().toLowerCase())
      if (teacher) added.value = { teacher, invited: result.invited }
      else formOpen.value = false
    }
    emit("changed")
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function sendApp(teacher: TeacherRow) {
  try {
    await sendAppNow(props.instituteId, "teachers", teacher.id)
    await load()
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function resendInvite(teacher: TeacherRow) {
  try {
    teachers.value = (await instituteApi<{ teachers: TeacherRow[] }>(props.instituteId, `/teachers/${teacher.id}/invite`, { method: "POST", body: {} })).teachers
    showToast(`New invite sent to ${teacher.email}.`)
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function setActive(teacher: TeacherRow, isActive: boolean) {
  if (!isActive && !window.confirm(`Deactivate ${teacher.name}? They will lose access to the teacher portal until you activate them again.`)) return
  try {
    teachers.value = (await instituteApi<{ teachers: TeacherRow[] }>(props.instituteId, `/teachers/${teacher.id}`, { method: "PATCH", body: { isActive } })).teachers
    formOpen.value = false
    showToast(isActive ? `${teacher.name} is active again.` : `${teacher.name} has been deactivated.`)
    emit("changed")
  } catch (reason) {
    formError.value = errorText(reason)
    showToast(errorText(reason))
  }
}

watch(() => props.startAdd, (start) => {
  if (!start) return
  openAdd()
  emit("started")
}, { immediate: true })
</script>

<template>
  <section :class="chosen ? '' : 'mt-6'" :aria-label="chosen ? chosen.name : 'Teachers'">
    <TeacherControlView
      v-if="chosen"
      :institute-id="instituteId"
      :institute-name="instituteName"
      :teacher="chosen"
      :pay-text="payText(chosen)"
      @back="emit('open', '')"
      @edit="openEdit(chosen)"
      @updated="teachers = $event"
      @resend="resendInvite(chosen)"
      @active="setActive(chosen, $event)"
      @pay="emit('pay')"
    />
    <template v-else>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="teachers-heading" class="font-display text-2xl font-bold">Teachers <span class="text-ink/35">{{ activeCount || "" }}</span></h2>
      </div>
      <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white shadow-sm hover:bg-pen/90" @click="openAdd">
        <UserPlus class="h-4 w-4" aria-hidden="true" />Add teacher
      </button>
    </div>

    <p v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }}</p>

    <div v-if="loading && !teachers.length" class="mt-4 grid gap-3 sm:grid-cols-2" aria-busy="true">
      <div v-for="n in 4" :key="n" class="h-36 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" />
    </div>

    <div v-else-if="!teachers.length && !loadError" class="mt-4 rounded-2xl border-2 border-dashed border-ink/15 bg-white/70 p-8 text-center">
      <p class="font-display text-xl font-bold">No teachers yet</p>
      <p class="mx-auto mt-1 max-w-md text-sm text-ink/55">Add a teacher with their email. They get an invite, and the classes you choose are ready the moment they join.</p>
      <button class="mt-4 min-h-[44px] rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="openAdd">Add your first teacher</button>
    </div>

    <ul v-else class="mt-4 grid gap-3 sm:grid-cols-2">
      <li v-for="teacher in teachers" :key="teacher.id" class="flex flex-col rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.06]" :class="teacher.status === 'INACTIVE' ? 'opacity-60' : ''">
        <div class="flex items-start gap-3">
          <span class="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-hlblue/60 font-display text-sm font-bold" aria-hidden="true">{{ initials(teacher.name) }}</span>
          <div class="min-w-0 flex-1">
            <button class="block max-w-full truncate text-left font-bold hover:text-pen" @click="emit('open', teacher.id)">{{ teacher.name }}</button>
            <p class="truncate text-xs text-ink/55">{{ teacher.subjects.length ? teacher.subjects.join(", ") : teacher.email }}</p>
            <span
              class="mt-1 inline-block rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
              :class="teacher.status === 'JOINED' ? 'bg-hlgreen/60' : teacher.status === 'INVITED' ? (teacher.inviteExpired ? 'bg-redmargin/15 text-redmargin' : 'bg-hlyellow/60') : 'bg-ink/[0.07]'"
            >{{ teacher.status === "JOINED" ? "Joined" : teacher.status === "INVITED" ? (teacher.inviteExpired ? "Invite expired" : "Invite sent") : "Inactive" }}</span>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-1.5">
          <span v-for="entry in (teacher.userId ? teacher.classes : teacher.pendingClasses)" :key="classLabel(entry)" class="rounded-lg bg-paper px-2 py-1 text-xs font-semibold">{{ classLabel(entry) }}</span>
          <span v-if="!(teacher.userId ? teacher.classes : teacher.pendingClasses).length" class="text-xs text-ink/45">No classes assigned yet</span>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-dashed border-ink/10 pt-3 text-xs">
          <span class="mr-auto font-bold" :class="teacher.payType ? '' : 'text-ink/40'">{{ payText(teacher) }}</span>
          <a v-if="teacher.phone" :href="`tel:${teacher.phone}`" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-paper px-2.5 font-semibold hover:bg-pen/10"><Phone class="h-3.5 w-3.5" aria-hidden="true" />Call</a>
          <button v-if="teacher.phone && teacher.status !== 'INACTIVE'" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-hlgreen/40 px-2.5 font-semibold hover:bg-hlgreen/70" @click="sendApp(teacher)"><Send class="h-3.5 w-3.5" aria-hidden="true" />Send app</button>
          <a v-if="teacher.phone" :href="whatsappLink(teacher.phone, `Hello ${teacher.name}, this is ${instituteName}.`)" target="_blank" rel="noopener" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-hlgreen/40 px-2.5 font-semibold hover:bg-hlgreen/70"><MessageCircle class="h-3.5 w-3.5" aria-hidden="true" />WhatsApp</a>
          <button v-if="teacher.status === 'INVITED'" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-pen/10 px-2.5 font-semibold text-pen hover:bg-pen/15" @click="resendInvite(teacher)"><Send class="h-3.5 w-3.5" aria-hidden="true" />Resend invite</button>
        </div>
        <button class="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-pen/10 text-sm font-bold text-pen hover:bg-pen/15" @click="emit('open', teacher.id)"><SlidersHorizontal class="h-4 w-4" aria-hidden="true" />Open and control</button>
      </li>
    </ul>
    </template>

    <AppSheet :open="formOpen" :title="added ? 'Teacher added' : editing ? 'Edit teacher' : 'Add teacher'" :subtitle="added ? undefined : editing ? editing.email : 'They will get an email invite to join your institute.'" wide @close="formOpen = false">
      <div v-if="added" class="space-y-4">
        <p class="rounded-2xl bg-hlgreen/35 p-4 text-sm"><b class="block font-display text-lg">{{ added.teacher.name }} is added</b>{{ added.invited ? `We emailed an invite to ${added.teacher.email}. You can also send your app on WhatsApp.` : "They already have an account. Send them your app on WhatsApp." }}</p>
        <button v-if="added.teacher.phone" class="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C7C3C] px-4 text-sm font-bold text-white" @click="sendApp(added.teacher)"><MessageCircle class="h-4 w-4" aria-hidden="true" />Send app on WhatsApp</button>
        <p v-else class="text-sm text-ink/65">Add their phone number to send the app on WhatsApp.</p>
      </div>
      <form v-else id="teacher-form" class="space-y-5" @submit.prevent="saveTeacher">
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block"><span class="field-label">Full name *</span><input v-model.trim="form.name" required maxlength="100" class="field" placeholder="e.g. Priya Sharma" /></label>
          <label v-if="!editing" class="block"><span class="field-label">Email *</span><input v-model.trim="form.email" required type="email" maxlength="254" class="field" placeholder="teacher@example.com" /></label>
          <label class="block"><span class="field-label">Phone</span><input v-model.trim="form.phone" type="tel" inputmode="tel" maxlength="20" class="field" placeholder="10-digit mobile" /></label>
          <label class="block" :class="editing ? '' : 'sm:col-span-2'"><span class="field-label">Subjects they teach</span><input v-model.trim="form.subjects" maxlength="1000" class="field" placeholder="e.g. Physics, Maths" /></label>
        </div>

        <fieldset class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]">
          <legend class="px-1 text-sm font-bold">Classes</legend>
          <p class="text-xs text-ink/55">Which class, subject and batch will they teach? They see only these in the teacher portal.</p>
          <ul v-if="formClasses.length" class="mt-3 flex flex-wrap gap-2">
            <li v-for="(entry, index) in formClasses" :key="`${classLabel(entry)}-${index}`" class="inline-flex items-center gap-1 rounded-lg bg-paper py-1 pl-2.5 pr-1 text-sm font-semibold">
              {{ classLabel(entry) }}
              <button type="button" class="grid h-7 w-7 place-items-center rounded-md text-ink/45 hover:bg-redmargin/10 hover:text-redmargin disabled:opacity-40" :disabled="classBusy === entry.id" :aria-label="`Remove ${classLabel(entry)}`" @click="removeClass(index)"><X class="h-3.5 w-3.5" /></button>
            </li>
          </ul>
          <div class="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <input v-model.trim="newClass.standard" maxlength="80" aria-label="Class" class="field" placeholder="Class, e.g. 12" @keydown.enter.prevent="addClass" />
            <input v-model.trim="newClass.subject" maxlength="100" aria-label="Subject" class="field" placeholder="Subject" @keydown.enter.prevent="addClass" />
            <input v-model.trim="newClass.batch" maxlength="100" aria-label="Batch (optional)" class="field" placeholder="Batch (optional)" @keydown.enter.prevent="addClass" />
            <button type="button" class="inline-flex min-h-[46px] items-center justify-center gap-1 rounded-xl border-2 border-pen px-4 text-sm font-bold text-pen hover:bg-pen/5 disabled:opacity-50" :disabled="classBusy === 'new'" @click="addClass"><Plus class="h-4 w-4" aria-hidden="true" />Add</button>
          </div>
        </fieldset>

        <fieldset class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]">
          <legend class="px-1 text-sm font-bold">Pay <span class="font-normal text-ink/45">(only owners and admins see this)</span></legend>
          <div class="mt-1 grid grid-cols-3 gap-1 rounded-xl bg-paper p-1" role="radiogroup" aria-label="How is this teacher paid?">
            <button
              v-for="(info, type) in PAY_LABELS"
              :key="type"
              type="button"
              role="radio"
              :aria-checked="form.payType === type"
              class="min-h-[42px] rounded-lg px-2 text-xs font-bold sm:text-sm"
              :class="form.payType === type ? 'bg-white text-pen shadow-sm ring-1 ring-pen/30' : 'text-ink/55'"
              @click="form.payType = form.payType === type ? '' : type"
            >{{ info.label }}</button>
          </div>
          <label v-if="form.payType" class="mt-3 block">
            <span class="field-label">Amount per {{ PAY_LABELS[form.payType].unit }} (₹)</span>
            <input v-model="form.payRate" type="number" inputmode="numeric" min="0" step="1" class="field" placeholder="e.g. 25000" />
          </label>
        </fieldset>

        <button type="button" class="text-sm font-bold text-pen" :aria-expanded="showMore" @click="showMore = !showMore">{{ showMore ? "− Fewer details" : "+ More details (qualification, joining date)" }}</button>
        <div v-if="showMore" class="grid gap-3 sm:grid-cols-2">
          <label class="block"><span class="field-label">Qualification</span><input v-model.trim="form.qualification" maxlength="150" class="field" placeholder="e.g. M.Sc. Physics, B.Ed." /></label>
          <label class="block"><span class="field-label">Joining date</span><input v-model="form.joiningDate" type="date" class="field" /></label>
        </div>

        <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>

        <div v-if="editing" class="flex flex-wrap items-center gap-2 border-t border-dashed border-ink/10 pt-4 text-sm">
          <span v-if="editing.joiningDate" class="mr-auto text-ink/50">Joined {{ shortDate(editing.joiningDate) }}</span>
          <button v-if="editing.status !== 'INACTIVE'" type="button" class="min-h-[40px] rounded-lg px-3 font-bold text-redmargin hover:bg-redmargin/10" @click="setActive(editing, false)">Deactivate teacher</button>
          <button v-else type="button" class="min-h-[40px] rounded-lg px-3 font-bold text-correct hover:bg-correct/10" @click="setActive(editing, true)">Activate again</button>
        </div>
      </form>
      <template #footer>
        <button v-if="added" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white" @click="formOpen = false">Done</button>
        <button v-else type="submit" form="teacher-form" :disabled="saving" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">
          {{ saving ? "Saving…" : editing ? "Save changes" : "Add teacher & send invite" }}
        </button>
      </template>
    </AppSheet>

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
  margin-bottom: 0.3rem;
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
