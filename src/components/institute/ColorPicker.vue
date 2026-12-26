<script setup lang="ts">
import { computed } from "vue"
import { Check } from "lucide-vue-next"
import { BRAND_COLORS, readableColor } from "@/config/brand"

const color = defineModel<string>({ required: true })
const ownColor = computed(() => !BRAND_COLORS.some((item) => item.value === color.value))
</script>

<template>
  <fieldset>
    <legend class="field-label">Colour</legend>
    <div class="mt-1 flex flex-wrap gap-2.5">
      <button v-for="item in BRAND_COLORS" :key="item.value" type="button" class="grid h-11 w-11 place-items-center rounded-full text-white ring-offset-2" :class="color === item.value ? 'ring-2 ring-ink' : ''" :style="{ background: item.value }" :aria-label="item.name" :aria-pressed="color === item.value" @click="color = item.value"><Check v-if="color === item.value" class="h-5 w-5" aria-hidden="true" /></button>
      <label class="relative inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border-2 px-4 text-sm font-bold focus-within:ring-2 focus-within:ring-pen" :class="ownColor ? 'border-ink' : 'border-ink/15'"><span class="h-5 w-5 rounded-full" :style="{ background: ownColor ? color : 'conic-gradient(red,orange,green,blue,purple,red)' }" />Own colour<input type="color" :value="color" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="Own colour" @input="color = readableColor(($event.target as HTMLInputElement).value)" /></label>
    </div>
    <p v-if="ownColor" class="mt-2 text-xs text-ink/65">Light colours are made darker, so white text stays easy to read.</p>
  </fieldset>
</template>

<style scoped src="./form.css"></style>
