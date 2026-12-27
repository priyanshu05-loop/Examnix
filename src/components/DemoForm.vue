<script setup lang="ts">
import { ref } from "vue"
import { platformApiUrl } from "@/lib/platformApi"

// "Free demo" on the home page. The requests are read on the founder page (/admin).
const form = ref({ name: "", institute: "", phone: "", city: "" })
const state = ref<"idle" | "sending" | "sent">("idle")
const error = ref("")

async function send() {
  state.value = "sending"
  error.value = ""
  try {
    const response = await fetch(platformApiUrl("/api/platform/public/demo"), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form.value),
    })
    const result = await response.json().catch(() => ({})) as { error?: string }
    if (!response.ok) throw new Error(result.error || "Could not send this. Please try again.")
    state.value = "sent"
  } catch (reason) {
    error.value = reason instanceof TypeError ? "Could not send this. Check your internet and try again." : reason instanceof Error ? reason.message : String(reason)
    state.value = "idle"
  }
}
</script>

<template>
  <section id="demo" class="paper relative scroll-mt-24 border-t-2 border-ink/[0.07] py-16 lg:py-24" aria-labelledby="demo-title">
    <div class="mx-auto grid max-w-6xl items-center gap-10 px-5 lg:grid-cols-2">
      <div>
        <h2 id="demo-title" class="font-display text-3xl font-extrabold leading-[1.05] tracking-tight text-ink md:text-5xl">See Examnix with your own institute's name on it.</h2>
        <p class="mt-4 max-w-md text-[15px] leading-relaxed text-ink/70">Attendance, fees, tests and a parent report in one app for your coaching class. Leave your number and we will call you to show it. It is free.</p>
      </div>
      <p v-if="state === 'sent'" class="rounded-2xl bg-hlgreen/60 p-8 text-center font-display text-xl font-bold" role="status">Thank you, {{ form.name }}. We will call you on {{ form.phone }}.</p>
      <form v-else class="grid gap-4 rounded-2xl bg-white p-5 shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06] sm:p-7" @submit.prevent="send">
        <label class="block"><span class="field-label">Your name</span><input v-model.trim="form.name" required minlength="2" maxlength="100" autocomplete="name" class="field" /></label>
        <label class="block"><span class="field-label">Institute name</span><input v-model.trim="form.institute" required minlength="2" maxlength="100" autocomplete="organization" class="field" /></label>
        <label class="block"><span class="field-label">Mobile number</span><input v-model.trim="form.phone" required type="tel" inputmode="tel" maxlength="16" autocomplete="tel" class="field" /></label>
        <label class="block"><span class="field-label">City</span><input v-model.trim="form.city" required minlength="2" maxlength="100" autocomplete="address-level2" class="field" /></label>
        <p v-if="error" class="rounded-xl border border-redmargin/30 p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
        <button :disabled="state === 'sending'" class="min-h-[52px] rounded-xl bg-pen px-5 font-bold text-white hover:bg-pen/90 disabled:opacity-50">{{ state === "sending" ? "Sending…" : "Get a free demo" }}</button>
        <p class="text-xs text-ink/60">We use your number only to call you about this demo.</p>
      </form>
    </div>
  </section>
</template>

<style scoped src="./institute/form.css"></style>
