<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue"
import { X } from "lucide-vue-next"

// A bottom sheet on phones and a centred dialog on larger screens.
const props = defineProps<{ open: boolean; title: string; subtitle?: string; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement | null>(null)

function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") emit("close")
}

watch(() => props.open, async (open) => {
  if (open) {
    document.addEventListener("keydown", onKey)
    document.body.style.overflow = "hidden"
    await nextTick()
    panel.value?.querySelector<HTMLElement>("input, select, textarea, button:not([data-close])")?.focus()
  } else {
    document.removeEventListener("keydown", onKey)
    document.body.style.overflow = ""
  }
})

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKey)
  document.body.style.overflow = ""
})
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="fixed inset-0 z-[90] flex items-end justify-center bg-ink/40 sm:items-center sm:p-6" @click.self="emit('close')">
        <div
          ref="panel"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          class="sheet-panel flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-paper text-ink shadow-2xl sm:rounded-3xl"
          :class="wide ? 'sm:max-w-3xl' : 'sm:max-w-xl'"
        >
          <header class="flex items-start justify-between gap-3 border-b border-ink/[0.07] bg-white px-5 py-4">
            <div class="min-w-0">
              <h2 class="font-display text-xl font-bold">{{ title }}</h2>
              <p v-if="subtitle" class="mt-0.5 text-sm text-ink/55">{{ subtitle }}</p>
            </div>
            <button data-close class="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink/60 hover:bg-ink/[0.06]" aria-label="Close" @click="emit('close')">
              <X class="h-5 w-5" />
            </button>
          </header>
          <div class="flex-1 overflow-y-auto px-5 py-5">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="border-t border-ink/[0.07] bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity 0.2s ease;
}
.sheet-enter-active .sheet-panel,
.sheet-leave-active .sheet-panel {
  transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
.sheet-enter-from .sheet-panel,
.sheet-leave-to .sheet-panel {
  transform: translateY(24px);
}
@media (prefers-reduced-motion: reduce) {
  .sheet-enter-active .sheet-panel,
  .sheet-leave-active .sheet-panel {
    transition: none;
  }
}
</style>
