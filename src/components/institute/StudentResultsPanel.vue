<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { ChevronRight, Search } from "lucide-vue-next"
import StudentProfileView from "./StudentProfileView.vue"
import { errorText, initials, instituteApi, photoUrl } from "./api"
import { portalGet } from "@/components/workspace/lectures"

// Read-only student list for teachers (their classes) and viewers (everyone). No phone numbers, no fees.
const props = defineProps<{ instituteId: string; teacher: boolean; attendanceAllowed: boolean; studentId: string }>()
const emit = defineEmits<{ open: [studentId: string] }>()

type Row = { id: string; name: string; standard: string; batch: string | null; rollNumber: string | null; hasPhoto?: boolean; photoVersion?: number | null }
const rows = ref<Row[]>([])
const loading = ref(false)
const error = ref("")
const search = ref("")
const classFilter = ref("")
const classes = computed(() => [...new Set(rows.value.map((row) => row.standard))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
const shown = computed(() => {
  const query = search.value.trim().toLowerCase()
  return rows.value.filter((row) => (!classFilter.value || row.standard === classFilter.value) && (!query || `${row.name} ${row.rollNumber || ""}`.toLowerCase().includes(query)))
})
const chosen = computed(() => rows.value.find((row) => row.id === props.studentId) || null)

watch(() => props.instituteId, async (id) => {
  rows.value = []
  loading.value = true
  error.value = ""
  try {
    const data = props.teacher
      ? await instituteApi<{ students: Row[] }>(id, "/my-students")
      : await portalGet<{ students: Row[] }>(`/students?instituteId=${encodeURIComponent(id)}`)
    if (props.instituteId === id) rows.value = data.students
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}, { immediate: true })
</script>

<template>
  <StudentProfileView v-if="studentId" :institute-id="instituteId" :student-id="studentId" :basic="chosen" :attendance-allowed="attendanceAllowed" @back="emit('open', '')" />
  <section v-else class="mt-6" aria-labelledby="my-students-heading">
    <h2 id="my-students-heading" class="font-display text-2xl font-bold">{{ teacher ? "My students" : "Students" }}</h2>
    <div class="mt-4 grid gap-2 sm:grid-cols-[1fr_12rem]">
      <label class="relative block"><span class="sr-only">Search students</span><Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/50" aria-hidden="true" /><input v-model="search" type="search" placeholder="Search name or roll no." class="min-h-[46px] w-full rounded-xl border border-ink/15 bg-white pl-9 pr-3 text-sm" /></label>
      <select v-model="classFilter" aria-label="Class" class="min-h-[46px] rounded-xl border border-ink/15 bg-white px-3 text-sm"><option value="">All classes</option><option v-for="name in classes" :key="name" :value="name">Class {{ name }}</option></select>
    </div>
    <p v-if="error" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>
    <div v-else-if="loading" class="mt-4 h-40 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
    <p v-else-if="!shown.length" class="mt-4 rounded-2xl bg-white p-8 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">{{ rows.length ? "No students match this search." : teacher ? "No students in your classes yet. Ask your admin to check your assigned classes." : "No students yet." }}</p>
    <ul v-else class="mt-4 divide-y divide-ink/[0.07] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
      <li v-for="row in shown" :key="row.id">
        <button class="flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-paper" @click="emit('open', row.id)">
          <img v-if="row.hasPhoto" :src="photoUrl(instituteId, row.id, row.photoVersion ?? null)" alt="" loading="lazy" class="h-11 w-11 shrink-0 rounded-full object-cover" />
          <span v-else class="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-hlyellow text-sm font-bold" aria-hidden="true">{{ initials(row.name) }}</span>
          <span class="min-w-0 flex-1"><b class="block truncate">{{ row.name }}</b><span class="block truncate text-sm text-ink/65">Class {{ row.standard }}<template v-if="row.batch"> · {{ row.batch }}</template> · Roll {{ row.rollNumber || "—" }}</span></span>
          <ChevronRight class="h-5 w-5 shrink-0 text-ink/40" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </section>
</template>
