<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Pin } from "lucide-vue-next"
import LectureCard from "./LectureCard.vue"
import { portalGet, portalPath, type Lecture, type Timetable } from "./lectures"
import { errorText } from "@/components/institute/api"

// "Today" on every home page: today's lectures and the newest notices.
// A missing boolean prop would be false in Vue, so lectures need an explicit default.
const props = withDefaults(defineProps<{ instituteId: string | null; hideClass?: boolean; showLectures?: boolean }>(), { showLectures: true })
const emit = defineEmits<{ open: [page: "timetable" | "notices"] }>()

type NoticeRow = { id: string; title: string; body: string; pinned: boolean; expired: boolean; createdAt: string }
const lectures = ref<Lecture[] | null>(null)
const notices = ref<NoticeRow[] | null>(null)
const lectureError = ref("")
const noticeError = ref("")
const current = computed(() => (notices.value || []).filter((notice) => !notice.expired).slice(0, 3))

watch(() => props.instituteId, async (id) => {
  lectures.value = null
  notices.value = null
  lectureError.value = noticeError.value = ""
  await Promise.all([
    props.showLectures === false ? undefined : portalGet<Timetable>(portalPath(id, "timetable")).then((data) => { lectures.value = data.lectures }).catch((reason) => { lectureError.value = errorText(reason) }),
    portalGet<{ notices: NoticeRow[] }>(portalPath(id, "notices")).then((data) => { notices.value = data.notices }).catch((reason) => { noticeError.value = errorText(reason) }),
  ])
}, { immediate: true })
</script>

<template>
  <div class="mt-6 grid items-start gap-6" :class="showLectures === false ? '' : 'lg:grid-cols-2'">
    <section v-if="showLectures !== false" aria-labelledby="today-lectures">
      <div class="flex items-center justify-between gap-3">
        <h2 id="today-lectures" class="font-display text-lg font-bold">Today's lectures</h2>
        <button class="min-h-[44px] px-1 text-sm font-bold text-pen" @click="emit('open', 'timetable')">Full timetable</button>
      </div>
      <p v-if="lectureError" class="rounded-2xl bg-white p-4 text-sm text-redmargin ring-1 ring-ink/[0.07]" role="alert">{{ lectureError }}</p>
      <div v-else-if="!lectures" class="h-20 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
      <p v-else-if="!lectures.length" class="rounded-2xl bg-white p-4 text-sm text-ink/65 ring-1 ring-ink/[0.07]">No lectures in the timetable for today.</p>
      <ul v-else class="space-y-2">
        <li v-for="lecture in lectures.slice(0, 6)" :key="lecture.slotId"><LectureCard :lecture="lecture" :hide-class="hideClass" /></li>
        <li v-if="lectures.length > 6" class="px-1 text-sm text-ink/65">and {{ lectures.length - 6 }} more today</li>
      </ul>
    </section>
    <section aria-labelledby="home-notices">
      <div class="flex items-center justify-between gap-3">
        <h2 id="home-notices" class="font-display text-lg font-bold">Notices</h2>
        <button class="min-h-[44px] px-1 text-sm font-bold text-pen" @click="emit('open', 'notices')">All notices</button>
      </div>
      <p v-if="noticeError" class="rounded-2xl bg-white p-4 text-sm text-redmargin ring-1 ring-ink/[0.07]" role="alert">{{ noticeError }}</p>
      <div v-else-if="!notices" class="h-20 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
      <p v-else-if="!current.length" class="rounded-2xl bg-white p-4 text-sm text-ink/65 ring-1 ring-ink/[0.07]">No notices right now.</p>
      <ul v-else class="divide-y divide-ink/[0.07] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
        <li v-for="notice in current" :key="notice.id" class="p-4">
          <p class="flex items-center gap-1.5 font-bold"><Pin v-if="notice.pinned" class="h-4 w-4 shrink-0 text-pen" aria-label="Pinned" /><span class="min-w-0 break-words">{{ notice.title }}</span></p>
          <p class="mt-0.5 line-clamp-2 whitespace-pre-line break-words text-sm text-ink/70">{{ notice.body }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>
