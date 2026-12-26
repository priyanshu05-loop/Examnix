<script setup lang="ts">
defineProps<{ message: string }>()
</script>

<template>
  <Transition name="toast">
    <p v-if="message" class="fixed inset-x-4 bottom-24 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg lg:bottom-8" role="status">{{ message }}</p>
  </Transition>
</template>

<style scoped src="../institute/form.css"></style>
