<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Check, Copy, ExternalLink, MessageCircle, RefreshCw, RotateCcw, Send } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import { errorText, instituteApi, whatsappLink } from "./api"

// Parent reports: write a remark per student and send each parent their child's live report link on WhatsApp.
const props = defineProps<{ open: boolean; instituteId: string; focusStudentId?: string | null }>()
const emit = defineEmits<{ close: [] }>()

type Row = {
  id: string; name: string; rollNumber: string | null; standard: string; batch: string | null
  parentName: string | null; parentPhone: string | null
  reportRemark: string | null; reportRemarkAt: string | null; reportRemarkBy: string | null
  link: { url: string; lastViewedAt: string | null; viewCount: number; lastSentAt: string | null } | null
}
type LinkRow = { studentId: string; name: string; rollNumber: string | null; standard: string; batch: string | null; parentName: string | null; parentPhone: string | null; url: string; message: string }

const rows = ref<Row[]>([])
const loading = ref(false)
const error = ref("")
const toast = ref("")
const standard = ref("")
const batch = ref("")
const editingRemark = ref<string | null>(null)
const remarkDraft = ref("")
const busy = ref(false)

// Send queue
const queue = ref<LinkRow[] | null>(null)
const sent = ref<Set<string>>(new Set())
const skipped = ref<Set<string>>(new Set())
const reachable = computed(() => queue.value?.filter((row) => row.parentPhone) ?? [])
const unreachable = computed(() => queue.value?.filter((row) => !row.parentPhone) ?? [])
const nextRow = computed(() => reachable.value.find((row) => !sent.value.has(row.studentId) && !skipped.value.has(row.studentId)) ?? null)

const standards = computed(() => [...new Set(rows.value.map((row) => row.standard))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
const batches = computed(() => [...new Set(rows.value.filter((row) => row.standard === standard.value).map((row) => row.batch || ""))].filter(Boolean).sort())
const visible = computed(() => rows.value.filter((row) =>
  (!props.focusStudentId || row.id === props.focusStudentId) &&
  (!standard.value || row.standard === standard.value) &&
  (!batch.value || (row.batch || "") === batch.value)))

let toastTimer: ReturnType<typeof setTimeout> | undefined
function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3000)
}

function ago(value: string | null): string {
  if (!value) return ""
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000)
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days}d ago`
}
function statusText(row: Row): string {
  if (!row.link) return "Not sent yet"
  if (row.link.lastViewedAt) return `Opened ${ago(row.link.lastViewedAt)} · ${row.link.viewCount} view${row.link.viewCount === 1 ? "" : "s"}`
  if (row.link.lastSentAt) return `Sent ${ago(row.link.lastSentAt)} · not opened yet`
  return "Link made, not sent"
}

async function load() {
  loading.value = true
  error.value = ""
  try {
    rows.value = (await instituteApi<{ students: Row[] }>(props.instituteId, "/parent-reports")).students
    if (props.focusStudentId) {
      const focus = rows.value.find((row) => row.id === props.focusStudentId)
      standard.value = focus?.standard || ""
      batch.value = ""
    } else if (!standard.value && standards.value.length === 1) {
      standard.value = standards.value[0]
    }
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

async function links(studentIds: string[], rotate = false): Promise<LinkRow[]> {
  const result = await instituteApi<{ links: LinkRow[] }>(props.instituteId, "/parent-reports/links", { method: "POST", body: { studentIds, rotate } })
  return result.links
}

async function startSending() {
  if (!visible.value.length) return
  busy.value = true
  try {
    queue.value = await links(visible.value.map((row) => row.id))
    sent.value = new Set()
    skipped.value = new Set()
    void load()
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    busy.value = false
  }
}

function send(row: LinkRow) {
  if (!row.parentPhone) return
  window.open(whatsappLink(row.parentPhone, row.message), "_blank", "noopener")
  const first = !sent.value.has(row.studentId)
  sent.value = new Set([...sent.value, row.studentId])
  if (first) {
    instituteApi(props.instituteId, "/parent-reports/sent", { method: "POST", body: { studentIds: [row.studentId] } })
      .catch(() => showToast("Sent, but couldn't save the ✓."))
  }
}

async function copyLink(row: Row) {
  try {
    const [link] = await links([row.id])
    await navigator.clipboard.writeText(link.url)
    showToast("Link copied")
    if (!row.link) void load()
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function openReport(row: Row) {
  // Open the tab first (inside the tap) so pop-up blockers allow it, then point it at the link.
  const tab = window.open("", "_blank")
  try {
    const [link] = await links([row.id])
    if (tab) tab.location.href = link.url
    else window.location.href = link.url
    if (!row.link) void load()
  } catch (reason) {
    tab?.close()
    showToast(errorText(reason))
  }
}

async function newLink(row: Row) {
  if (!window.confirm(`Make a new link for ${row.name}? The old link will stop working.`)) return
  try {
    await links([row.id], true)
    showToast("New link made. Send it to the parent again.")
    void load()
  } catch (reason) {
    showToast(errorText(reason))
  }
}

function editRemark(row: Row) {
  editingRemark.value = row.id
  remarkDraft.value = row.reportRemark || ""
}

async function saveRemark(row: Row) {
  busy.value = true
  try {
    const result = await instituteApi<{ remark: string | null }>(props.instituteId, `/parent-reports/${row.id}/remark`, { method: "PATCH", body: { remark: remarkDraft.value } })
    row.reportRemark = result.remark
    row.reportRemarkAt = result.remark ? new Date().toISOString() : null
    editingRemark.value = null
    showToast(result.remark ? "Remark saved" : "Remark removed")
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    busy.value = false
  }
}

watch(() => props.open, (open) => {
  if (open) {
    queue.value = null
    editingRemark.value = null
    void load()
  }
})
watch(standard, () => { if (!batches.value.includes(batch.value)) batch.value = "" })
</script>

<template>
  <AppSheet :open="open" :title="queue ? 'Send reports' : 'Parent reports'" :subtitle="queue ? `${sent.size} of ${reachable.length} sent` : 'Live report link for each parent: tests, attendance, fees and your remark'" wide @close="emit('close')">
    <!-- Send queue -->
    <div v-if="queue">
      <div class="h-2 overflow-hidden rounded-full bg-ink/[0.07]" role="progressbar" :aria-valuenow="sent.size" :aria-valuemax="reachable.length" aria-label="Reports sent">
        <div class="h-full rounded-full bg-[#1FA45C] transition-all" :style="{ width: `${reachable.length ? (sent.size / reachable.length) * 100 : 0}%` }" />
      </div>
      <div v-if="nextRow" class="mt-4 rounded-2xl border-2 border-[#1FA45C]/30 bg-[#1FA45C]/[0.05] p-4">
        <p class="truncate font-display text-xl font-bold">{{ nextRow.name }}</p>
        <p class="text-sm text-ink/60">Class {{ nextRow.standard }}{{ nextRow.batch ? ` · ${nextRow.batch}` : "" }} · to {{ nextRow.parentName || "Parent" }} · {{ nextRow.parentPhone }}</p>
        <p class="mt-3 break-words rounded-xl bg-white p-3 text-sm text-ink/75 ring-1 ring-ink/[0.06]">{{ nextRow.message }}</p>
        <button class="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1FA45C] text-base font-bold text-white" @click="send(nextRow)"><MessageCircle class="h-5 w-5" aria-hidden="true" />Send on WhatsApp</button>
        <button class="mt-2 w-full py-1 text-center text-sm font-bold text-ink/45 hover:underline" @click="skipped = new Set([...skipped, nextRow.studentId])">Skip for now</button>
      </div>
      <p v-else-if="reachable.length && sent.size === reachable.length" class="mt-4 rounded-xl bg-hlgreen/40 p-4 text-center font-display text-lg font-bold">All reports sent 🎉</p>
      <p v-else-if="reachable.length" class="mt-4 rounded-xl bg-hlyellow/50 p-3 text-center text-sm font-bold">{{ reachable.length - sent.size }} skipped. Tap the icon in the list below to send them.</p>
      <ul class="mt-4 divide-y divide-ink/[0.06]">
        <li v-for="row in reachable" :key="row.studentId" class="flex items-center gap-3 py-2">
          <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold" :class="sent.has(row.studentId) ? 'bg-[#1FA45C] text-white' : 'bg-ink/[0.07] text-ink/40'">
            <Check v-if="sent.has(row.studentId)" class="h-4 w-4" aria-hidden="true" /><template v-else>•</template>
          </span>
          <span class="min-w-0 flex-1"><b class="block truncate text-sm">{{ row.name }}</b><small class="text-ink/50">{{ row.parentName || "Parent" }}</small></span>
          <button class="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#1FA45C] hover:bg-[#1FA45C]/10" :aria-label="`Send report to parent of ${row.name}`" @click="send(row)">
            <RotateCcw v-if="sent.has(row.studentId)" class="h-4 w-4" aria-hidden="true" /><MessageCircle v-else class="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <div v-if="unreachable.length" class="mt-4 rounded-xl bg-redmargin/[0.05] p-3">
        <p class="text-sm font-bold">No parent phone saved</p>
        <p class="mt-1 text-sm text-ink/70">{{ unreachable.map((row) => row.name).join(", ") }}</p>
        <p class="mt-1 text-xs text-ink/50">Add the number in the student's details (More details), or copy their link from the list.</p>
      </div>
      <button class="mt-4 min-h-[48px] w-full rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="queue = null">Back to list</button>
    </div>

    <!-- List -->
    <div v-else class="space-y-3">
      <p v-if="error" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
      <div v-if="!focusStudentId" class="grid grid-cols-2 gap-2">
        <select v-model="standard" aria-label="Class" class="field"><option value="">All classes</option><option v-for="item in standards" :key="item" :value="item">Class {{ item }}</option></select>
        <select v-model="batch" aria-label="Batch" class="field" :disabled="!standard || !batches.length"><option value="">All batches</option><option v-for="item in batches" :key="item" :value="item">{{ item }}</option></select>
      </div>
      <button class="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1FA45C] text-base font-bold text-white disabled:opacity-50" :disabled="busy || !visible.length" @click="startSending">
        <Send class="h-5 w-5" aria-hidden="true" />{{ busy ? "Preparing…" : `Send reports (${visible.length})` }}
      </button>
      <p class="text-xs text-ink/50">Each parent gets one link that always shows the latest results, attendance and fees. It works for a year, or until you make a new one.</p>

      <div v-if="loading && !rows.length" class="h-32 animate-pulse rounded-2xl bg-white" aria-busy="true" />
      <p v-else-if="!visible.length" class="rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No active students here.</p>
      <ul v-else class="divide-y divide-ink/[0.06] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
        <li v-for="row in visible" :key="row.id" class="px-4 py-3">
          <div class="flex items-start gap-2">
            <span class="min-w-0 flex-1">
              <b class="block truncate">{{ row.name }}</b>
              <small class="block text-ink/50">Class {{ row.standard }}{{ row.batch ? ` · ${row.batch}` : "" }} · Roll {{ row.rollNumber || "—" }}<template v-if="!row.parentPhone"> · <span class="text-redmargin">no parent phone</span></template></small>
              <small class="block font-bold" :class="row.link?.lastViewedAt ? 'text-correct' : 'text-ink/45'">{{ statusText(row) }}</small>
            </span>
            <button class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Open ${row.name}'s report`" @click="openReport(row)"><ExternalLink class="h-4 w-4" /></button>
            <button class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Copy ${row.name}'s report link`" @click="copyLink(row)"><Copy class="h-4 w-4" /></button>
            <button v-if="row.link" class="grid h-9 w-9 place-items-center rounded-full text-ink/50 hover:bg-paper" :aria-label="`Make a new link for ${row.name}`" @click="newLink(row)"><RefreshCw class="h-4 w-4" /></button>
          </div>
          <div v-if="editingRemark === row.id" class="mt-2">
            <label class="block"><span class="sr-only">Remark for {{ row.name }}</span>
              <textarea v-model="remarkDraft" maxlength="300" rows="3" class="w-full rounded-xl border border-ink/15 bg-white p-3 text-sm focus:outline-2 focus:outline-pen" placeholder="e.g. Good progress in Maths. Needs to practise Physics numericals daily." />
            </label>
            <div class="mt-1 flex items-center gap-2">
              <small class="flex-1 text-ink/45">{{ remarkDraft.length }}/300</small>
              <button class="min-h-[40px] rounded-lg px-3 text-sm font-bold text-ink/55" @click="editingRemark = null">Cancel</button>
              <button class="min-h-[40px] rounded-lg bg-pen px-4 text-sm font-bold text-white disabled:opacity-50" :disabled="busy" @click="saveRemark(row)">Save remark</button>
            </div>
          </div>
          <button v-else class="mt-1.5 block w-full rounded-lg bg-paper px-3 py-2 text-left text-sm hover:bg-paper/70" @click="editRemark(row)">
            <span v-if="row.reportRemark">“{{ row.reportRemark }}” <small class="text-ink/45">· edit</small></span>
            <span v-else class="font-bold text-pen">+ Add teacher's remark</span>
          </button>
        </li>
      </ul>
    </div>

    <Transition name="toast">
      <p v-if="toast" class="fixed inset-x-4 bottom-24 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg sm:bottom-8" role="status">{{ toast }}</p>
    </Transition>
  </AppSheet>
</template>

<style scoped src="./form.css"></style>
