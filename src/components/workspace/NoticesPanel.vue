<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Megaphone, Pencil, Pin, Trash2 } from "lucide-vue-next"
import AppSheet from "@/components/institute/AppSheet.vue"
import PortalToast from "./PortalToast.vue"
import { portalGet, portalPath } from "./lectures"
import { errorText, instituteApi, shortDate } from "@/components/institute/api"
import { useToast } from "@/components/institute/useToast"

// Owners and admins post notices here; teachers and students read the ones meant for them.
const props = defineProps<{ instituteId: string | null; startAdd?: boolean }>()
const emit = defineEmits<{ started: [] }>()

type Audience = "ALL" | "TEACHERS" | "STUDENTS"
type Notice = {
  id: string; title: string; body: string; audience: Audience; standard: string | null; batch: string | null
  pinned: boolean; expiresOn: string | null; expired: boolean; createdByName: string; createdAt: string; pushedAt?: string | null; pushedCount?: number | null
}
const AUDIENCE: Record<Audience, string> = { ALL: "Everyone", TEACHERS: "Teachers", STUDENTS: "Students" }

const notices = ref<Notice[]>([])
const canManage = ref(false)
const loading = ref(false)
const loadError = ref("")
const { toast, showToast } = useToast()
const classes = ref<{ standard: string; batches: string[] }[]>([])

async function load() {
  loading.value = true
  loadError.value = ""
  try {
    const data = await portalGet<{ notices: Notice[]; canManage?: boolean }>(portalPath(props.instituteId, "notices"))
    notices.value = data.notices
    canManage.value = Boolean(data.canManage)
  } catch (reason) {
    loadError.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

const formOpen = ref(false)
const editing = ref<Notice | null>(null)
const saving = ref(false)
const formError = ref("")
const notify = ref(true)
const reach = ref<number | null>(null)
const form = ref({ title: "", body: "", audience: "ALL" as Audience, standard: "", batch: "", pinned: false, expiresOn: "" })
const batches = computed(() => classes.value.find((item) => item.standard === form.value.standard)?.batches.filter(Boolean) || [])

async function openForm(notice: Notice | null = null) {
  editing.value = notice
  form.value = notice
    ? { title: notice.title, body: notice.body, audience: notice.audience, standard: notice.standard || "", batch: notice.batch || "", pinned: notice.pinned, expiresOn: notice.expiresOn || "" }
    : { title: "", body: "", audience: "ALL", standard: "", batch: "", pinned: false, expiresOn: "" }
  formError.value = ""
  // Editing a small mistake should not make every phone ring again.
  notify.value = !notice
  formOpen.value = true
  if (!classes.value.length && props.instituteId) {
    try {
      classes.value = (await instituteApi<{ classes: typeof classes.value }>(props.instituteId, "/attendance/options")).classes
    } catch {
      // Without the class list a notice can still go to everyone.
    }
  }
}

// How many phones and computers would get it, for the audience chosen in the form.
watch([formOpen, () => form.value.audience, () => form.value.standard, () => form.value.batch], async ([open, audience, standard, batch], _old, onCleanup) => {
  if (!open || !props.instituteId) return
  let stale = false
  onCleanup(() => { stale = true })
  reach.value = null
  try {
    const { devices } = await instituteApi<{ devices: number }>(props.instituteId, `/notices/reach?${new URLSearchParams({ audience, standard, batch })}`)
    if (!stale) reach.value = devices
  } catch {
    // Only the number is missing; the notice can still be posted.
  }
})
const devicesText = (count: number) => `${count} device${count === 1 ? "" : "s"}`

async function save() {
  if (!props.instituteId) return
  saving.value = true
  formError.value = ""
  try {
    const { devices } = await instituteApi<{ devices: number | null }>(props.instituteId, editing.value ? `/notices/${editing.value.id}` : "/notices", { method: editing.value ? "PATCH" : "POST", body: { ...form.value, notify: notify.value } })
    formOpen.value = false
    showToast(`${editing.value ? "Notice updated." : "Notice posted."}${devices ? ` Sent to ${devicesText(devices)}.` : ""}`)
    await load()
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function remove(notice: Notice) {
  if (!props.instituteId || !window.confirm(`Delete the notice "${notice.title}"? Nobody will see it any more.`)) return
  try {
    await instituteApi(props.instituteId, `/notices/${notice.id}`, { method: "DELETE", body: {} })
    showToast("Notice deleted.")
    await load()
  } catch (reason) {
    showToast(errorText(reason))
  }
}

function target(notice: Notice): string {
  return `${AUDIENCE[notice.audience]}${notice.standard ? ` · Class ${notice.standard}${notice.batch ? ` ${notice.batch}` : ""}` : ""}`
}

watch(() => props.instituteId, () => {
  classes.value = []
  void load()
}, { immediate: true })
watch(() => props.startAdd, (start) => {
  if (!start) return
  void openForm()
  emit("started")
}, { immediate: true })
</script>

<template>
  <section class="mt-6" aria-labelledby="notices-heading">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="notices-heading" class="font-display text-2xl font-bold">Notices</h2>
      <button v-if="canManage" class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="openForm()"><Megaphone class="h-4 w-4" aria-hidden="true" />Post notice</button>
    </div>

    <p v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }}</p>
    <div v-else-if="loading && !notices.length" class="mt-4 space-y-3" aria-busy="true"><div v-for="n in 3" :key="n" class="h-24 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" /></div>
    <div v-else-if="!notices.length" class="mt-4 rounded-2xl bg-white p-8 text-center ring-1 ring-ink/[0.07]">
      <p class="font-display text-xl font-bold">No notices yet</p>
      <p class="mx-auto mt-1 max-w-md text-sm text-ink/65">{{ canManage ? "Post holidays, test dates or fee reminders. Teachers and students see them on their home page." : "Holidays, test dates and other news from your institute will show here." }}</p>
    </div>
    <ul v-else class="mt-4 space-y-3">
      <li v-for="notice in notices" :key="notice.id" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" :class="notice.expired ? 'opacity-65' : ''">
        <div class="flex items-start gap-3">
          <div class="min-w-0 flex-1">
            <h3 class="flex items-start gap-1.5 text-lg font-bold leading-snug"><Pin v-if="notice.pinned" class="mt-1 h-4 w-4 shrink-0 text-pen" aria-label="Pinned" /><span class="min-w-0 break-words">{{ notice.title }}</span></h3>
            <p class="mt-1 max-w-[70ch] whitespace-pre-line break-words text-[15px] leading-relaxed text-ink/80">{{ notice.body }}</p>
            <p class="mt-2 text-xs text-ink/60">{{ shortDate(notice.createdAt) }} · {{ notice.createdByName }}<template v-if="canManage"> · For {{ target(notice) }}<template v-if="notice.expiresOn"> · {{ notice.expired ? "Ended" : "Until" }} {{ shortDate(notice.expiresOn) }}</template><template v-if="notice.pushedCount"> · Sent to {{ devicesText(notice.pushedCount) }}</template></template></p>
          </div>
          <div v-if="canManage" class="flex shrink-0">
            <button class="grid h-11 w-11 place-items-center rounded-xl text-ink/60 hover:bg-paper hover:text-pen" :aria-label="`Edit ${notice.title}`" @click="openForm(notice)"><Pencil class="h-4 w-4" /></button>
            <button class="grid h-11 w-11 place-items-center rounded-xl text-ink/60 hover:bg-redmargin/10 hover:text-redmargin" :aria-label="`Delete ${notice.title}`" @click="remove(notice)"><Trash2 class="h-4 w-4" /></button>
          </div>
        </div>
      </li>
    </ul>

    <AppSheet :open="formOpen" :title="editing ? 'Edit notice' : 'Post notice'" subtitle="Shown inside the Examnix portals and on the parent report page." @close="formOpen = false">
      <form id="notice-form" class="space-y-4" @submit.prevent="save">
        <label class="block"><span class="field-label">Title *</span><input v-model.trim="form.title" required maxlength="120" class="field" placeholder="e.g. Holiday on Monday" /></label>
        <label class="block"><span class="field-label">Message *</span><textarea v-model.trim="form.body" required maxlength="3000" rows="5" class="field py-3" /></label>
        <fieldset>
          <legend class="field-label">Who should see it?</legend>
          <div class="grid grid-cols-3 gap-1 rounded-xl bg-white p-1 ring-1 ring-ink/[0.1]">
            <label v-for="(label, value) in AUDIENCE" :key="value" class="cursor-pointer"><input v-model="form.audience" type="radio" name="audience" :value="value" class="peer sr-only" /><span class="grid min-h-[44px] place-items-center rounded-lg text-sm font-bold text-ink/65 peer-checked:bg-pen peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-pen">{{ label }}</span></label>
          </div>
        </fieldset>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block"><span class="field-label">Class</span><select v-model="form.standard" class="field" @change="form.batch = ''"><option value="">All classes</option><option v-if="form.standard && !classes.some((item) => item.standard === form.standard)" :value="form.standard">Class {{ form.standard }}</option><option v-for="item in classes" :key="item.standard" :value="item.standard">Class {{ item.standard }}</option></select></label>
          <label class="block"><span class="field-label">Batch</span><select v-model="form.batch" class="field" :disabled="!form.standard"><option value="">All batches</option><option v-if="form.batch && !batches.includes(form.batch)" :value="form.batch">{{ form.batch }}</option><option v-for="batch in batches" :key="batch" :value="batch">{{ batch }}</option></select></label>
          <label class="block"><span class="field-label">Show until</span><input v-model="form.expiresOn" type="date" class="field" /></label>
          <label class="flex min-h-[46px] items-center gap-3 self-end text-sm font-bold"><input v-model="form.pinned" type="checkbox" class="h-5 w-5 accent-[#3D5BD9]" />Keep at the top</label>
        </div>
        <label class="flex items-start gap-3 rounded-xl bg-white p-4 ring-1 ring-ink/[0.1]">
          <input v-model="notify" type="checkbox" class="mt-0.5 h-5 w-5 shrink-0 accent-[#3D5BD9]" />
          <span class="min-w-0"><b class="block text-sm">{{ editing ? "Send the phone notification again" : "Send a phone notification" }}</b><span class="block text-sm text-ink/65" aria-live="polite">{{ reach === null ? "Pops up for everyone who turned notifications on." : reach ? `Will pop up on ${devicesText(reach)}.` : "Nobody in this group has turned notifications on yet. They can do it on their home page; parents on the report link." }}</span></span>
        </label>
        <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>
      </form>
      <template #footer><button type="submit" form="notice-form" :disabled="saving" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">{{ saving ? "Saving…" : editing ? "Save changes" : "Post notice" }}</button></template>
    </AppSheet>
    <PortalToast :message="toast" />
  </section>
</template>

<style scoped src="../institute/form.css"></style>
