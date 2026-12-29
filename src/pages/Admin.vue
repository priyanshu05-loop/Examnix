<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useRouter } from "vue-router"
import { useHead } from "@vueuse/head"
import { Copy, ExternalLink, ImagePlus, LogOut, MessageCircle, Pause, Pencil, Play, Plus, Send, Trash2 } from "lucide-vue-next"
import AppSheet from "@/components/institute/AppSheet.vue"
import ColorPicker from "@/components/institute/ColorPicker.vue"
import PortalToast from "@/components/workspace/PortalToast.vue"
import { errorText, initials, shortDate, whatsappLink } from "@/components/institute/api"
import { logoImages } from "@/components/institute/logoImage"
import { useToast } from "@/components/institute/useToast"
import { APP_NAME_MAX, DEFAULT_COLOR } from "@/config/brand"
import type { Brand } from "@/lib/brand"
import { platformApiUrl } from "@/lib/platformApi"
import { SIGN_OUT_FAILED, refreshSession, signOutStaff, useSession } from "@/lib/useSession"

// Examnix's own page: add a sold institute, hand it to its owner, pause or start it.
type Institute = {
  brand: Brand; createdAt: string; students: number; teachers: number
  owner: { name: string; email: string; phone: string; status: "JOINED" | "WAITING" | "EXPIRED" }
}
type Demo = { id: string; name: string; institute: string; phone: string; city: string; doneAt: string | null; createdAt: string }
type Message = { phone: string; message: string; code: string | null }
type Result = { institutes?: Institute[]; demos?: Demo[]; send?: Message }

const router = useRouter()
const { staff } = useSession()
const state = ref<"loading" | "ready" | "missing" | "error">("loading")
const institutes = ref<Institute[]>([])
const demos = ref<Demo[]>([])
const showDone = ref(false)
const waiting = computed(() => demos.value.filter((demo) => !demo.doneAt))
const error = ref("")
const busy = ref(false)
const { toast, showToast } = useToast()
useHead({ title: "Founder page" })

async function api(path: string, method = "GET", body?: unknown): Promise<Result> {
  const response = await fetch(platformApiUrl(`/api/platform/admin${path}`), {
    method, credentials: "same-origin", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => ({})) as Result & { error?: string }
  if (!response.ok) throw Object.assign(new Error(result.error || `Something went wrong (${response.status}). Please try again.`), { status: response.status })
  if (result.institutes) institutes.value = result.institutes
  if (result.demos) demos.value = result.demos
  return result
}
async function load() {
  state.value = "loading"
  try {
    await Promise.all([api("/institutes"), api("/demos")])
    state.value = "ready"
  } catch (reason) {
    const status = (reason as { status?: number }).status
    if (status === 401) return void router.replace({ path: "/platform/sign-in", query: { next: "/admin" } })
    if (status === 404) await refreshSession() // to say which email is signed in
    state.value = status === 404 ? "missing" : "error"
    error.value = status === 404 ? "" : errorText(reason)
  }
}
onMounted(load)

// Signed in, but not with the founder's email: sign out and come straight back here.
const switchAccount = () => run(async () => {
  await signOutStaff()
  await router.replace({ path: "/platform/sign-in", query: { next: "/admin" } })
})

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ""
  try {
    await action()
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}

const image = (url: string | null) => url ? platformApiUrl(url) : ""
const appLink = (item: Institute) => item.brand.path ? `${window.location.origin}${item.brand.path}` : ""
const OWNER = { JOINED: "Joined", WAITING: "Waiting to join", EXPIRED: "Code expired" }

// Add and edit
const formOpen = ref(false)
const editing = ref<Institute | null>(null)
const form = ref({ name: "", appName: "", color: DEFAULT_COLOR, ownerName: "", ownerEmail: "", ownerPhone: "" })
const logo = ref<{ dataUrl: string; iconDataUrl: string } | null>(null)
const logoPreview = computed(() => logo.value?.dataUrl || image(editing.value?.brand.logoUrl ?? null))
const fileInput = ref<HTMLInputElement | null>(null)

function openForm(item: Institute | null) {
  editing.value = item
  form.value = { name: item?.brand.name ?? "", appName: item?.brand.appName ?? "", color: item?.brand.color ?? DEFAULT_COLOR, ownerName: "", ownerEmail: "", ownerPhone: "" }
  logo.value = null
  error.value = ""
  formOpen.value = true
}
function pickLogo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (file) void run(async () => { logo.value = await logoImages(file) })
}
const save = () => run(async () => {
  if (!editing.value && !logo.value) throw new Error("Add the institute's logo.")
  const { name, appName, color } = form.value
  if (editing.value) {
    await api(`/institutes/${editing.value.brand.id}`, "PATCH", { name, appName, color, ...logo.value })
    showToast("Saved")
  } else {
    const result = await api("/institutes", "POST", { ...form.value, ...logo.value })
    message.value = result.send ?? null
    sending.value = institutes.value[0] ?? null
  }
  formOpen.value = false
})

// Message for the owner
const sending = ref<Institute | null>(null)
const message = ref<Message | null>(null)
const owner = ref({ ownerName: "", ownerEmail: "", ownerPhone: "" })
function openSend(item: Institute) {
  sending.value = item
  message.value = null
  error.value = ""
  owner.value = { ownerName: item.owner.name, ownerEmail: item.owner.email, ownerPhone: item.owner.phone }
}
const makeMessage = () => run(async () => {
  message.value = (await api(`/institutes/${sending.value!.brand.id}/owner-link`, "POST", owner.value)).send ?? null
})
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    showToast("Copied")
  } catch {
    showToast("Could not copy. Select the text and copy it.")
  }
}

function toggle(item: Institute) {
  const stop = !item.brand.stopped
  if (stop && !window.confirm(`Stop ${item.brand.name}? The owner, teachers, students and parents can't open the app until you start it again. Nothing is deleted.`)) return
  void run(async () => {
    await api(`/institutes/${item.brand.id}`, "PATCH", { stopped: stop })
    showToast(`${item.brand.name} is ${stop ? "stopped" : "running again"}`)
  })
}

// Delete for good. Only a stopped institute, and only after typing its full name.
const deleting = ref<Institute | null>(null)
const typedName = ref("")
const nameMatches = computed(() => Boolean(deleting.value) && typedName.value.trim() === deleting.value!.brand.name.trim())
function openDelete(item: Institute) {
  deleting.value = item
  typedName.value = ""
  error.value = ""
}
const closeDelete = () => { if (!busy.value) deleting.value = null }
const removeInstitute = () => run(async () => {
  if (!deleting.value || !nameMatches.value) return
  const { id, name } = deleting.value.brand
  await api(`/institutes/${id}/delete`, "POST", { confirmName: typedName.value })
  deleting.value = null
  showToast(`${name} is deleted`)
})
const demoMessage = (demo: Demo) => `Hello ${demo.name}! You asked for a free demo of Examnix for ${demo.institute}. When can we show it to you?`
const setDone = (demo: Demo) => run(async () => { await api(`/demos/${demo.id}`, "PATCH", { done: !demo.doneAt }) })
async function signOut() {
  try {
    await signOutStaff()
  } catch {
    return showToast(SIGN_OUT_FAILED)
  }
  await router.replace("/platform/sign-in")
}
</script>

<template>
  <main class="min-h-screen bg-paper px-4 py-6 text-ink sm:px-6">
    <div class="mx-auto max-w-5xl">
      <div v-if="state === 'loading'" class="h-40 animate-pulse rounded-2xl bg-white" aria-busy="true" aria-label="Loading" />
      <div v-else-if="state !== 'ready'" class="mx-auto mt-20 max-w-sm text-center">
        <h1 class="font-display text-2xl font-bold">{{ state === "missing" ? "Page not found" : "Could not load this page" }}</h1>
        <p v-if="state === 'missing' && staff" class="mt-2 text-sm text-ink/70">You are signed in as <b class="break-all">{{ staff.user.email }}</b>. This email cannot open this page.</p>
        <p v-if="error" class="mt-2 text-sm text-redmargin" role="alert">{{ error }}</p>
        <button v-if="state === 'error'" class="action mt-5 bg-pen text-white" @click="load">Try again</button>
        <div v-else class="mt-5 flex flex-wrap justify-center gap-2">
          <button v-if="staff" class="action bg-pen text-white" :disabled="busy" @click="switchAccount">Sign in with another email</button>
          <RouterLink to="/" class="action" :class="staff ? 'bg-white' : 'bg-pen text-white'">Go to home</RouterLink>
        </div>
      </div>

      <template v-else>
        <header class="flex flex-wrap items-center justify-between gap-3">
          <h1 class="font-display text-2xl font-bold"><span class="block text-sm font-bold text-pen">Founder page</span>Institutes <span class="text-ink/50">{{ institutes.length || "" }}</span></h1>
          <div class="flex gap-2">
            <button class="action bg-pen text-white" @click="openForm(null)"><Plus class="h-4 w-4" aria-hidden="true" />Add institute</button>
            <button class="action border-2 border-ink/10 bg-white" aria-label="Sign out" @click="signOut"><LogOut class="h-4 w-4" aria-hidden="true" /></button>
          </div>
        </header>
        <p v-if="error && !formOpen && !sending && !deleting" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
        <section v-if="demos.length" class="mt-5 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]" aria-labelledby="demos-heading">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="demos-heading" class="font-display text-lg font-bold">Demo requests <span class="text-ink/50">{{ waiting.length || "" }}</span></h2>
            <button v-if="demos.length > waiting.length" class="min-h-[44px] text-sm font-bold text-pen" @click="showDone = !showDone">{{ showDone ? "Hide done" : "Show done" }}</button>
          </div>
          <p v-if="!waiting.length && !showDone" class="mt-1 text-sm text-ink/65">Nobody is waiting for a call.</p>
          <ul class="divide-y divide-ink/[0.07]">
            <li v-for="demo in showDone ? demos : waiting" :key="demo.id" class="flex flex-wrap items-center gap-2 py-3">
              <div class="min-w-0 flex-1 basis-56"><b class="block break-words">{{ demo.institute }}</b><p class="break-words text-sm text-ink/65">{{ demo.name }} · {{ demo.city }} · <a :href="`tel:${demo.phone}`" class="text-pen underline">{{ demo.phone }}</a> · {{ shortDate(demo.createdAt) }}</p></div>
              <a :href="whatsappLink(demo.phone, demoMessage(demo))" target="_blank" rel="noopener" class="action bg-[#1C7C3C] text-white"><MessageCircle class="h-4 w-4" aria-hidden="true" />WhatsApp</a>
              <button class="action border-2 border-ink/10" :disabled="busy" @click="setDone(demo)">{{ demo.doneAt ? "Not done" : "Done" }}</button>
            </li>
          </ul>
        </section>
        <p v-if="!institutes.length" class="mt-6 rounded-2xl bg-white p-8 text-center text-ink/70 ring-1 ring-ink/[0.07]">No institutes yet. Add the first one, then send its owner their access code.</p>

        <ul class="mt-5 grid gap-4 md:grid-cols-2">
          <li v-for="item in institutes" :key="item.brand.id" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]">
            <div class="flex items-start gap-3">
              <span class="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl ring-1 ring-ink/10"><img v-if="item.brand.logoUrl" :src="image(item.brand.logoUrl)" alt="" class="h-full w-full object-contain" /><b v-else class="text-ink/45" aria-hidden="true">{{ initials(item.brand.name) }}</b></span>
              <div class="min-w-0 flex-1">
                <h2 class="break-words font-bold">{{ item.brand.name }}</h2>
                <p class="text-sm text-ink/65">{{ item.students }} student{{ item.students === 1 ? "" : "s" }} · {{ item.teachers }} teacher{{ item.teachers === 1 ? "" : "s" }} · since {{ shortDate(item.createdAt) }}</p>
              </div>
              <span class="rounded-full px-2.5 py-1 text-xs font-bold" :class="item.brand.stopped ? 'bg-redmargin/15 text-redmargin' : 'bg-hlgreen/60'">{{ item.brand.stopped ? "Stopped" : "Running" }}</span>
            </div>
            <p class="mt-3 break-words text-sm"><b>Owner:</b> {{ item.owner.name || "Not set" }}<template v-if="item.owner.email"> · {{ item.owner.email }}</template> <span class="ml-1 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold" :class="item.owner.status === 'JOINED' ? 'bg-hlgreen/60' : 'bg-hlyellow/60'">{{ OWNER[item.owner.status] }}</span></p>
            <p v-if="appLink(item)" class="mt-1 flex items-center gap-1 text-sm"><a :href="appLink(item)" target="_blank" class="inline-flex min-h-[44px] min-w-0 items-center gap-1.5 text-pen underline underline-offset-2"><span class="truncate">{{ item.brand.path }}</span><ExternalLink class="h-3.5 w-3.5 shrink-0" aria-hidden="true" /></a><button class="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-paper" :aria-label="`Copy app link of ${item.brand.name}`" @click="copy(appLink(item))"><Copy class="h-4 w-4" aria-hidden="true" /></button></p>
            <p v-else class="mt-2 text-sm text-ink/65">No app yet. Add the logo with Edit.</p>
            <div class="mt-3 grid grid-cols-2 gap-2 border-t border-ink/[0.07] pt-3">
              <button class="action col-span-2 bg-[#1C7C3C] text-white" @click="openSend(item)"><Send class="h-4 w-4" aria-hidden="true" />{{ item.owner.status === "EXPIRED" ? "Send new access code" : "Send to owner" }}</button>
              <button class="action border-2 border-ink/10" @click="openForm(item)"><Pencil class="h-4 w-4" aria-hidden="true" />Edit</button>
              <button class="action border-2 border-ink/10" :disabled="busy" @click="toggle(item)"><component :is="item.brand.stopped ? Play : Pause" class="h-4 w-4" aria-hidden="true" />{{ item.brand.stopped ? "Start" : "Stop" }}</button>
              <button v-if="item.brand.stopped" class="action col-span-2 border-2 border-redmargin/30 text-redmargin" :disabled="busy" @click="openDelete(item)"><Trash2 class="h-4 w-4" aria-hidden="true" />Delete institute</button>
              <p v-else class="col-span-2 text-center text-xs text-ink/60">To delete this institute, stop it first.</p>
            </div>
          </li>
        </ul>
      </template>
    </div>

    <AppSheet :open="formOpen" :title="editing ? 'Edit institute' : 'Add institute'" @close="formOpen = false">
      <form id="institute-form" class="space-y-5" @submit.prevent="save">
        <label class="block"><span class="field-label">Institute name</span><input v-model.trim="form.name" required minlength="2" maxlength="120" class="field" /></label>
        <label class="block"><span class="field-label">App name</span><input v-model.trim="form.appName" required minlength="2" :maxlength="APP_NAME_MAX" class="field" /><small class="mt-1 block text-ink/65">Short name shown under the icon on the phone.</small></label>
        <div class="flex items-center gap-4">
          <span class="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white text-ink/40 ring-1 ring-ink/15"><img v-if="logoPreview" :src="logoPreview" alt="Logo" class="h-full w-full object-contain" /><ImagePlus v-else class="h-7 w-7" aria-hidden="true" /></span>
          <button type="button" class="action border-2 border-ink/10 bg-white" @click="fileInput?.click()">{{ logoPreview ? "Change logo" : "Add logo" }}</button>
          <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" tabindex="-1" aria-hidden="true" @change="pickLogo" />
        </div>
        <ColorPicker v-model="form.color" />
        <template v-if="!editing">
          <label class="block"><span class="field-label">Owner's name</span><input v-model.trim="form.ownerName" required minlength="2" maxlength="100" class="field" /></label>
          <label class="block"><span class="field-label">Owner's email</span><input v-model.trim="form.ownerEmail" required type="email" maxlength="254" class="field" /><small class="mt-1 block text-ink/65">They sign in with this email.</small></label>
          <label class="block"><span class="field-label">Owner's WhatsApp number</span><input v-model.trim="form.ownerPhone" required type="tel" maxlength="20" class="field" /></label>
        </template>
        <p v-if="error" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
      </form>
      <template #footer><button type="submit" form="institute-form" class="action w-full bg-pen text-white" :disabled="busy">{{ busy ? "Saving…" : editing ? "Save changes" : "Add institute" }}</button></template>
    </AppSheet>

    <AppSheet :open="Boolean(sending)" title="Send to owner" :subtitle="sending?.brand.name" @close="sending = null">
      <div v-if="message">
        <div v-if="message.code" class="mb-4 rounded-xl bg-hlyellow/40 p-4 text-center">
          <p class="text-sm font-bold">Access code</p>
          <p class="mt-1 select-all break-words font-mono text-2xl font-bold tracking-wider">{{ message.code }}</p>
          <button class="action mt-2 border-2 border-ink/10 bg-white" @click="copy(message.code)"><Copy class="h-4 w-4" aria-hidden="true" />Copy code</button>
          <p class="mt-2 text-xs text-ink/70">Shown only now. You can always make a new one.</p>
        </div>
        <p class="whitespace-pre-line break-words rounded-xl bg-white p-4 text-sm ring-1 ring-ink/[0.07]">{{ message.message }}</p>
        <a :href="whatsappLink(message.phone, message.message)" target="_blank" rel="noopener" class="action mt-4 w-full bg-[#1C7C3C] text-white"><MessageCircle class="h-4 w-4" aria-hidden="true" />Send on WhatsApp</a>
        <button class="action mt-2 w-full border-2 border-ink/10 bg-white" @click="copy(message.message)"><Copy class="h-4 w-4" aria-hidden="true" />Copy message</button>
      </div>
      <form v-else-if="sending" class="space-y-4" @submit.prevent="makeMessage">
        <p v-if="sending.owner.status !== 'JOINED'" class="text-sm text-ink/70">This makes a new access code for 7 days. A code or link you sent earlier stops working.</p>
        <label class="block"><span class="field-label">Owner's name</span><input v-model.trim="owner.ownerName" required minlength="2" maxlength="100" class="field" /></label>
        <label class="block"><span class="field-label">Owner's email</span><input v-model.trim="owner.ownerEmail" required type="email" maxlength="254" class="field" :readonly="sending.owner.status === 'JOINED'" /></label>
        <label class="block"><span class="field-label">Owner's WhatsApp number</span><input v-model.trim="owner.ownerPhone" required type="tel" maxlength="20" class="field" /></label>
        <p v-if="error" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
        <button class="action w-full bg-pen text-white" :disabled="busy">{{ busy ? "Preparing…" : "Prepare message" }}</button>
      </form>
    </AppSheet>
    <AppSheet :open="Boolean(deleting)" title="Delete institute" :subtitle="deleting?.brand.name" @close="closeDelete">
      <form v-if="deleting" id="delete-form" class="space-y-4" @submit.prevent="removeInstitute">
        <div class="rounded-xl border border-redmargin/30 bg-white p-4 text-sm">
          <p class="font-bold text-redmargin">This cannot be undone.</p>
          <p class="mt-1">These are deleted for good:</p>
          <ul class="mt-1 list-disc space-y-1 pl-5">
            <li>{{ deleting.students }} active student{{ deleting.students === 1 ? "" : "s" }}, and all old students</li>
            <li>Attendance, tests, marks, notes and files</li>
            <li>Fees, receipts, expenses and teacher pay</li>
            <li>The app link, which stops working on every phone</li>
          </ul>
          <p class="mt-2">If the institute pays Examnix by autopay, that is cancelled now.</p>
        </div>
        <label class="block"><span class="field-label">Type <b class="select-all break-words">{{ deleting.brand.name }}</b> to confirm</span><input v-model="typedName" required autocomplete="off" autocapitalize="off" spellcheck="false" class="field" /></label>
        <p v-if="error" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
      </form>
      <template #footer>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" class="action border-2 border-ink/10 bg-white" :disabled="busy" @click="closeDelete">Keep it</button>
          <button type="submit" form="delete-form" class="action bg-redmargin text-white" :disabled="busy || !nameMatches">{{ busy ? "Deleting…" : "Delete for good" }}</button>
        </div>
      </template>
    </AppSheet>
    <PortalToast :message="toast" />
  </main>
</template>

<style scoped src="../components/institute/form.css"></style>
<style scoped>
.action { display: inline-flex; min-height: 46px; align-items: center; justify-content: center; gap: 0.5rem; border-radius: 0.75rem; padding: 0 1rem; font-size: 0.875rem; font-weight: 700; }
.action:disabled { opacity: 0.5; }
</style>
