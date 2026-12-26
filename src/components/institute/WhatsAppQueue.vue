<script setup lang="ts">
import { computed, ref } from "vue"
import { Check, MessageCircle, RotateCcw } from "lucide-vue-next"
import { whatsappLink } from "./api"

// One tap per person: WhatsApp opens with the message ready, and the next name is waiting when the sender comes back.
export type QueueRow = { id: string; name: string; to: string; detail: string; phone: string | null; message: string }
const props = defineProps<{ rows: QueueRow[]; what: string; noPhoneTitle: string; noPhoneHint: string }>()
const emit = defineEmits<{ sent: [id: string]; back: [] }>()

const sent = ref<Set<string>>(new Set())
const skipped = ref<Set<string>>(new Set())
const reachable = computed(() => props.rows.filter((row) => row.phone))
const unreachable = computed(() => props.rows.filter((row) => !row.phone))
const nextRow = computed(() => reachable.value.find((row) => !sent.value.has(row.id) && !skipped.value.has(row.id)) ?? null)

function send(row: QueueRow) {
  if (!row.phone) return
  window.open(whatsappLink(row.phone, row.message), "_blank", "noopener")
  if (sent.value.has(row.id)) return
  sent.value = new Set([...sent.value, row.id])
  emit("sent", row.id)
}
</script>

<template>
  <div>
    <p class="mb-2 text-sm font-semibold text-ink/65" role="status">{{ sent.size }} of {{ reachable.length }} sent</p>
    <div class="h-2 overflow-hidden rounded-full bg-ink/[0.07]" role="progressbar" :aria-valuenow="sent.size" :aria-valuemax="reachable.length" :aria-label="`${what} sent`">
      <div class="h-full rounded-full bg-[#1FA45C] transition-all" :style="{ width: `${reachable.length ? (sent.size / reachable.length) * 100 : 0}%` }" />
    </div>
    <div v-if="nextRow" class="mt-4 rounded-2xl border-2 border-[#1FA45C]/30 bg-[#1FA45C]/[0.05] p-4">
      <p class="truncate font-display text-xl font-bold">{{ nextRow.name }}</p>
      <p class="text-sm text-ink/60">{{ nextRow.detail }}</p>
      <p class="mt-3 whitespace-pre-line break-words rounded-xl bg-white p-3 text-sm text-ink/75 ring-1 ring-ink/[0.06]">{{ nextRow.message }}</p>
      <button class="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C7C3C] text-base font-bold text-white" @click="send(nextRow)"><MessageCircle class="h-5 w-5" aria-hidden="true" />Send on WhatsApp</button>
      <button class="mt-2 min-h-[44px] w-full text-center text-sm font-bold text-ink/60 hover:underline" @click="skipped = new Set([...skipped, nextRow.id])">Skip for now</button>
    </div>
    <p v-else-if="reachable.length && sent.size === reachable.length" class="mt-4 rounded-xl bg-hlgreen/40 p-4 text-center font-display text-lg font-bold">All {{ what.toLowerCase() }} sent 🎉</p>
    <p v-else-if="reachable.length" class="mt-4 rounded-xl bg-hlyellow/50 p-3 text-center text-sm font-bold">{{ reachable.length - sent.size }} skipped. Tap the icon in the list below to send them.</p>
    <ul class="mt-4 divide-y divide-ink/[0.06]">
      <li v-for="row in reachable" :key="row.id" class="flex items-center gap-3 py-2">
        <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold" :class="sent.has(row.id) ? 'bg-[#1FA45C] text-white' : 'bg-ink/[0.07] text-ink/40'">
          <Check v-if="sent.has(row.id)" class="h-4 w-4" aria-hidden="true" /><template v-else>•</template>
        </span>
        <span class="min-w-0 flex-1"><b class="block truncate text-sm">{{ row.name }}</b><small v-if="row.to !== row.name" class="text-ink/50">{{ row.to }}</small></span>
        <button class="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#1C7C3C] hover:bg-[#1FA45C]/10" :aria-label="`Send to ${row.to === row.name ? row.name : `${row.to}, for ${row.name}`}`" @click="send(row)">
          <RotateCcw v-if="sent.has(row.id)" class="h-4 w-4" aria-hidden="true" /><MessageCircle v-else class="h-4 w-4" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <div v-if="unreachable.length" class="mt-4 rounded-xl bg-redmargin/[0.05] p-3">
      <p class="text-sm font-bold">{{ noPhoneTitle }}</p>
      <p class="mt-1 text-sm text-ink/70">{{ unreachable.map((row) => row.name).join(", ") }}</p>
      <p class="mt-1 text-xs text-ink/60">{{ noPhoneHint }}</p>
    </div>
    <button class="mt-4 min-h-[48px] w-full rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="emit('back')">Back to list</button>
  </div>
</template>
