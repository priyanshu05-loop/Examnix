<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import AppNav from "@/components/AppNav.vue"
import AccessCodeForm, { type JoinedMembership } from "@/components/institute/AccessCodeForm.vue"
import BrandHeader from "@/components/workspace/BrandHeader.vue"
import { appBrand, belongsHere } from "@/lib/brand"
import { platformApiUrl } from "@/lib/platformApi"
import { refreshSession, safeNextPath, staffHome } from "@/lib/useSession"

const route = useRoute()
const router = useRouter()
const invitationToken = computed(() => typeof route.query.invite === "string" ? route.query.invite : "")
const mode = ref<"signin" | "signup">(invitationToken.value ? "signin" : "signin")
const email = ref("")
const name = ref("")
const instituteName = ref("")
const code = ref("")
const challengeId = ref("")
const busy = ref(false)
const error = ref("")
const sent = ref(false)
const needsCode = ref(false)
const memberships = ref<JoinedMembership[]>([])
// Once Examnix adds institutes itself, the server says signing up is closed.
const signupOpen = ref(false)
onMounted(async () => {
  if (appBrand || invitationToken.value) return
  try {
    const response = await fetch(platformApiUrl("/api/platform/public/signup"))
    signupOpen.value = response.ok && (await response.json() as { open?: boolean }).open === true
  } catch { /* stays hidden */ }
})

async function readApiResponse<T>(response: Response): Promise<T> {
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    throw new Error(`The API returned HTTP ${response.status} instead of JSON. Check that the latest Vercel deployment includes the platform API routes.`)
  }
  return await response.json() as T
}

async function requestCode() {
  busy.value = true
  error.value = ""
  try {
    const response = await fetch(platformApiUrl("/api/platform/auth/request-code"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: email.value,
        ...(appBrand ? { app: appBrand.slug } : {}),
        ...(mode.value === "signup" ? { name: name.value, instituteName: instituteName.value } : {}),
        ...(invitationToken.value ? { invitationToken: invitationToken.value } : {}),
      }),
    })
    const result = await readApiResponse<{ error?: string; challengeId?: string }>(response)
    if (!response.ok) throw new Error(result.error || "Could not send verification code.")
    if (!result.challengeId) throw new Error("The server did not create a verification challenge.")
    challengeId.value = result.challengeId
    sent.value = true
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

async function openPortal(list: JoinedMembership[]) {
  await router.replace(staffHome(list.filter((item) => belongsHere(item.institute.id))))
}

async function verifyCode() {
  busy.value = true
  error.value = ""
  try {
    const response = await fetch(platformApiUrl("/api/platform/auth/verify-code"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId: challengeId.value, code: code.value, name: name.value }),
    })
    const result = await readApiResponse<{ error?: string; admin?: boolean; needsCode?: boolean; memberships?: JoinedMembership[] }>(response)
    if (!response.ok) throw new Error(result.error || "Could not verify the code.")
    memberships.value = result.memberships ?? []
    if (result.needsCode) {
      void refreshSession()
      needsCode.value = true
      return
    }
    // Came from Priza, Boarddeck or PDF to CBT? Go back there. Only those same-site paths, never an outside URL.
    const next = safeNextPath(route.query.next)
    if (/^\/(?:extract|review)/.test(next)) {
      void refreshSession()
      return void await router.replace(next)
    }
    if (next) {
      window.location.assign(next)
      return
    }
    void refreshSession()
    // Each role lands on its own page: owners/admins → Institute, teachers → Teacher Portal.
    if (result.admin && !result.memberships?.length) return void await router.replace("/admin")
    await openPortal(memberships.value)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="min-h-screen pb-16 text-ink" :class="appBrand ? 'bg-paper' : 'paper-page pt-28'">
    <BrandHeader v-if="appBrand" back />
    <AppNav v-else />
    <main class="mx-auto max-w-lg px-5" :class="appBrand ? 'mt-6' : ''">
      <section class="relative overflow-hidden rounded-2xl bg-white/95 p-6 shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06] sm:p-8">
        <span v-if="!appBrand" class="paper-sticker absolute right-6 top-5 text-2xl" aria-hidden="true">✉️</span>
        <p v-if="!appBrand" class="font-mono text-[11px] uppercase tracking-[0.25em] text-pen">Examnix · Institute workspace</p>
        <h1 class="mt-2 font-display text-3xl font-extrabold tracking-tight">{{ needsCode ? "Enter your access code" : invitationToken ? "Accept your invitation" : mode === "signup" ? "Create your institute" : appBrand ? "Teacher and staff sign in" : "Institute team sign in" }}</h1>
        <p v-if="needsCode" class="mt-2 max-w-md text-sm leading-relaxed text-ink/70">Your email is verified. Type the access code you got from Examnix. You need it only this once.</p>
        <p v-else class="mt-2 max-w-md text-sm leading-relaxed text-ink/60">{{ appBrand ? "" : "Sign in to manage institute assessments, student access and results. " }}We’ll email you a one-time verification code.</p>

        <div v-if="needsCode" class="mt-6 grid gap-4">
          <AccessCodeForm @joined="openPortal" />
          <button v-if="memberships.length" class="min-h-[44px] text-sm font-semibold text-pen underline underline-offset-4" @click="openPortal(memberships)">Do this later</button>
        </div>
        <div v-else-if="!sent" class="mt-6 grid gap-4">
          <label v-if="mode === 'signup' || invitationToken" class="grid gap-1.5 text-sm font-semibold">
            Your name
            <input v-model.trim="name" required maxlength="100" autocomplete="name" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <label v-if="mode === 'signup' && !invitationToken" class="grid gap-1.5 text-sm font-semibold">
            Institute name
            <input v-model.trim="instituteName" required maxlength="120" autocomplete="organization" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <label class="grid gap-1.5 text-sm font-semibold">
            Email address
            <input v-model.trim="email" required type="email" maxlength="254" autocomplete="email" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <p v-if="invitationToken" class="-mt-2 text-xs leading-relaxed text-ink/55">Use the same email address that received this invitation. We’ll send you a one-time verification code to finish joining.</p>
          <p v-if="error" class="rounded-lg border border-redmargin/30 bg-redmargin/[0.06] px-3 py-2.5 text-sm text-redmargin" role="alert">{{ error }}</p>
          <button :disabled="busy" class="min-h-[46px] rounded-xl bg-pen px-5 py-3 text-sm font-bold text-white disabled:opacity-50" @click="requestCode">{{ busy ? "Sending…" : "Email me a code" }}</button>
          <button v-if="signupOpen" class="text-sm font-semibold text-pen underline underline-offset-4" @click="mode = mode === 'signin' ? 'signup' : 'signin'; error = ''">
            {{ mode === "signin" ? "New institute? Create an owner account" : "Already registered? Sign in" }}
          </button>
        </div>

        <form v-else class="mt-6 grid gap-4" @submit.prevent="verifyCode">
          <p class="rounded-lg bg-hlyellow/20 px-3 py-2.5 text-sm text-ink/75">Enter the latest 6-digit code sent to <strong>{{ email }}</strong>. If you requested another code, earlier codes no longer work.</p>
          <label class="grid gap-1.5 text-sm font-semibold">
            Verification code
            <input v-model.trim="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" class="min-h-[48px] rounded-lg border border-ink/15 bg-paper px-3 py-2 text-center font-mono text-xl tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <p v-if="error" class="rounded-lg border border-redmargin/30 bg-redmargin/[0.06] px-3 py-2.5 text-sm text-redmargin" role="alert">{{ error }}</p>
          <button :disabled="busy" class="min-h-[46px] rounded-xl bg-pen px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{{ busy ? "Verifying…" : invitationToken ? "Verify and join institute" : "Verify and continue" }}</button>
          <button type="button" class="text-sm font-semibold text-ink/55 underline underline-offset-4" @click="sent = false; code = ''; error = ''">Use a different email or request a new code</button>
        </form>
      </section>
      <p v-if="appBrand" class="mt-8 text-center text-xs text-ink/60">Powered by Examnix</p>
    </main>
  </div>
</template>
