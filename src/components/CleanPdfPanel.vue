<script setup lang="ts">
// "Clean PDF for Gemini": straighten sideways scans, fade watermarks, sharpen — then download
// a clean PDF to upload to the Gem. Everything runs in the browser.
import { ref, watch, onBeforeUnmount } from "vue"
import { RotateCcw, RotateCw, Download, Sparkles } from "lucide-vue-next"
import { t } from "@/lib/i18n"
import { openPdf, suggestRotation, cleanPage, buildCleanPdf, type Rotation } from "@/lib/cleanPdf"

const props = defineProps<{ file: File }>()

type Doc = Awaited<ReturnType<typeof openPdf>>
let doc: Doc | null = null
const rotation = ref<Rotation>(0)
const fade = ref(true)
const previewUrl = ref("")
const loading = ref(false)
const building = ref(false)
const progress = ref("")
const error = ref("")
const autoRotated = ref(false)
let previewToken = 0

async function load(file: File) {
  error.value = ""
  loading.value = true
  try {
    await doc?.destroy()
    doc = await openPdf(file)
    rotation.value = await suggestRotation(doc)
    autoRotated.value = rotation.value !== 0
    await refreshPreview()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function refreshPreview() {
  if (!doc) return
  const token = ++previewToken
  const canvas = await cleanPage(doc, 1, { rotation: rotation.value, fadeWatermark: fade.value }, 1400)
  if (token !== previewToken) return
  previewUrl.value = canvas.toDataURL("image/jpeg", 0.85)
}

function rotate(by: 90 | -90) {
  rotation.value = (((rotation.value + by) % 360 + 360) % 360) as Rotation
  autoRotated.value = false
  void refreshPreview()
}

async function download() {
  if (!doc) return
  building.value = true
  error.value = ""
  try {
    const blob = await buildCleanPdf(doc, { rotation: rotation.value, fadeWatermark: fade.value }, (done, total) => {
      progress.value = `${done}/${total}`
    })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = props.file.name.replace(/\.pdf$/i, "") + "-clean.pdf"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    building.value = false
    progress.value = ""
  }
}

watch(() => props.file, (f) => { if (f) void load(f) }, { immediate: true })
watch(fade, () => { void refreshPreview() })
onBeforeUnmount(() => { void doc?.destroy() })
</script>

<template>
  <div class="mt-4 rounded-2xl border border-pen/20 bg-pen/[0.03] p-4">
    <div class="flex flex-col gap-4 sm:flex-row">
      <div class="grid h-44 w-full shrink-0 place-items-center overflow-hidden rounded-xl border border-ink/10 bg-white sm:w-36">
        <span v-if="loading" class="font-mono text-[11px] text-ink/45">{{ t('extract.clean.loading') }}</span>
        <img v-else-if="previewUrl" :src="previewUrl" alt="" class="max-h-44 w-auto object-contain" />
      </div>
      <div class="min-w-0 flex-1">
        <p class="flex items-center gap-1.5 text-sm font-bold text-ink"><Sparkles class="h-4 w-4 text-pen" />{{ t('extract.clean.title') }}</p>
        <p class="mt-1 text-xs leading-relaxed text-ink/65">{{ t('extract.clean.sub') }}</p>
        <p v-if="autoRotated" class="mt-2 text-[11px] font-semibold text-correct">✓ {{ t('extract.clean.autoRotated') }}</p>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" :disabled="loading || building" class="inline-flex min-h-[38px] items-center gap-1 rounded-lg border-2 border-ink/12 px-3 text-xs font-bold text-ink/70 hover:border-pen hover:text-pen disabled:opacity-50" @click="rotate(-90)"><RotateCcw class="h-3.5 w-3.5" />{{ t('extract.clean.rotateLeft') }}</button>
          <button type="button" :disabled="loading || building" class="inline-flex min-h-[38px] items-center gap-1 rounded-lg border-2 border-ink/12 px-3 text-xs font-bold text-ink/70 hover:border-pen hover:text-pen disabled:opacity-50" @click="rotate(90)"><RotateCw class="h-3.5 w-3.5" />{{ t('extract.clean.rotateRight') }}</button>
          <label class="inline-flex min-h-[38px] cursor-pointer items-center gap-2 px-1 text-xs font-semibold text-ink/70"><input v-model="fade" type="checkbox" class="accent-pen" />{{ t('extract.clean.fade') }}</label>
        </div>
        <button type="button" :disabled="loading || building || !previewUrl" class="mt-3 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-ink px-5 text-sm font-bold text-white transition-transform hover:-translate-y-0.5 disabled:opacity-50" @click="download">
          <Download class="h-4 w-4" />{{ building ? `${t('extract.clean.building')} ${progress}` : t('extract.clean.download') }}
        </button>
        <p v-if="error" class="mt-2 text-xs text-redmargin" role="alert">{{ error }}</p>
      </div>
    </div>
  </div>
</template>
