<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { Bell, BellRing } from "lucide-vue-next"
import { brand } from "@/lib/brand"
import { pushState, turnPushOff, turnPushOn, type PushOwner, type PushState } from "@/lib/push"

// One tap to get notices as a popup on this phone or computer.
const appName = computed(() => brand.value?.appName ?? "Examnix")
const props = defineProps<{ owner: PushOwner; about: string }>()

const LATER = `examnix-push-later-${props.owner.kind}`
const state = ref<PushState>("hidden")
const small = ref(false)
const busy = ref(false)
const error = ref("")

onMounted(async () => {
  try { small.value = localStorage.getItem(LATER) === "1" } catch { /* private mode */ }
  try { state.value = await pushState(props.owner) } catch { /* the page works without it */ }
})

function later() {
  small.value = true
  try { localStorage.setItem(LATER, "1") } catch { /* private mode */ }
}
async function run(action: () => Promise<PushState>) {
  busy.value = true
  error.value = ""
  try {
    state.value = await action()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}
const turnOn = () => run(() => turnPushOn(props.owner))
const turnOff = () => run(async () => { await turnPushOff(props.owner); return "off" })
</script>

<template>
  <div v-if="state !== 'hidden'" class="mt-6 print:hidden">
    <p v-if="state === 'on'" class="flex flex-wrap items-center gap-x-2 text-sm text-ink/70" role="status">
      <BellRing class="h-4 w-4 shrink-0 text-correct" aria-hidden="true" />Notifications are on for this device.
      <button class="min-h-[44px] px-1 font-bold text-pen" :disabled="busy" @click="turnOff">Turn off</button>
    </p>
    <button v-else-if="small" class="inline-flex min-h-[44px] items-center gap-2 text-sm font-bold text-pen" @click="small = false"><Bell class="h-4 w-4" aria-hidden="true" />Get notices on this device</button>
    <section v-else class="flex flex-col gap-4 rounded-2xl bg-hlblue p-4 sm:flex-row sm:items-center sm:p-5" aria-label="Notifications">
      <span class="hidden h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-pen sm:grid"><Bell class="h-5 w-5" aria-hidden="true" /></span>
      <div class="min-w-0 flex-1">
        <h2 class="font-display text-lg font-bold leading-snug">Get notices on this device</h2>
        <p v-if="state === 'off'" class="mt-0.5 text-sm text-ink/75">{{ about }} Free, and it works even when the app is closed.</p>
        <template v-else-if="state === 'install'">
          <p class="mt-0.5 text-sm text-ink/75">On iPhone and iPad, add {{ appName }} to your Home Screen first:</p>
          <ol class="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-ink/75">
            <li>Open this page in Safari and tap the Share button.</li>
            <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
            <li>Open {{ appName }} from the new icon{{ owner.kind === "parent" ? "" : ", sign in" }} and turn notifications on here.</li>
          </ol>
        </template>
        <p v-else-if="state === 'blocked'" class="mt-0.5 text-sm text-ink/75">Notifications are blocked for {{ appName }} in this browser. Tap the icon beside the web address, open Permissions or Site settings, allow Notifications, then refresh this page.</p>
        <p v-else class="mt-0.5 text-sm text-ink/75">This browser can't show notifications. Open this page in Google Chrome instead.</p>
        <p v-if="error" class="mt-2 text-sm font-semibold text-redmargin" role="alert">{{ error }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <button v-if="state === 'off'" class="min-h-[48px] flex-1 rounded-xl bg-pen px-5 text-sm font-bold text-white disabled:opacity-60 sm:flex-none" :disabled="busy" @click="turnOn">{{ busy ? "Turning on…" : "Turn on" }}</button>
        <button class="min-h-[48px] px-3 text-sm font-bold text-ink/70" @click="later">Not now</button>
      </div>
    </section>
  </div>
</template>
