<script setup lang="ts">
import { computed } from "vue"
import { StickyNote } from "lucide-vue-next"
import { dayLabel } from "@/components/institute/api"
import { FESTIVAL_YEARS, festivalsBetween, festivalsOn } from "@/config/festivals"

// One month: festivals, how many lectures each day has, and which days have a note.
const props = defineProps<{ month: string; days: string[]; today: string; counts: Map<string, number>; notes: Map<string, string> }>()
const emit = defineEmits<{ open: [day: string] }>()

const cells = computed(() => props.days.map((date) => {
  const festivals = festivalsOn(date)
  const lectures = props.counts.get(date) || 0
  const note = props.notes.has(date)
  return {
    date, festivals, lectures, note,
    inMonth: date.startsWith(props.month),
    holiday: festivals.some((item) => item.holiday),
    label: [dayLabel(date), ...festivals.map((item) => item.name), `${lectures} lecture${lectures === 1 ? "" : "s"}`, ...(note ? ["has a note"] : [])].join(", "),
  }
}))
const monthFestivals = computed(() => festivalsBetween(`${props.month}-01`, `${props.month}-31`))
const known = computed(() => FESTIVAL_YEARS.includes(Number(props.month.slice(0, 4))))
</script>

<template>
  <div>
    <div class="grid grid-cols-7 gap-1 text-center text-xs font-bold text-ink/65" aria-hidden="true"><span v-for="name in ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']" :key="name" class="py-1">{{ name }}</span></div>
    <div class="grid grid-cols-7 gap-1">
      <button
        v-for="cell in cells" :key="cell.date" type="button" :aria-label="cell.label" :aria-current="cell.date === today ? 'date' : undefined"
        class="flex min-h-[58px] min-w-0 flex-col items-center gap-1 rounded-xl p-1.5 text-left hover:ring-2 hover:ring-pen/50 focus-visible:outline-2 focus-visible:outline-pen md:min-h-[104px] md:items-stretch md:p-2"
        :class="[cell.holiday ? 'bg-hlpink/60' : cell.festivals.length ? 'bg-hlyellow/60' : 'bg-white', cell.date === today ? 'ring-2 ring-pen' : 'ring-1 ring-ink/[0.07]', cell.inMonth ? '' : 'opacity-45']"
        @click="emit('open', cell.date)"
      >
        <span class="flex items-center justify-center gap-1 text-base font-bold tabular-nums md:justify-between">{{ Number(cell.date.slice(8)) }}<StickyNote v-if="cell.note" class="h-3.5 w-3.5 shrink-0 text-pen" aria-hidden="true" /></span>
        <span v-for="item in cell.festivals.slice(0, 2)" :key="item.name" class="hidden break-words text-xs font-bold leading-tight md:line-clamp-2">{{ item.name }}</span>
        <span v-if="cell.festivals.length > 2" class="hidden text-xs md:block">+{{ cell.festivals.length - 2 }} more</span>
        <span v-if="cell.lectures" class="text-xs leading-none text-ink/70 tabular-nums md:mt-auto">{{ cell.lectures }}<span class="hidden md:inline"> lecture{{ cell.lectures === 1 ? "" : "s" }}</span></span>
      </button>
    </div>
    <p class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink/70">
      <span class="inline-flex items-center gap-1.5"><span class="h-3 w-3 rounded bg-hlpink" />Public holiday</span>
      <span class="inline-flex items-center gap-1.5"><span class="h-3 w-3 rounded bg-hlyellow" />Festival</span>
      <span class="md:hidden">Small number = lectures</span>
    </p>
    <p v-if="!known" class="mt-3 rounded-2xl bg-white p-4 text-sm text-ink/70 ring-1 ring-ink/[0.07]">Festival dates are available for {{ FESTIVAL_YEARS.join(", ") }} only.</p>
    <ul v-else-if="monthFestivals.length" class="mt-3 divide-y divide-ink/[0.07] rounded-2xl bg-white ring-1 ring-ink/[0.07]" aria-label="Festivals this month">
      <li v-for="item in monthFestivals" :key="item.date + item.name" class="flex gap-3 px-4 py-2.5 text-sm">
        <span class="w-24 shrink-0 text-ink/70">{{ dayLabel(item.date) }}</span>
        <span class="min-w-0"><b>{{ item.name }}</b><span v-if="item.moon" class="block text-xs text-ink/65">Depends on the moon; may change by a day</span></span>
      </li>
    </ul>
  </div>
</template>
