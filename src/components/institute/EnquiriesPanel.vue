<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { MessageCircle, Phone, Plus, Search, TrendingUp, UserPlus, Users } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import PortalToast from "@/components/workspace/PortalToast.vue"
import StatCard from "@/components/workspace/StatCard.vue"
import { errorText, instituteApi, shortDate, whatsappLink } from "./api"
import { useToast } from "./useToast"
import { ENQUIRY_SOURCES, ENQUIRY_SOURCE_LABEL, ENQUIRY_STATUSES, ENQUIRY_STATUS_LABEL, isOpenEnquiry, type Enquiry, type EnquirySource, type EnquiryStatus } from "@/config/enquiries"

// People who asked about admission: who to call today, and who joined.
const props = defineProps<{ instituteId: string; instituteName: string; startAdd?: boolean }>()
const emit = defineEmits<{ started: []; makeStudent: [enquiryId: string]; openStudent: [studentId: string] }>()
type Data = { today: string; enquiries: Enquiry[]; summary: { thisMonth: number; joined: number; open: number } }

const CHIP: Record<EnquiryStatus, string> = { NEW: "bg-hlblue", CONTACTED: "bg-hlyellow", VISITED: "bg-hlyellow", JOINED: "bg-hlgreen", LOST: "bg-ink/10" }
const data = ref<Data | null>(null)
const loadError = ref("")
const filter = ref<"open" | "all" | EnquiryStatus>("open")
const search = ref("")
const notice = ref("")
const { toast, showToast } = useToast()

async function load() {
  const id = props.instituteId
  loadError.value = ""
  try {
    const result = await instituteApi<Data>(id, "/enquiries")
    if (id === props.instituteId) data.value = result
  } catch (reason) {
    if (id === props.instituteId) loadError.value = errorText(reason)
  }
}
watch(() => props.instituteId, () => { data.value = null; notice.value = ""; void load() }, { immediate: true })

const callToday = computed(() => (data.value?.enquiries ?? [])
  .filter((item) => isOpenEnquiry(item.status) && item.nextFollowUp && item.nextFollowUp <= data.value!.today)
  .sort((a, b) => a.nextFollowUp!.localeCompare(b.nextFollowUp!)))
const visible = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (data.value?.enquiries ?? []).filter((item) =>
    (filter.value === "all" || (filter.value === "open" ? isOpenEnquiry(item.status) : item.status === filter.value)) &&
    (!query || [item.name, item.parentName, item.phone, item.standard].some((value) => value?.toLowerCase().includes(query))))
})
const about = (item: Enquiry) => [item.standard ? `Class ${item.standard}` : "", item.subjects, ENQUIRY_SOURCE_LABEL[item.source]].filter(Boolean).join(" · ")
const message = (item: Enquiry) => `Hello ${item.parentName || item.name}, this is ${props.instituteName}. Thank you for asking about admission${item.standard ? ` in Class ${item.standard}` : ""}. When would you like to visit us?`

const formOpen = ref(false)
const editing = ref<Enquiry | null>(null)
const saving = ref(false)
const formError = ref("")
const emptyForm = () => ({ name: "", phone: "", parentName: "", standard: "", subjects: "", source: "WALK_IN" as EnquirySource, status: "NEW" as EnquiryStatus, nextFollowUp: "", notes: "" })
const form = ref(emptyForm())

function openForm(item: Enquiry | null = null) {
  editing.value = item
  form.value = item
    ? { name: item.name, phone: item.phone, parentName: item.parentName || "", standard: item.standard || "", subjects: item.subjects || "", source: item.source, status: item.status, nextFollowUp: item.nextFollowUp || "", notes: item.notes || "" }
    : emptyForm()
  formError.value = ""
  formOpen.value = true
}

async function save() {
  saving.value = true
  formError.value = ""
  try {
    const { status, ...fields } = form.value
    const result = await instituteApi<{ samePhone: string | null }>(props.instituteId, editing.value ? `/enquiries/${editing.value.id}` : "/enquiries", {
      method: editing.value ? "PATCH" : "POST", body: editing.value ? form.value : fields,
    })
    formOpen.value = false
    notice.value = result.samePhone ? `Saved. ${result.samePhone}` : ""
    showToast("Saved")
    await load()
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

watch(() => props.startAdd, (start) => {
  if (!start) return
  openForm()
  emit("started")
}, { immediate: true })
</script>

<template>
  <section class="mt-6" aria-labelledby="enquiries-heading">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="enquiries-heading" class="font-display text-2xl font-bold">Enquiries</h2>
      <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="openForm()"><Plus class="h-4 w-4" aria-hidden="true" />Add enquiry</button>
    </div>
    <p v-if="notice" class="mt-4 flex items-start justify-between gap-3 rounded-xl bg-hlyellow/50 p-3 text-sm" role="status">{{ notice }}<button class="shrink-0 font-bold text-pen" @click="notice = ''">OK</button></p>
    <div v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }} <button class="font-bold underline" @click="load">Try again</button></div>
    <div v-else-if="!data" class="mt-4 h-40 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
    <template v-else>
      <div class="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
        <StatCard label="This month" :value="data.summary.thisMonth" :icon="Phone" tone="blue" still />
        <StatCard label="Joined" :value="data.summary.joined" :icon="TrendingUp" tone="green" still />
        <StatCard label="Open" :value="data.summary.open" :icon="Users" tone="yellow" still />
      </div>

      <section v-if="callToday.length" class="mt-4 rounded-2xl bg-hlyellow/40 p-4" aria-labelledby="call-today">
        <h3 id="call-today" class="font-display text-lg font-bold">Call today ({{ callToday.length }})</h3>
        <ul class="mt-2 space-y-2">
          <li v-for="item in callToday" :key="item.id" class="flex flex-wrap items-center gap-2 rounded-xl bg-white p-3">
            <button class="min-h-[44px] min-w-0 flex-1 basis-48 text-left" @click="openForm(item)"><b class="block break-words">{{ item.name }}</b><small class="text-ink/65">{{ about(item) }}<span v-if="item.nextFollowUp! < data.today" class="font-bold text-redmargin"> · since {{ shortDate(item.nextFollowUp) }}</span></small></button>
            <a :href="`tel:${item.phone}`" class="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border-2 border-ink/10 px-4 text-sm font-bold sm:flex-none"><Phone class="h-4 w-4" aria-hidden="true" />Call</a>
            <a :href="whatsappLink(item.phone, message(item))" target="_blank" rel="noopener" class="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#1C7C3C] px-4 text-sm font-bold text-white sm:flex-none"><MessageCircle class="h-4 w-4" aria-hidden="true" />WhatsApp</a>
          </li>
        </ul>
      </section>

      <p v-if="!data.enquiries.length" class="mt-4 rounded-2xl bg-white p-8 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">Nobody added yet. When someone asks about admission, add their name and phone here so you never forget to call back.</p>
      <template v-else>
        <div class="mt-4 flex flex-wrap gap-2">
          <select v-model="filter" aria-label="Show" class="field !w-auto"><option value="open">Open</option><option value="all">All</option><option v-for="status in ENQUIRY_STATUSES" :key="status" :value="status">{{ ENQUIRY_STATUS_LABEL[status] }}</option></select>
          <label class="relative min-w-[180px] flex-1"><span class="sr-only">Search enquiries</span><Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/45" aria-hidden="true" /><input v-model="search" type="search" placeholder="Name, phone or class" class="field !pl-9" /></label>
        </div>
        <p v-if="!visible.length" class="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">No enquiries here.</p>
        <ul v-else class="mt-3 divide-y divide-ink/[0.07] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
          <li v-for="item in visible" :key="item.id" class="flex flex-wrap items-center gap-2 p-4">
            <button class="min-h-[44px] min-w-0 flex-1 basis-56 text-left" :aria-label="`Open enquiry of ${item.name}`" @click="openForm(item)">
              <span class="flex flex-wrap items-center gap-2"><b class="break-words">{{ item.name }}</b><span class="rounded-full px-2 py-0.5 text-xs font-bold" :class="CHIP[item.status]">{{ ENQUIRY_STATUS_LABEL[item.status] }}</span></span>
              <small class="block text-ink/65">{{ about(item) }}</small>
              <small class="block text-ink/65">{{ item.phone }} · {{ shortDate(item.createdAt) }}<template v-if="item.nextFollowUp"> · call on {{ shortDate(item.nextFollowUp) }}</template></small>
            </button>
            <button v-if="item.studentProfileId" class="min-h-[44px] rounded-xl px-4 text-sm font-bold text-pen" @click="emit('openStudent', item.studentProfileId)">Open student</button>
            <button v-else-if="item.status !== 'LOST'" class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 px-4 text-sm font-bold" @click="emit('makeStudent', item.id)"><UserPlus class="h-4 w-4" aria-hidden="true" />Make student</button>
          </li>
        </ul>
      </template>
    </template>

    <AppSheet :open="formOpen" :title="editing ? 'Enquiry' : 'Add enquiry'" @close="formOpen = false">
      <form id="enquiry-form" class="grid gap-4 sm:grid-cols-2" @submit.prevent="save">
        <label class="block"><span class="field-label">Student's name *</span><input v-model.trim="form.name" required maxlength="100" class="field" /></label>
        <label class="block"><span class="field-label">Phone *</span><input v-model.trim="form.phone" required type="tel" inputmode="tel" maxlength="20" class="field" /></label>
        <label class="block"><span class="field-label">Class</span><input v-model.trim="form.standard" maxlength="80" class="field" placeholder="10" /></label>
        <label class="block"><span class="field-label">Call again on</span><input v-model="form.nextFollowUp" type="date" class="field" /></label>
        <label v-if="editing" class="block sm:col-span-2"><span class="field-label">Status</span><select v-model="form.status" class="field"><option v-for="status in ENQUIRY_STATUSES" :key="status" :value="status">{{ ENQUIRY_STATUS_LABEL[status] }}</option></select></label>
        <label class="block"><span class="field-label">Parent's name</span><input v-model.trim="form.parentName" maxlength="100" class="field" /></label>
        <label class="block"><span class="field-label">Subjects</span><input v-model.trim="form.subjects" maxlength="200" class="field" placeholder="Physics, Maths" /></label>
        <label class="block sm:col-span-2"><span class="field-label">How did they come?</span><select v-model="form.source" class="field"><option v-for="source in ENQUIRY_SOURCES" :key="source" :value="source">{{ ENQUIRY_SOURCE_LABEL[source] }}</option></select></label>
        <label class="block sm:col-span-2"><span class="field-label">Notes</span><textarea v-model.trim="form.notes" rows="3" maxlength="1000" class="field py-2" /></label>
        <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin sm:col-span-2" role="alert">{{ formError }}</p>
      </form>
      <template #footer><button type="submit" form="enquiry-form" :disabled="saving" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">{{ saving ? "Saving…" : "Save" }}</button></template>
    </AppSheet>
    <PortalToast :message="toast" />
  </section>
</template>

<style scoped src="./form.css"></style>
