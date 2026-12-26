<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { errorText, instituteApi } from "./api"
import { platformApiUrl } from "@/lib/platformApi"

// Notes uploaded by teachers. Owners and admins can read, publish or take them down.
const props = defineProps<{ instituteId: string }>()

type InstituteMaterial = {
  id: string
  title: string
  standard: string
  subject: string
  batch: string | null
  category: string
  status: "DRAFT" | "PUBLISHED" | "UNPUBLISHED" | "ARCHIVED"
  createdAt: string
  teacherName?: string
}

const error = ref("")
const loading = ref(false)
const instituteMaterials = ref<InstituteMaterial[]>([])
const materialSearch = ref("")
const materialStandardFilter = ref("all")
const materialStandards = computed(() => [...new Set(instituteMaterials.value.map((note) => note.standard.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
const filteredInstituteMaterials = computed(() => {
  const query = materialSearch.value.toLocaleLowerCase()
  return instituteMaterials.value.filter((note) => (!query || `${note.title} ${note.teacherName || ""} ${note.subject}`.toLocaleLowerCase().includes(query)) && (materialStandardFilter.value === "all" || note.standard === materialStandardFilter.value))
})

async function loadInstituteMaterials() {
  loading.value = true
  error.value = ""
  try {
    instituteMaterials.value = (await instituteApi<{ notes: InstituteMaterial[] }>(props.instituteId, "/study-materials")).notes
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

async function moderateMaterial(note: InstituteMaterial, status: InstituteMaterial["status"]) {
  try {
    await instituteApi(props.instituteId, `/study-materials/${encodeURIComponent(note.id)}/status`, { method: "PATCH", body: { status } })
    await loadInstituteMaterials()
  } catch (reason) {
    error.value = errorText(reason)
  }
}

async function openInstituteMaterial(note: InstituteMaterial) {
  // Open synchronously from the click, then load through fetch so auth/API
  // failures are visible instead of rendering a blank tab containing JSON.
  const preview = window.open("about:blank", "_blank")
  if (!preview) {
    error.value = "Your browser blocked the PDF preview. Allow pop-ups for this site and try again."
    return
  }
  preview.document.title = "Loading study material…"
  preview.document.body.textContent = "Loading PDF…"
  try {
    const response = await fetch(
      platformApiUrl(`/api/platform/institutes/${encodeURIComponent(props.instituteId)}/study-materials/${encodeURIComponent(note.id)}/file`),
      { credentials: "same-origin" },
    )
    const type = response.headers.get("content-type") || ""
    if (!response.ok || !type.toLowerCase().includes("application/pdf")) {
      let message = `Could not load this PDF (${response.status}).`
      try {
        const payload = await response.json() as { error?: string }
        if (payload.error) message = payload.error
      } catch { /* Keep the status-based message for non-JSON failures. */ }
      throw new Error(message)
    }
    const pdf = await response.blob()
    if (!pdf.size) throw new Error("The stored PDF is empty. Ask the teacher to upload it again.")
    const pdfUrl = URL.createObjectURL(pdf)
    preview.opener = null
    preview.location.replace(pdfUrl)
    window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 60_000)
  } catch (reason) {
    preview.document.body.textContent = reason instanceof Error ? reason.message : "Could not load this PDF."
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

watch(() => props.instituteId, () => {
  instituteMaterials.value = []
  void loadInstituteMaterials()
}, { immediate: true })
</script>

<template>
  <section class="mt-6 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07] sm:p-5" aria-labelledby="materials-heading">
    <h2 id="materials-heading" class="font-display text-2xl font-bold">Study notes</h2>
    <p class="mt-1 text-sm text-ink/65">Notes uploaded by your teachers. Only published notes are shown to students.</p>
    <p v-if="error" class="mt-3 text-sm text-redmargin" role="alert">{{ error }}</p>
              <div v-if="instituteMaterials.length" class="mt-3 grid gap-2 sm:grid-cols-[1fr_12rem]">
                <input v-model.trim="materialSearch" type="search" placeholder="Search materials, teacher, or subject" aria-label="Search institute study materials" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
                <select v-model="materialStandardFilter" aria-label="Filter study materials by class" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="all">All classes</option><option v-for="standard in materialStandards" :key="standard" :value="standard">Class {{ standard }}</option></select>
              </div>
              <div v-if="instituteMaterials.length" class="mt-3 divide-y divide-ink/[0.06]">
                <div v-for="note in filteredInstituteMaterials" :key="note.id" class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <button class="min-w-0 text-left" @click="openInstituteMaterial(note)"><b class="block truncate">{{ note.title }}</b><small class="text-ink/50">{{ note.teacherName }} · {{ note.standard }} · {{ note.subject }} · {{ note.category }}</small></button>
                  <div class="flex items-center gap-2"><span class="rounded-full bg-paper px-2 py-1 font-mono text-[10px]">{{ note.status }}</span><select :value="note.status" class="min-h-8 rounded border border-ink/10 bg-paper px-2 text-xs" aria-label="Moderate study material" @change="moderateMaterial(note, ($event.target as HTMLSelectElement).value as InstituteMaterial['status'])"><option>DRAFT</option><option>PUBLISHED</option><option>UNPUBLISHED</option><option>ARCHIVED</option></select></div>
                </div>
                <p v-if="!filteredInstituteMaterials.length" class="py-3 text-sm text-ink/50">No study materials match this search and class filter.</p>
              </div>
              <p v-else-if="!loading && !error" class="mt-3 text-sm text-ink/65">Teacher uploads from this institute will appear here for moderation.</p>
  </section>
</template>
