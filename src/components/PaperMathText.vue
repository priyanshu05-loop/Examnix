<script setup lang="ts">
import { computed } from "vue"
import { renderMath } from "@/lib/math"
import { normalizePaperMath } from "@/lib/paperMath"

const props = defineProps<{ text: string }>()

const html = computed(() => renderMath(normalizePaperMath(props.text || "")))
</script>

<template><span class="math-text" v-html="html"></span></template>
