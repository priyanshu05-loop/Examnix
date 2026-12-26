<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue"
import { Download } from "lucide-vue-next"
import { appBrand } from "@/lib/brand"
import { isInstalled, isIos } from "@/lib/push"

// Puts the institute's app on this phone. Only useful inside /app/<slug>, in a browser.
const state = ref<"hidden" | "ready" | "iphone" | "menu" | "done">("hidden")

function look() {
  if (!appBrand || isInstalled()) state.value = "hidden"
  else if (state.value !== "done") state.value = window.__installPrompt ? "ready" : isIos() ? "iphone" : "menu"
}
const done = () => { state.value = "done" }

async function install() {
  const prompt = window.__installPrompt
  if (!prompt) return look()
  await prompt.prompt()
  const { outcome } = await prompt.userChoice
  // A browser lets each question be asked only once.
  window.__installPrompt = null
  state.value = outcome === "accepted" ? "done" : "menu"
}

onMounted(() => {
  look()
  window.addEventListener("installprompt-ready", look)
  window.addEventListener("appinstalled", done)
})
onBeforeUnmount(() => {
  window.removeEventListener("installprompt-ready", look)
  window.removeEventListener("appinstalled", done)
})
</script>

<template>
  <section v-if="state !== 'hidden' && appBrand" class="mt-5 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.08] print:hidden" aria-label="Install the app">
    <p v-if="state === 'done'" class="text-sm font-bold text-correct" role="status">Installed. Open {{ appBrand.appName }} from your home screen.</p>
    <button v-else-if="state === 'ready'" class="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-pen px-5 font-bold text-white" @click="install"><Download class="h-5 w-5" aria-hidden="true" />Install app</button>
    <template v-else-if="state === 'iphone'">
      <h2 class="font-bold">Install on iPhone</h2>
      <ol class="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-ink/75">
        <li>Open this page in Safari and tap the Share button.</li>
        <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      </ol>
    </template>
    <p v-else class="text-sm text-ink/75"><b class="text-ink">Install the app:</b> in Google Chrome, open the ⋮ menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>
  </section>
</template>
