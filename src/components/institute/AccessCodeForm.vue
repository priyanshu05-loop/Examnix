<script setup lang="ts">
import { ref } from "vue"
import { errorText } from "./api"
import { platformApiUrl } from "@/lib/platformApi"
import { refreshSession } from "@/lib/useSession"

// A new owner's last step: the access code Examnix gave them. Asked only once.
export type JoinedMembership = { role: string; institute: { id: string } }
const emit = defineEmits<{ joined: [memberships: JoinedMembership[]] }>()
const code = ref("")
const busy = ref(false)
const error = ref("")

async function submit() {
  busy.value = true
  error.value = ""
  try {
    const response = await fetch(platformApiUrl("/api/platform/auth/access-code"), {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code.value }),
    })
    const result = await response.json().catch(() => ({})) as { error?: string; memberships?: JoinedMembership[] }
    if (!response.ok) throw new Error(result.error || "Could not check the code. Please try again.")
    await refreshSession()
    emit("joined", result.memberships ?? [])
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="grid gap-4" @submit.prevent="submit">
    <label class="grid gap-1.5 text-sm font-semibold">
      Access code
      <input v-model.trim="code" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="EXN-XXXX-XXXX" class="min-h-[48px] rounded-lg border border-ink/15 bg-paper px-3 py-2 text-center font-mono text-lg uppercase tracking-[0.15em] placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-pen/40" />
    </label>
    <p v-if="error" class="rounded-lg border border-redmargin/30 bg-redmargin/[0.06] px-3 py-2.5 text-sm text-redmargin" role="alert">{{ error }}</p>
    <button :disabled="busy || !code" class="min-h-[46px] rounded-xl bg-pen px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{{ busy ? "Checking…" : "Open my institute" }}</button>
  </form>
</template>
