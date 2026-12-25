<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Building2, ImagePlus, Trash2 } from "lucide-vue-next"
import { errorText, instituteApi } from "./api"
import { absoluteApiUrl, loadBrand, setBrand, type InstituteBrand } from "./profile"

// Owner/admin: the institute's logo, address and contact details. They appear small under the
// Examnix brand on receipts, pay slips, ID cards and parent reports.
const props = defineProps<{ instituteId: string }>()
const emit = defineEmits<{ renamed: [name: string] }>()

const brand = ref<InstituteBrand | null>(null)
const editing = ref(false)
const saving = ref(false)
const error = ref("")
const saved = ref(false)
const form = ref({ name: "", address: "", phone: "", email: "", gstin: "" })
const fileInput = ref<HTMLInputElement | null>(null)

const logoSrc = computed(() => absoluteApiUrl(brand.value?.logoUrl ?? null))
const incomplete = computed(() => Boolean(brand.value && (!brand.value.logoUrl || !brand.value.address || !brand.value.phone)))

function fillForm(value: InstituteBrand) {
  form.value = { name: value.name, address: value.address || "", phone: value.phone || "", email: value.email || "", gstin: value.gstin || "" }
}

async function load(force = false) {
  const value = await loadBrand(props.instituteId, force)
  brand.value = value
  if (value) fillForm(value)
}

function apply(profile: InstituteBrand) {
  const renamed = brand.value && profile.name !== brand.value.name
  brand.value = profile
  setBrand(props.instituteId, profile)
  fillForm(profile)
  if (renamed) emit("renamed", profile.name)
}

async function save() {
  saving.value = true
  error.value = ""
  try {
    const result = await instituteApi<{ profile: InstituteBrand }>(props.instituteId, "/profile", { method: "PATCH", body: form.value })
    apply(result.profile)
    editing.value = false
    saved.value = true
    setTimeout(() => { saved.value = false }, 2500)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

/** Fits the logo inside a 256 px square on white, so wide logos aren't cut off. */
function resizeLogo(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      reject(new Error("Please choose a JPG, PNG or WebP image."))
      return
    }
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement("canvas")
      canvas.width = size
      canvas.height = size
      const context = canvas.getContext("2d")
      if (!context) {
        reject(new Error("Could not read this image."))
        return
      }
      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, size, size)
      const scale = Math.min(size / image.width, size / image.height)
      const width = image.width * scale
      const height = image.height * scale
      context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL("image/jpeg", 0.88))
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("Could not read this image. Try a JPG or PNG."))
    }
    image.src = url
  })
}

async function pickLogo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  saving.value = true
  error.value = ""
  try {
    const dataUrl = await resizeLogo(file)
    const result = await instituteApi<{ profile: InstituteBrand }>(props.instituteId, "/logo", { method: "PUT", body: { dataUrl } })
    apply(result.profile)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function removeLogo() {
  if (!window.confirm("Remove the institute logo?")) return
  saving.value = true
  try {
    const result = await instituteApi<{ profile: InstituteBrand }>(props.instituteId, "/logo", { method: "DELETE" })
    apply(result.profile)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

watch(() => props.instituteId, () => {
  editing.value = false
  void load()
}, { immediate: true })
</script>

<template>
  <section class="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-ink/[0.07]" aria-labelledby="institute-profile-title">
    <div class="flex flex-wrap items-start gap-4">
      <div class="relative">
        <button
          type="button"
          class="grid h-16 w-16 place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-ink/15 bg-paper text-ink/40 hover:border-pen/50 hover:text-pen disabled:opacity-60"
          :aria-label="logoSrc ? 'Change institute logo' : 'Upload institute logo'"
          :disabled="saving"
          @click="fileInput?.click()"
        >
          <img v-if="logoSrc" :src="logoSrc" alt="" class="h-full w-full object-contain" />
          <ImagePlus v-else class="h-6 w-6" aria-hidden="true" />
        </button>
        <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" tabindex="-1" aria-hidden="true" @change="pickLogo" />
      </div>
      <div class="min-w-0 flex-1">
        <p class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">Institute profile</p>
        <h2 id="institute-profile-title" class="mt-0.5 truncate font-display text-2xl font-bold">{{ brand?.name || "Your institute" }}</h2>
        <p v-if="brand && (brand.address || brand.phone)" class="mt-0.5 text-sm text-ink/60">{{ [brand.address, brand.phone].filter(Boolean).join(" · ") }}</p>
        <p v-if="incomplete" class="mt-2 rounded-lg bg-hlyellow/50 px-3 py-2 text-sm">Add your logo, address and phone. They show under Examnix on receipts, ID cards and parent reports.</p>
        <p v-if="saved" class="mt-2 text-sm font-bold text-correct" role="status">Saved ✓</p>
      </div>
      <div class="flex gap-2">
        <button v-if="logoSrc" type="button" class="grid h-11 w-11 place-items-center rounded-xl text-ink/45 hover:bg-redmargin/10 hover:text-redmargin" aria-label="Remove logo" :disabled="saving" @click="removeLogo"><Trash2 class="h-4 w-4" /></button>
        <button v-if="!editing" type="button" class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold text-ink/75 hover:border-ink/25" @click="editing = true">
          <Building2 class="h-4 w-4" aria-hidden="true" />Edit details
        </button>
      </div>
    </div>

    <p v-if="error" class="mt-3 rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>

    <form v-if="editing" class="mt-4 grid gap-3 sm:grid-cols-2" @submit.prevent="save">
      <label class="sm:col-span-2"><span class="field-label">Institute name</span><input v-model="form.name" required minlength="2" maxlength="120" class="field" autocomplete="organization" /></label>
      <label class="sm:col-span-2"><span class="field-label">Address</span><input v-model="form.address" maxlength="200" class="field" placeholder="Shop 4, Main Road, Pune 411001" autocomplete="street-address" /></label>
      <label><span class="field-label">Phone</span><input v-model="form.phone" inputmode="tel" maxlength="14" class="field" placeholder="98xxxxxxxx" autocomplete="tel" /></label>
      <label><span class="field-label">Email <small class="text-ink/40">(optional)</small></span><input v-model="form.email" type="email" maxlength="254" class="field" autocomplete="email" /></label>
      <label class="sm:col-span-2"><span class="field-label">GSTIN <small class="text-ink/40">(optional, printed on fee receipts)</small></span><input v-model="form.gstin" maxlength="15" class="field uppercase" placeholder="27ABCDE1234F1Z5" /></label>
      <div class="flex gap-2 sm:col-span-2">
        <button type="button" class="min-h-[48px] flex-1 rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="editing = false; brand && fillForm(brand)">Cancel</button>
        <button type="submit" class="min-h-[48px] flex-1 rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50" :disabled="saving">{{ saving ? "Saving…" : "Save details" }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped src="./form.css"></style>
