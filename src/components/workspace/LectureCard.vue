<script setup lang="ts">
import { MapPin, UserRound } from "lucide-vue-next"
import { clock } from "@/components/institute/api"
import type { Lecture } from "./lectures"

defineProps<{ lecture: Lecture; clickable?: boolean; hideClass?: boolean; compact?: boolean }>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <article class="rounded-2xl bg-white p-3 ring-1 ring-ink/[0.07]" :class="lecture.status === 'CANCELLED' ? 'opacity-70' : ''">
    <component
      :is="clickable ? 'button' : 'div'"
      class="flex w-full gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-pen"
      :class="compact ? 'flex-col gap-1.5' : ''"
      @click="clickable ? emit('open') : undefined"
    >
      <span class="shrink-0 text-sm font-bold tabular-nums" :class="compact ? 'text-pen' : 'w-[4.75rem] rounded-xl bg-hlblue/60 px-2 py-2 text-center'">
        {{ clock(lecture.startTime) }}<template v-if="compact"> – {{ clock(lecture.endTime) }}</template><span v-else class="mt-0.5 block text-xs font-medium text-ink/65">to {{ clock(lecture.endTime) }}</span>
      </span>
      <span class="min-w-0 flex-1">
        <span class="block break-words font-bold" :class="lecture.status === 'CANCELLED' ? 'line-through' : ''">{{ lecture.subject }}</span>
        <span v-if="!hideClass" class="block text-sm text-ink/70">Class {{ lecture.standard }}<template v-if="lecture.batch"> · {{ lecture.batch }}</template></span>
        <span class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink/65">
          <span class="inline-flex items-center gap-1"><UserRound class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{{ lecture.teacherName || "No teacher yet" }}</span>
          <span v-if="lecture.room" class="inline-flex items-center gap-1"><MapPin class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{{ lecture.room }}</span>
        </span>
        <span v-if="lecture.status === 'CANCELLED'" class="mt-1.5 inline-block rounded-lg bg-hlpink px-2 py-0.5 text-xs font-bold">Cancelled{{ lecture.note ? `: ${lecture.note}` : "" }}</span>
        <span v-else-if="lecture.substitute" class="mt-1.5 inline-block rounded-lg bg-hlyellow px-2 py-0.5 text-xs font-bold">In place of {{ lecture.originalTeacherName || "the usual teacher" }}{{ lecture.note ? `: ${lecture.note}` : "" }}</span>
      </span>
    </component>
    <slot />
  </article>
</template>
