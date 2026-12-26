<script setup lang="ts">
import { ArrowLeft } from "lucide-vue-next"
import { appBrand, brandLogo } from "@/lib/brand"

// Top of the signed-out pages inside an institute's own app.
defineProps<{ back?: boolean }>()
</script>

<template>
  <header v-if="appBrand" class="px-5 pt-6 text-center">
    <RouterLink v-if="back" :to="{ path: '/', query: { choose: '1' } }" class="absolute left-3 top-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-ink/70"><ArrowLeft class="h-4 w-4" aria-hidden="true" />Back</RouterLink>
    <img v-if="brandLogo" :src="brandLogo" alt="" class="mx-auto h-24 w-24 rounded-3xl bg-white object-contain shadow-md ring-1 ring-ink/[0.06]" />
    <p class="mx-auto mt-3 max-w-md break-words font-display text-2xl font-extrabold leading-tight">{{ appBrand.name }}</p>
  </header>
</template>
