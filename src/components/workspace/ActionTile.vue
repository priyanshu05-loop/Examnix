<script setup lang="ts">
import type { Component } from "vue"

defineProps<{ label: string; hint?: string; icon: Component; href?: string; to?: string }>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <component
    :is="to ? 'RouterLink' : href ? 'a' : 'button'"
    :href="href"
    :to="to"
    class="flex min-h-[96px] flex-col items-center justify-center gap-2 rounded-2xl bg-white p-2 text-center ring-1 ring-ink/[0.07] transition-shadow hover:ring-pen/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pen sm:min-h-[116px] sm:p-3"
    @click="href || to ? undefined : emit('open')"
  >
    <component :is="icon" class="h-6 w-6 text-pen" aria-hidden="true" />
    <span class="text-[13px] font-bold leading-tight sm:text-sm">{{ label }}</span>
    <span v-if="hint" class="hidden text-xs leading-snug text-ink/60 sm:block">{{ hint }}</span>
  </component>
</template>
