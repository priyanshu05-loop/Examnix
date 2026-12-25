<script setup lang="ts">
import type { Component } from "vue"

// Pill tabs on larger screens; a fixed bottom bar on phones, where owners and teachers mostly work.
defineProps<{ tabs: { id: string; label: string; short?: string; icon: Component }[] }>()
const active = defineModel<string>({ required: true })
</script>

<template>
  <nav aria-label="Institute sections">
    <div class="mt-6 hidden gap-1 rounded-2xl bg-white p-1.5 shadow-sm ring-1 ring-ink/[0.07] sm:inline-flex">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        class="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold transition-colors"
        :class="active === tab.id ? 'bg-pen text-white' : 'text-ink/60 hover:bg-paper hover:text-ink'"
        :aria-current="active === tab.id ? 'page' : undefined"
        @click="active = tab.id"
      >
        <component :is="tab.icon" class="h-4 w-4" aria-hidden="true" />{{ tab.label }}
      </button>
    </div>
    <div class="fixed inset-x-0 bottom-0 z-[80] border-t border-ink/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
      <div class="mx-auto flex max-w-md">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 text-[11px] font-bold"
          :class="active === tab.id ? 'text-pen' : 'text-ink/50'"
          :aria-current="active === tab.id ? 'page' : undefined"
          @click="active = tab.id"
        >
          <span class="grid h-7 w-12 place-items-center rounded-full transition-colors" :class="active === tab.id ? 'bg-pen/10' : ''">
            <component :is="tab.icon" class="h-5 w-5" aria-hidden="true" />
          </span>
          {{ tab.short || tab.label }}
        </button>
      </div>
    </div>
  </nav>
</template>
