<script setup lang="ts">
import type { Component } from "vue"
import type { Tone } from "./types"

// One big number. Clicking opens the page it belongs to.
defineProps<{ label: string; value: string | number | null; note?: string; icon: Component; tone: Tone; alert?: boolean; still?: boolean }>()
const emit = defineEmits<{ open: [] }>()
const TONES: Record<Tone, string> = { blue: "bg-hlblue", green: "bg-hlgreen", yellow: "bg-hlyellow", pink: "bg-hlpink" }
</script>

<template>
  <component
    :is="still ? 'div' : 'button'"
    class="flex min-w-0 flex-col rounded-2xl bg-white p-4 text-left ring-1 ring-ink/[0.07]"
    :class="still ? '' : 'transition-shadow hover:ring-pen/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pen'"
    @click="still ? undefined : emit('open')"
  >
    <span class="flex items-start justify-between gap-2">
      <span class="text-sm font-semibold text-ink/70">{{ label }}</span>
      <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl" :class="TONES[tone]"><component :is="icon" class="h-5 w-5" aria-hidden="true" /></span>
    </span>
    <span class="mt-1 truncate font-display text-2xl font-extrabold tabular-nums sm:text-3xl">{{ value ?? "—" }}</span>
    <span v-if="note" class="mt-0.5 text-xs" :class="alert ? 'font-bold text-redmargin' : 'text-ink/60'">{{ note }}</span>
  </component>
</template>
