<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { ArrowLeft, MessageCircle, Pencil, Phone, Send } from "lucide-vue-next"
import { dayLabel, errorText, initials, instituteApi, rupees, shortDate, whatsappLink, type ClassEntry, type TeacherRow } from "./api"
import { TEACHER_PERMISSIONS, type TeacherPermission } from "@/config/teacherPermissions"

// Everything the owner/admin controls about one teacher.
const props = defineProps<{ instituteId: string; instituteName: string; teacher: TeacherRow; payText: string }>()
const emit = defineEmits<{ back: []; edit: []; updated: [teachers: TeacherRow[]]; resend: []; active: [isActive: boolean]; pay: [] }>()

const classes = computed<ClassEntry[]>(() => props.teacher.userId ? props.teacher.classes : props.teacher.pendingClasses)
const status = computed(() => props.teacher.status === "JOINED" ? "Joined" : props.teacher.status === "INACTIVE" ? "Inactive" : props.teacher.inviteExpired ? "Invite expired" : "Invite sent, not joined yet")

const permissions = ref({ ...props.teacher.permissions })
const saving = ref<TeacherPermission | "">("")
const saveNote = ref("")
const saveError = ref("")
watch(() => [props.teacher.id, props.teacher.permissions] as const, () => { permissions.value = { ...props.teacher.permissions } })

async function toggle(key: TeacherPermission, label: string) {
  if (saving.value) return
  const next = { ...permissions.value, [key]: !permissions.value[key] }
  saving.value = key
  saveError.value = saveNote.value = ""
  try {
    const result = await instituteApi<{ teachers: TeacherRow[] }>(props.instituteId, `/teachers/${props.teacher.id}`, { method: "PATCH", body: { permissions: next } })
    permissions.value = next
    saveNote.value = `${label} is ${next[key] ? "on" : "off"}.`
    emit("updated", result.teachers)
  } catch (reason) {
    saveError.value = errorText(reason)
  } finally {
    saving.value = ""
  }
}

type Work = { lectures: number; hours: number; days: { date: string; lectures: number; hours: number; source: "MANUAL" | "ATTENDANCE" }[] }
const work = ref<Work | null>(null)
const workError = ref("")
watch(() => props.teacher.id, async (id) => {
  work.value = null
  workError.value = saveNote.value = saveError.value = ""
  try {
    const result = await instituteApi<{ teachers: (Work & { id: string })[] }>(props.instituteId, `/fees/work-log?teacherProfileId=${id}`)
    if (props.teacher.id === id) work.value = result.teachers[0] || { lectures: 0, hours: 0, days: [] }
  } catch (reason) {
    if (props.teacher.id === id) workError.value = errorText(reason)
  }
}, { immediate: true })
const recentDays = computed(() => [...(work.value?.days || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5))
</script>

<template>
  <div class="mt-4">
    <button class="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-bold text-ink/70 hover:text-pen" @click="emit('back')"><ArrowLeft class="h-4 w-4" aria-hidden="true" />All teachers</button>
    <section class="mt-1 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-6">
      <div class="flex flex-wrap items-center gap-4">
        <span class="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-hlblue font-display text-xl font-bold" aria-hidden="true">{{ initials(teacher.name) }}</span>
        <div class="min-w-0 flex-1 basis-52">
          <h2 class="break-words font-display text-2xl font-bold">{{ teacher.name }}</h2>
          <p class="break-words text-sm text-ink/70">{{ teacher.email }}<template v-if="teacher.phone"> · {{ teacher.phone }}</template></p>
          <span class="mt-1.5 inline-block rounded-lg px-2 py-0.5 text-xs font-bold" :class="teacher.status === 'JOINED' ? 'bg-hlgreen' : teacher.status === 'INACTIVE' ? 'bg-ink/10' : teacher.inviteExpired ? 'bg-hlpink' : 'bg-hlyellow'">{{ status }}</span>
        </div>
      </div>
      <div class="mt-4 flex flex-wrap gap-2">
        <button class="action bg-pen text-white" @click="emit('edit')"><Pencil class="h-4 w-4" aria-hidden="true" />Edit details</button>
        <button v-if="teacher.status === 'INVITED'" class="action ring-1 ring-ink/15" @click="emit('resend')"><Send class="h-4 w-4" aria-hidden="true" />Resend invite</button>
        <a v-if="teacher.phone" :href="`tel:${teacher.phone}`" class="action ring-1 ring-ink/15"><Phone class="h-4 w-4" aria-hidden="true" />Call</a>
        <a v-if="teacher.phone" :href="whatsappLink(teacher.phone, `Hello ${teacher.name}, this is ${instituteName}.`)" target="_blank" rel="noopener" class="action ring-1 ring-ink/15"><MessageCircle class="h-4 w-4" aria-hidden="true" />WhatsApp</a>
      </div>
    </section>

    <div class="mt-4 grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
      <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="control-heading">
        <h3 id="control-heading" class="font-display text-lg font-bold">What {{ teacher.name.split(" ")[0] }} can do</h3>
        <p class="text-sm text-ink/65">Changes save at once. When something is off, it disappears from their portal.</p>
        <ul class="mt-3 divide-y divide-ink/[0.07]">
          <li v-for="item in TEACHER_PERMISSIONS" :key="item.key" class="flex items-center gap-4 py-3">
            <div class="min-w-0 flex-1"><p :id="`perm-${item.key}`" class="font-bold">{{ item.label }}</p><p :id="`perm-hint-${item.key}`" class="text-sm text-ink/65">{{ item.hint }}</p></div>
            <button role="switch" :aria-checked="permissions[item.key]" :aria-labelledby="`perm-${item.key}`" :aria-describedby="`perm-hint-${item.key}`" :aria-busy="saving === item.key" class="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl px-1 focus-visible:outline-2 focus-visible:outline-pen" @click="toggle(item.key, item.label)">
              <span class="w-7 text-right text-sm font-bold" :class="permissions[item.key] ? 'text-pen' : 'text-ink/60'" aria-hidden="true">{{ permissions[item.key] ? "On" : "Off" }}</span>
              <span class="relative h-7 w-12 rounded-full transition-colors" :class="[permissions[item.key] ? 'bg-pen' : 'bg-ink/30', saving === item.key ? 'opacity-50' : '']"><span class="absolute left-1 top-1 h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none" :class="permissions[item.key] ? 'translate-x-5' : ''" /></span>
            </button>
          </li>
        </ul>
        <p v-if="saveError" class="mt-2 text-sm text-redmargin" role="alert">{{ saveError }}</p>
        <p v-else class="mt-2 min-h-5 text-sm font-bold text-correct" role="status">{{ saveNote }}</p>
      </section>

      <div class="space-y-4">
        <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="teacher-classes">
          <div class="flex items-center justify-between"><h3 id="teacher-classes" class="font-display text-lg font-bold">Classes</h3><button class="min-h-[44px] px-1 text-sm font-bold text-pen" @click="emit('edit')">Change</button></div>
          <ul v-if="classes.length" class="flex flex-wrap gap-2"><li v-for="(entry, index) in classes" :key="index" class="rounded-xl bg-paper px-3 py-1.5 text-sm font-semibold">Class {{ entry.standard }} · {{ entry.subject }}{{ entry.batch ? ` · ${entry.batch}` : "" }}</li></ul>
          <p v-else class="text-sm text-ink/65">No classes yet. Without a class the teacher can't take attendance or upload notes.</p>
        </section>
        <section class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="teacher-work">
          <div class="flex items-center justify-between"><h3 id="teacher-work" class="font-display text-lg font-bold">Pay and lectures</h3><button class="min-h-[44px] px-1 text-sm font-bold text-pen" @click="emit('pay')">Pay teacher</button></div>
          <p class="font-bold">{{ payText }}</p>
          <p v-if="workError" class="mt-2 text-sm text-redmargin">{{ workError }}</p>
          <template v-else-if="work">
            <p class="mt-1 text-sm text-ink/70">{{ work.lectures }} lectures, {{ work.hours }} hours this month</p>
            <ul v-if="recentDays.length" class="mt-2 divide-y divide-ink/[0.07] text-sm"><li v-for="day in recentDays" :key="day.date" class="flex justify-between gap-3 py-2"><span>{{ dayLabel(day.date) }}</span><span class="text-ink/70">{{ day.lectures }} lecture{{ day.lectures === 1 ? "" : "s" }}{{ day.source === "MANUAL" ? ", typed in" : "" }}</span></li></ul>
          </template>
        </section>
        <section class="rounded-2xl bg-white p-4 text-sm ring-1 ring-ink/[0.07] sm:p-5">
          <dl class="space-y-1"><div v-if="teacher.subjects.length"><dt class="inline text-ink/65">Subjects: </dt><dd class="inline font-semibold">{{ teacher.subjects.join(", ") }}</dd></div><div v-if="teacher.qualification"><dt class="inline text-ink/65">Qualification: </dt><dd class="inline font-semibold">{{ teacher.qualification }}</dd></div><div v-if="teacher.joiningDate"><dt class="inline text-ink/65">Joining date: </dt><dd class="inline font-semibold">{{ shortDate(teacher.joiningDate) }}</dd></div></dl>
          <button v-if="teacher.status !== 'INACTIVE'" class="mt-3 min-h-[46px] w-full rounded-xl font-bold text-redmargin ring-1 ring-redmargin/30 hover:bg-redmargin/5" @click="emit('active', false)">Block this teacher's access</button>
          <button v-else class="mt-3 min-h-[46px] w-full rounded-xl bg-correct font-bold text-white" @click="emit('active', true)">Give access again</button>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.action {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  gap: 0.5rem;
  border-radius: 0.75rem;
  padding: 0 1rem;
  font-size: 0.875rem;
  font-weight: 700;
}
</style>
