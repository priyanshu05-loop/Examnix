<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import { Copy, ExternalLink, ImagePlus, MessageCircle, Printer, Send } from "lucide-vue-next"
import PortalToast from "@/components/workspace/PortalToast.vue"
import { APP_NAME_MAX } from "@/config/brand"
import { rememberBrand } from "@/lib/brand"
import ColorPicker from "./ColorPicker.vue"
import SendAppSheet from "./SendAppSheet.vue"
import { errorText, instituteApi } from "./api"
import { iconFromLogo, uploadLogo } from "./logoImage"
import { printAppPoster } from "./printDocs"
import { absoluteApiUrl, loadBrand, setBrand, type InstituteBrand } from "./profile"
import { useToast } from "./useToast"

// Owner/admin: the institute's own app. Name, colour and logo here; the link goes to students, parents and teachers.
const props = defineProps<{ instituteId: string }>()

const profile = ref<InstituteBrand | null>(null)
const name = ref("")
const color = ref("")
const busy = ref<"" | "logo" | "save">("")
const loading = ref(true)
const error = ref("")
const qr = ref("")
const sendOpen = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const { toast, showToast } = useToast()

const logo = computed(() => absoluteApiUrl(profile.value?.logoUrl ?? profile.value?.app.iconUrl ?? null))
const link = computed(() => profile.value?.app.path ? `${window.location.origin}${profile.value.app.path}` : "")
const changed = computed(() => Boolean(profile.value && (name.value.trim() !== profile.value.app.appName || color.value !== profile.value.app.color)))
const share = computed(() => `https://wa.me/?text=${encodeURIComponent(`Install the ${profile.value?.name} app: ${link.value}\n\nOpen the link and tap Install app. On iPhone, open it in Safari, tap Share, then Add to Home Screen.`)}`)

function apply(value: InstituteBrand) {
  profile.value = value
  setBrand(props.instituteId, value)
  rememberBrand(value.app)
}
async function load() {
  loading.value = true
  error.value = ""
  const value = await loadBrand(props.instituteId, true)
  if (value) {
    apply(value)
    name.value = value.app.appName
    color.value = value.app.color
  } else error.value = "Could not load your app. Check your internet and try again."
  loading.value = false
}
async function run(kind: "logo" | "save", action: () => Promise<InstituteBrand>, message: string) {
  busy.value = kind
  error.value = ""
  try {
    apply(await action())
    showToast(message)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = ""
  }
}
function pickLogo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (file) void run("logo", () => uploadLogo(props.instituteId, file), "Logo saved")
}
const save = () => run("save", async () => {
  const body: Record<string, string> = { appName: name.value, color: color.value }
  if (!profile.value?.app.iconUrl && logo.value) body.iconDataUrl = await iconFromLogo(logo.value)
  return (await instituteApi<{ profile: InstituteBrand }>(props.instituteId, "/app", { method: "PATCH", body })).profile
}, "App saved")

async function copy() {
  try {
    await navigator.clipboard.writeText(link.value)
    showToast("Link copied")
  } catch {
    showToast("Could not copy. Select the link and copy it.")
  }
}
function print() {
  if (profile.value && !printAppPoster({ brand: profile.value, link: link.value, qr: qr.value })) showToast("Allow pop-ups for this site to print.")
}

watch(link, async (value) => {
  qr.value = ""
  if (value) qr.value = await (await import("qrcode")).toDataURL(value, { width: 720, margin: 1, errorCorrectionLevel: "M" })
})
onMounted(load)
watch(() => props.instituteId, load)
</script>

<template>
  <section class="mt-6" aria-labelledby="our-app-title">
    <h1 id="our-app-title" class="font-display text-2xl font-bold">Our app</h1>
    <p class="mt-1 text-sm text-ink/70">Your own app for students, parents and teachers, with your name, logo and colour.</p>
    <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }} <button v-if="!profile" class="ml-1 min-h-[44px] font-bold underline" @click="load">Try again</button></p>
    <div v-if="loading" class="mt-5 h-72 animate-pulse rounded-2xl bg-white" aria-busy="true" />

    <div v-else-if="profile" class="mt-5 grid gap-5 lg:grid-cols-[1fr_260px]">
      <div class="space-y-5">
        <section v-if="link" class="rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07]" aria-labelledby="send-people-title">
          <h2 id="send-people-title" class="font-display text-lg font-bold">Send to people</h2>
          <p class="mt-1 text-sm text-ink/70">Send the app to each teacher, parent and student with their own link, and see who has opened it.</p>
          <button class="action mt-3 w-full bg-[#1C7C3C] text-white sm:w-auto sm:px-8" @click="sendOpen = true"><Send class="h-4 w-4" aria-hidden="true" />Send to people</button>
        </section>
        <section v-if="link" class="rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07]" aria-labelledby="app-link-title">
          <h2 id="app-link-title" class="font-display text-lg font-bold">One link for a group</h2>
          <p class="mt-1 text-sm text-ink/70">Good for a WhatsApp group. Works on Android and iPhone. They open it and install the app.</p>
          <p class="mt-3 select-all break-all rounded-xl bg-paper px-3 py-3 text-sm font-semibold">{{ link }}</p>
          <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <a :href="share" target="_blank" rel="noopener" class="action col-span-2 border-2 border-[#1C7C3C] text-[#1C7C3C]"><MessageCircle class="h-4 w-4" aria-hidden="true" />Send on WhatsApp</a>
            <button class="action border-2 border-ink/10" @click="copy"><Copy class="h-4 w-4" aria-hidden="true" />Copy</button>
            <a :href="link" target="_blank" class="action border-2 border-ink/10"><ExternalLink class="h-4 w-4" aria-hidden="true" />Open</a>
          </div>
          <div v-if="qr" class="mt-4 flex items-center gap-4">
            <img :src="qr" alt="QR code of the app link" class="h-28 w-28 rounded-xl ring-1 ring-ink/10" />
            <div><p class="text-sm text-ink/70">Put this at your reception. Anyone can scan it to get the app.</p><button class="action mt-2 border-2 border-ink/10" @click="print"><Printer class="h-4 w-4" aria-hidden="true" />Print QR</button></div>
          </div>
        </section>
        <p v-else class="rounded-2xl bg-hlyellow/60 p-4 text-sm font-semibold" role="status">{{ logo ? "Check the name and colour, then tap “Start our app” to get your link." : "Add your logo first. Your app link appears right after that." }}</p>

        <form class="rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07]" @submit.prevent="save">
          <h2 class="font-display text-lg font-bold">Name, logo and colour</h2>
          <div class="mt-4 flex items-center gap-4">
            <span class="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white text-ink/40 ring-1 ring-ink/15"><img v-if="logo" :src="logo" alt="Your logo" class="h-full w-full object-contain" /><ImagePlus v-else class="h-7 w-7" aria-hidden="true" /></span>
            <div>
              <button type="button" class="action border-2 border-ink/10" :disabled="Boolean(busy)" @click="fileInput?.click()">{{ busy === "logo" ? "Saving…" : logo ? "Change logo" : "Add logo" }}</button>
              <p class="mt-1 text-xs text-ink/65">A square JPG or PNG, 512 px or bigger, looks best.</p>
            </div>
            <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" tabindex="-1" aria-hidden="true" @change="pickLogo" />
          </div>
          <label class="mt-5 block"><span class="field-label">App name</span><input v-model="name" required minlength="2" :maxlength="APP_NAME_MAX" class="field" /></label>
          <p class="mt-1 text-xs text-ink/65">Shown under the icon. Phones cut names longer than about 12 letters.</p>
          <ColorPicker v-model="color" class="mt-5" />
          <button class="action mt-6 w-full bg-pen text-white sm:w-auto sm:px-8" :disabled="Boolean(busy) || !logo || (!changed && Boolean(link))">{{ busy === "save" ? "Saving…" : link ? "Save changes" : "Start our app" }}</button>
          <p v-if="link" class="mt-2 text-xs text-ink/65">Installed apps show a new name or icon after a few days. iPhones need the app added again.</p>
        </form>
      </div>

      <div class="mx-auto w-[220px] lg:w-full" aria-hidden="true">
        <div class="overflow-hidden rounded-[2rem] border-[7px] border-ink bg-white">
          <div class="flex h-[360px] flex-col items-center justify-center gap-4 p-5 text-center text-white" :style="{ background: `linear-gradient(160deg, ${color}, #10132b 190%)` }">
            <span class="grid h-20 w-20 place-items-center overflow-hidden rounded-3xl bg-white p-2 shadow-xl"><img v-if="logo" :src="logo" alt="" class="h-full w-full object-contain" /></span>
            <p class="max-w-full break-words font-display text-xl font-bold leading-tight">{{ name || "Your app" }}</p>
          </div>
        </div>
        <p class="mt-2 text-center text-xs text-ink/65">How it looks when it opens</p>
      </div>
    </div>
    <SendAppSheet :open="sendOpen" :institute-id="instituteId" @close="sendOpen = false" />
    <PortalToast :message="toast" />
  </section>
</template>

<style scoped src="./form.css"></style>
<style scoped>
.action { display: inline-flex; min-height: 46px; align-items: center; justify-content: center; gap: 0.5rem; border-radius: 0.75rem; padding: 0 1rem; font-size: 0.875rem; font-weight: 700; }
.action:disabled { opacity: 0.5; }
</style>
