<script setup lang="ts">
import { computed } from "vue"
import { rupees } from "./api"

// One teacher's month: total hours, pay rate and total pay. Used by the teacher and by the owner/admin.
const props = defineProps<{
  hours: number; lectures: number; payType: string | null; payRate: number | null
  /** null = the pay rate is not set yet. */
  total: number | null
  paid: number; manualDays?: number
}>()

const UNIT: Record<string, string> = { MONTHLY: "per month", PER_LECTURE: "per lecture", PER_HOUR: "per hour" }
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

const left = computed(() => props.total === null ? null : Math.max(0, props.total - props.paid))
const sum = computed(() => {
  if (props.total === null || !props.payRate) return "Pay rate not set, so the total pay can't be worked out."
  if (props.payType === "MONTHLY") return "Fixed monthly salary. It does not change with the hours."
  const work = props.payType === "PER_HOUR" ? plural(props.hours, "hour") : plural(props.lectures, "lecture")
  return `${work} × ${rupees(props.payRate)} = ${rupees(props.total)}`
})
</script>

<template>
  <div class="rounded-2xl bg-paper p-3">
    <dl class="grid grid-cols-2 gap-2">
      <div class="rounded-xl bg-white p-3 ring-1 ring-ink/[0.07]">
        <dt class="text-xs font-semibold text-ink/65">Total hours</dt>
        <dd class="font-display text-2xl font-bold">{{ hours }} h</dd>
        <dd class="text-xs text-ink/65">{{ plural(lectures, "lecture") }}</dd>
      </div>
      <div class="rounded-xl bg-white p-3 ring-1 ring-ink/[0.07]">
        <dt class="text-xs font-semibold text-ink/65">Total pay</dt>
        <dd class="break-words font-display text-2xl font-bold text-pen">{{ total === null ? "—" : rupees(total) }}</dd>
        <dd class="text-xs text-ink/65">{{ payRate ? `${rupees(payRate)} ${UNIT[payType || ""] || ""}` : "No pay rate" }}</dd>
      </div>
    </dl>
    <p class="mt-2 px-1 text-sm">{{ sum }}<template v-if="manualDays"> ({{ plural(manualDays, "day") }} typed in)</template></p>
    <dl class="mt-2 flex flex-wrap gap-x-5 gap-y-1 border-t border-ink/10 px-1 pt-2 text-sm">
      <div><dt class="inline text-ink/65">Paid: </dt><dd class="inline font-bold text-correct">{{ rupees(paid) }}</dd></div>
      <div v-if="left !== null"><dt class="inline text-ink/65">Left to pay: </dt><dd class="inline font-bold" :class="left ? 'text-redmargin' : ''">{{ rupees(left) }}</dd></div>
    </dl>
  </div>
</template>
