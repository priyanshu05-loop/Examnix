<script setup lang="ts">
import { computed, ref, watch } from "vue"
import {
  BookOpenCheck, CalendarCheck, CalendarDays, ClipboardPen, FilePlus2, GraduationCap, IndianRupee, Library, Megaphone, PhoneCall, ReceiptText, Trophy, UserPlus, Users,
} from "lucide-vue-next"
import ActionTile from "@/components/workspace/ActionTile.vue"
import StatCard from "@/components/workspace/StatCard.vue"
import TodayCard from "@/components/workspace/TodayCard.vue"
import PushCard from "@/components/workspace/PushCard.vue"
import { indiaToday, instituteApi, rupees, type TeacherRow } from "./api"

// The owner's first screen: four numbers, the everyday jobs, and what is happening today.
const props = defineProps<{ instituteId: string }>()
const emit = defineEmits<{ open: [page: string, extra?: Record<string, string>] }>()

type Attendance = { sessions: { presentCount: number; lateCount: number; absentCount: number }[] }
type Fees = { collected: number; pending: number; overdueCount: number; students: number; toCheck: number }
const students = ref<{ active: number; left: number } | null>(null)
const teachers = ref<{ active: number; invited: number } | null>(null)
const attendance = ref<{ sheets: number; present: number; absent: number } | null>(null)
const fees = ref<Fees | null>(null)
const failed = ref(false)

watch(() => props.instituteId, async (id) => {
  students.value = teachers.value = attendance.value = fees.value = null
  failed.value = false
  const today = indiaToday()
  const jobs = [
    instituteApi<{ students: { isActive: boolean }[] }>(id, "/students/directory").then((data) => {
      const active = data.students.filter((student) => student.isActive).length
      return () => { students.value = { active, left: data.students.length - active } }
    }),
    instituteApi<{ teachers: TeacherRow[] }>(id, "/teachers").then((data) => () => {
      teachers.value = { active: data.teachers.filter((teacher) => teacher.status === "JOINED").length, invited: data.teachers.filter((teacher) => teacher.status === "INVITED").length }
    }),
    instituteApi<Attendance>(id, `/attendance/sessions?from=${today}&to=${today}`).then(({ sessions }) => () => {
      attendance.value = {
        sheets: sessions.length,
        present: sessions.reduce((sum, item) => sum + item.presentCount + item.lateCount, 0),
        absent: sessions.reduce((sum, item) => sum + item.absentCount, 0),
      }
    }),
    instituteApi<Fees>(id, "/fees/summary").then((data) => () => { fees.value = data }),
  ]
  // Each number appears as soon as it is ready, unless another institute was chosen meanwhile.
  await Promise.all(jobs.map((job) => job.then((show) => { if (props.instituteId === id) show() }).catch(() => { if (props.instituteId === id) failed.value = true })))
}, { immediate: true })

const attendanceNote = computed(() => {
  if (!attendance.value) return undefined
  if (!attendance.value.sheets) return "Nothing marked yet today"
  return `${attendance.value.absent} absent in ${attendance.value.sheets} lecture${attendance.value.sheets === 1 ? "" : "s"}`
})
</script>

<template>
  <div>
    <p v-if="failed" class="mt-6 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">Some numbers could not be loaded. Check your internet and refresh the page.</p>
    <div class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Students" :value="students?.active ?? null" :note="students ? (students.left ? `${students.left} left` : 'Active now') : undefined" :icon="Users" tone="blue" @open="emit('open', 'students')" />
      <StatCard label="Teachers" :value="teachers?.active ?? null" :note="teachers ? (teachers.invited ? `${teachers.invited} still to join` : 'All joined') : undefined" :icon="GraduationCap" tone="green" @open="emit('open', 'teachers')" />
      <StatCard label="Present today" :value="attendance ? (attendance.sheets ? attendance.present : 0) : null" :note="attendanceNote" :alert="Boolean(attendance?.absent)" :icon="CalendarCheck" tone="yellow" @open="emit('open', 'attendance')" />
      <StatCard label="Fees pending" :value="fees ? rupees(fees.pending) : null" :note="fees ? (fees.toCheck ? `${fees.toCheck} UPI payment${fees.toCheck === 1 ? '' : 's'} to check` : fees.overdueCount ? `${fees.overdueCount} overdue` : fees.students ? `${rupees(fees.collected)} collected this month` : 'Set up a fee plan') : undefined" :alert="Boolean(fees?.overdueCount || fees?.toCheck)" :icon="IndianRupee" tone="pink" @open="emit('open', 'fees')" />
    </div>

    <section class="mt-6" aria-labelledby="quick-heading">
      <h2 id="quick-heading" class="font-display text-lg font-bold">What do you want to do?</h2>
      <div class="mt-2 grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-4 xl:grid-cols-6">
        <ActionTile label="Take attendance" hint="Mark today's lecture" :icon="CalendarCheck" @open="emit('open', 'attendance')" />
        <ActionTile label="Collect fee" hint="Record and print receipt" :icon="IndianRupee" @open="emit('open', 'fees')" />
        <ActionTile label="Add student" hint="New admission" :icon="UserPlus" @open="emit('open', 'students', { action: 'add' })" />
        <ActionTile label="Add enquiry" hint="Someone asked about admission" :icon="PhoneCall" @open="emit('open', 'enquiries', { action: 'add' })" />
        <ActionTile label="Add teacher" hint="Send an invite" :icon="GraduationCap" @open="emit('open', 'teachers', { action: 'add' })" />
        <ActionTile label="Create test" hint="From a question paper" :icon="FilePlus2" to="/extract" />
        <ActionTile label="Add test marks" hint="For a test on paper" :icon="ClipboardPen" @open="emit('open', 'exams', { action: 'add' })" />
        <ActionTile label="Post notice" hint="Tell students and teachers" :icon="Megaphone" @open="emit('open', 'notices', { action: 'add' })" />
        <ActionTile label="Timetable" hint="Weekly lectures" :icon="CalendarDays" @open="emit('open', 'timetable')" />
        <ActionTile label="Add expense" hint="Rent, bills and more" :icon="ReceiptText" @open="emit('open', 'expenses', { action: 'add' })" />
        <ActionTile label="Test results" hint="Marks and reports" :icon="BookOpenCheck" @open="emit('open', 'exams')" />
        <ActionTile label="Question bank" hint="Pick questions, make a test" :icon="Library" @open="emit('open', 'bank')" />
        <ActionTile label="Leaderboard" hint="Top students" :icon="Trophy" @open="emit('open', 'leaderboard')" />
        <ActionTile label="Paper maker" hint="PYQs and DPPs in Boarddeck" :icon="BookOpenCheck" href="/boarddeck" />
      </div>
    </section>

    <PushCard :owner="{ kind: 'staff' }" about="Notices for teachers and everyone pop up right away." />
    <TodayCard :institute-id="instituteId" @open="emit('open', $event)" />
  </div>
</template>
