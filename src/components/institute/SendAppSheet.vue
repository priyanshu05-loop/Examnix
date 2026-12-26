<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Send } from "lucide-vue-next"
import PortalToast from "@/components/workspace/PortalToast.vue"
import AppSheet from "./AppSheet.vue"
import WhatsAppQueue, { type QueueRow } from "./WhatsAppQueue.vue"
import { errorText, instituteApi } from "./api"
import { appInvites, markAppSent, type SendKind } from "./sendApp"
import { useToast } from "./useToast"

// The owner sends the app to each teacher, parent and student, with that person's own link.
const props = defineProps<{ open: boolean; instituteId: string }>()
const emit = defineEmits<{ close: [] }>()

type Person = { id: string; name: string; to: string; phone: string | null; standard: string | null; batch: string | null; status: "NEW" | "SENT" | "OPENED"; sentAt: string | null }
const KINDS: { id: SendKind; label: string; about: string }[] = [
  { id: "teachers", label: "Teachers", about: "Each teacher gets their own link to join. Teachers who joined get the app link." },
  { id: "parents", label: "Parents", about: "Each parent gets a link to their own child's report. It opens in your app." },
  { id: "students", label: "Students", about: "Students get the app link and sign in with their student code. Codes are sent from the Students page." },
]
const kind = ref<SendKind>("teachers")
const rows = ref<Person[]>([])
const loading = ref(false)
const preparing = ref(false)
const error = ref("")
const standard = ref("")
const batch = ref("")
const onlyNew = ref(false)
const queue = ref<QueueRow[] | null>(null)
const { toast, showToast } = useToast()

const about = computed(() => KINDS.find((item) => item.id === kind.value)!.about)
const standards = computed(() => [...new Set(rows.value.map((row) => row.standard || ""))].filter(Boolean))
const batches = computed(() => [...new Set(rows.value.filter((row) => row.standard === standard.value).map((row) => row.batch || ""))].filter(Boolean))
const visible = computed(() => rows.value.filter((row) =>
  (!standard.value || row.standard === standard.value) && (!batch.value || row.batch === batch.value) && (!onlyNew.value || row.status === "NEW")))
const reachable = computed(() => visible.value.filter((row) => row.phone))
const place = (row: { standard: string | null; batch: string | null }) => row.standard ? `Class ${row.standard}${row.batch ? ` · ${row.batch}` : ""}` : ""
const statusText = (row: Person) => row.status === "NEW" ? "Not sent" : row.status === "SENT" ? "Sent" : kind.value === "teachers" ? "Joined" : "Opened"

let request = 0
async function load() {
  const current = ++request
  loading.value = true
  error.value = ""
  try {
    const { people } = await instituteApi<{ people: Person[] }>(props.instituteId, `/app-people?kind=${kind.value}`)
    if (current === request) rows.value = people
  } catch (reason) {
    if (current === request) error.value = errorText(reason)
  } finally {
    if (current === request) loading.value = false
  }
}
function choose(value: SendKind) {
  kind.value = value
  rows.value = []
  standard.value = ""
  batch.value = ""
  void load()
}
async function start() {
  preparing.value = true
  error.value = ""
  try {
    const invites = await appInvites(props.instituteId, kind.value, visible.value.map((row) => row.id))
    queue.value = invites.map((row) => ({ ...row, detail: [place(row), row.to === row.name ? "" : `to ${row.to}`, row.phone].filter(Boolean).join(" · ") }))
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    preparing.value = false
  }
}
function saveSent(id: string) {
  markAppSent(props.instituteId, kind.value, [id]).catch(() => showToast("Sent, but couldn't save the ✓."))
}
function back() {
  queue.value = null
  void load()
}

watch(() => props.open, (open) => {
  if (!open) return
  queue.value = null
  void load()
})
watch(standard, () => { batch.value = "" })
</script>

<template>
  <AppSheet :open="open" title="Send to people" :subtitle="queue ? 'WhatsApp opens with the message ready. Send it, come back, and tap for the next person.' : 'Send your app on WhatsApp, one tap per person'" wide @close="emit('close')">
    <WhatsAppQueue v-if="queue" :rows="queue" what="Messages" :no-phone-title="kind === 'parents' ? 'No parent phone saved' : 'No phone number saved'" :no-phone-hint="kind === 'teachers' ? 'Add the number in the teacher\'s details.' : 'Add the number in the student\'s details (More details).'" @sent="saveSent" @back="back" />
    <div v-else class="space-y-3">
      <div class="grid grid-cols-3 gap-1 rounded-xl bg-ink/[0.06] p-1" role="group" aria-label="Who gets the app">
        <button v-for="item in KINDS" :key="item.id" class="min-h-[44px] rounded-lg text-sm font-bold" :class="kind === item.id ? 'bg-white text-ink shadow-sm' : 'text-ink/65'" :aria-pressed="kind === item.id" @click="choose(item.id)">{{ item.label }}</button>
      </div>
      <p class="text-sm text-ink/70">{{ about }}</p>
      <p v-if="error" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }} <button v-if="!rows.length" class="ml-1 min-h-[44px] font-bold underline" @click="load">Try again</button></p>
      <div v-if="kind !== 'teachers'" class="grid grid-cols-2 gap-2">
        <select v-model="standard" aria-label="Class" class="field"><option value="">All classes</option><option v-for="item in standards" :key="item" :value="item">Class {{ item }}</option></select>
        <select v-model="batch" aria-label="Batch" class="field" :disabled="!batches.length"><option value="">All batches</option><option v-for="item in batches" :key="item" :value="item">{{ item }}</option></select>
      </div>
      <label class="flex min-h-[44px] items-center gap-3 text-sm font-semibold"><input v-model="onlyNew" type="checkbox" class="h-5 w-5 accent-pen" />Only people I haven't sent to</label>
      <button class="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C7C3C] text-base font-bold text-white disabled:opacity-50" :disabled="preparing || !reachable.length" @click="start"><Send class="h-5 w-5" aria-hidden="true" />{{ preparing ? "Preparing…" : `Start sending (${reachable.length})` }}</button>

      <div v-if="loading && !rows.length" class="h-32 animate-pulse rounded-2xl bg-white" aria-busy="true" />
      <p v-else-if="!visible.length && !error" class="rounded-2xl bg-white p-6 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">{{ rows.length ? "Nobody left here." : kind === "teachers" ? "No teachers yet. Add them on the Teachers page." : "No students yet. Add them on the Students page." }}</p>
      <ul v-else-if="visible.length" class="divide-y divide-ink/[0.06] rounded-2xl bg-white ring-1 ring-ink/[0.07]" aria-label="People">
        <li v-for="row in visible" :key="row.id" class="flex items-center gap-3 px-4 py-3">
          <span class="min-w-0 flex-1"><b class="block truncate">{{ row.name }}</b><small class="block text-ink/60">{{ [place(row), kind === "parents" ? row.to : ""].filter(Boolean).join(" · ") }}<span v-if="!row.phone" class="text-redmargin"> No phone number</span></small></span>
          <span class="rounded-full px-2.5 py-1 text-xs font-bold" :class="row.status === 'OPENED' ? 'bg-hlgreen/60' : row.status === 'SENT' ? 'bg-hlyellow/60' : 'bg-ink/[0.07]'">{{ statusText(row) }}</span>
        </li>
      </ul>
    </div>
    <PortalToast :message="toast" />
  </AppSheet>
</template>

<style scoped src="./form.css"></style>
