<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import {
  BookOpenCheck, Building2, CalendarCheck, CalendarDays, FileText, GraduationCap, House, IndianRupee, KeyRound, Library, ListChecks, Megaphone, PhoneCall, ReceiptText, ShieldCheck, Smartphone, Trophy, Users,
} from "lucide-vue-next"
import WorkspaceShell from "@/components/workspace/WorkspaceShell.vue"
import ActionTile from "@/components/workspace/ActionTile.vue"
import TodayCard from "@/components/workspace/TodayCard.vue"
import PushCard from "@/components/workspace/PushCard.vue"
import TimetablePanel from "@/components/workspace/TimetablePanel.vue"
import NoticesPanel from "@/components/workspace/NoticesPanel.vue"
import { useWorkspaceTab } from "@/components/workspace/useWorkspaceTab"
import type { NavGroup } from "@/components/workspace/types"
import InstituteHome from "@/components/institute/InstituteHome.vue"
import StudentsPanel from "@/components/institute/StudentsPanel.vue"
import StudentResultsPanel from "@/components/institute/StudentResultsPanel.vue"
import EnquiriesPanel from "@/components/institute/EnquiriesPanel.vue"
import TeachersPanel from "@/components/institute/TeachersPanel.vue"
import AccessCodeForm from "@/components/institute/AccessCodeForm.vue"
import AttendancePanel from "@/components/institute/AttendancePanel.vue"
import ExamsPanel from "@/components/institute/ExamsPanel.vue"
import QuestionBankPanel from "@/components/institute/QuestionBankPanel.vue"
import LeaderboardPanel from "@/components/institute/LeaderboardPanel.vue"
import MaterialsPanel from "@/components/institute/MaterialsPanel.vue"
import FeesPanel from "@/components/institute/FeesPanel.vue"
import ExpensesPanel from "@/components/institute/ExpensesPanel.vue"
import InstituteProfileCard from "@/components/institute/InstituteProfileCard.vue"
import OurAppPanel from "@/components/institute/OurAppPanel.vue"
import PlanBilling from "@/components/institute/PlanBilling.vue"
import TeamPanel from "@/components/institute/TeamPanel.vue"
import { appBrand, belongsHere, signedOutPage } from "@/lib/brand"
import { platformApiUrl } from "@/lib/platformApi"
import { BILLING_ENABLED } from "@/config/features"
import { refreshSession, SIGN_OUT_FAILED, signOutStaff, useSession } from "@/lib/useSession"
import PortalToast from "@/components/workspace/PortalToast.vue"
import { useToast } from "@/components/institute/useToast"

type Role = "OWNER" | "ADMIN" | "CONDUCTOR" | "VIEWER"
type SessionInfo = {
  user: { id: string; email: string; name: string }
  memberships: { id: string; role: Role; institute: { id: string; name: string; slug: string } }[]
  needsCode?: boolean
}

const MANAGER_MENU: NavGroup[] = [
  { items: [{ id: "home", label: "Home", icon: House }] },
  { label: "People", items: [{ id: "students", label: "Students", icon: Users }, { id: "enquiries", label: "Enquiries", icon: PhoneCall }, { id: "teachers", label: "Teachers", icon: GraduationCap }] },
  { label: "Every day", items: [{ id: "attendance", label: "Attendance", icon: CalendarCheck }, { id: "timetable", label: "Timetable", icon: CalendarDays }, { id: "notices", label: "Notices", icon: Megaphone }] },
  { label: "Tests and notes", items: [
    { id: "exams", label: "Exams & results", icon: ListChecks }, { id: "bank", label: "Question bank", icon: Library },
    { id: "leaderboard", label: "Leaderboard", icon: Trophy }, { id: "notes", label: "Study notes", icon: FileText },
    { id: "boarddeck", label: "Boarddeck", icon: BookOpenCheck, href: "/boarddeck" },
  ] },
  { label: "Money", items: [{ id: "fees", label: "Fees", icon: IndianRupee }, { id: "expenses", label: "Expenses", icon: ReceiptText }] },
  { label: "Settings", items: [{ id: "profile", label: "Institute profile", icon: Building2 }, { id: "app", label: "Our app", icon: Smartphone }, { id: "team", label: "Team access", icon: ShieldCheck }] },
]

const route = useRoute()
const router = useRouter()
const session = ref<SessionInfo | null>(null)
const loading = ref(true)
const error = ref("")
const instituteId = ref("")
const attendancePanel = ref<InstanceType<typeof AttendancePanel> | null>(null)

const membership = computed(() => session.value?.memberships.find((item) => item.institute.id === instituteId.value) || null)
const instituteName = computed(() => membership.value?.institute.name || "")
const isManager = computed(() => membership.value?.role === "OWNER" || membership.value?.role === "ADMIN")
const isTeacher = computed(() => membership.value?.role === "CONDUCTOR")
const { isFounder } = useSession()
const groups = computed<NavGroup[]>(() => {
  if (isManager.value) return isFounder.value && !appBrand
    ? [...MANAGER_MENU, { label: "Examnix", items: [{ id: "founder", label: "Founder page", icon: KeyRound, href: "/admin" }] }]
    : MANAGER_MENU
  return [
    { items: [
      { id: "home", label: "Home", icon: House }, { id: "exams", label: "Exams & results", short: "Results", icon: ListChecks },
      { id: "students", label: "Students", icon: Users }, { id: "notices", label: "Notices", icon: Megaphone },
    ] },
    { label: "More", items: [{ id: "boarddeck", label: "Boarddeck", icon: BookOpenCheck, href: "/boarddeck" }] },
  ]
})
const primary = computed(() => isManager.value ? ["home", "students", "attendance", "fees"] : ["home", "exams", "students", "notices"])
const pages = computed(() => groups.value.flatMap((group) => group.items).filter((item) => !item.href).map((item) => item.id))

function mayLeave(): boolean {
  return !attendancePanel.value?.hasUnsavedChanges() || window.confirm("You have unsaved attendance. Leave without saving?")
}
const { tab, detail, go, clear } = useWorkspaceTab(pages, mayLeave)
const studentId = detail("student")
const teacherId = detail("teacher")
const part = detail("part")
const enquiryId = detail("enquiry")
const adding = computed(() => route.query.action === "add")

function select(id: string) {
  void go(id)
}
async function changeInstitute(id: string) {
  if (id === instituteId.value || !mayLeave()) return
  // Leave the old institute's page first: its student or teacher does not exist in the new one.
  attendancePanel.value = null
  await router.replace({ query: tab.value === "home" ? {} : { tab: tab.value } })
  instituteId.value = id
  try { sessionStorage.setItem("examnix-institute", id) } catch { /* private mode */ }
  await nextTick()
}

async function loadSession() {
  loading.value = true
  error.value = ""
  try {
    const response = await fetch(platformApiUrl("/api/platform/me"), { credentials: "same-origin" })
    const result = await response.json() as SessionInfo & { error?: string }
    if (response.status === 401) {
      await router.replace("/platform/sign-in")
      return
    }
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
    result.memberships = result.memberships.filter((item) => belongsHere(item.institute.id))
    session.value = result
    let last = ""
    try { last = sessionStorage.getItem("examnix-institute") || "" } catch { /* private mode */ }
    instituteId.value = (result.memberships.find((item) => item.institute.id === last) || result.memberships[0])?.institute.id || ""
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

const { toast, showToast } = useToast()
async function signOut() {
  if (!mayLeave()) return
  try {
    await signOutStaff()
  } catch {
    return showToast(SIGN_OUT_FAILED)
  }
  attendancePanel.value = null
  await router.replace(signedOutPage)
}

async function renamed() {
  await refreshSession()
  const response = await fetch(platformApiUrl("/api/platform/me"), { credentials: "same-origin" })
  if (!response.ok) return
  const result = await response.json() as SessionInfo
  session.value = { ...result, memberships: result.memberships.filter((item) => belongsHere(item.institute.id)) }
}

onMounted(loadSession)
</script>

<template>
  <WorkspaceShell
    :groups="groups"
    :active="tab"
    :primary="primary"
    portal="Institute"
    :person="session?.user.name"
    :place="instituteName"
    :institutes="session?.memberships.map((item) => ({ id: item.institute.id, name: item.institute.name }))"
    :institute-id="instituteId"
    @select="select"
    @sign-out="signOut"
    @change-institute="changeInstitute"
  >
    <PortalToast :message="toast" />
    <div v-if="loading" class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true" aria-label="Loading your institute"><div v-for="n in 4" :key="n" class="h-32 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" /></div>
    <div v-else-if="error" class="mt-6 rounded-2xl bg-white p-5 ring-1 ring-redmargin/30" role="alert"><p class="text-sm text-redmargin">{{ error }}</p><button class="mt-3 min-h-[44px] rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="loadSession">Try again</button></div>
    <section v-else-if="!membership && session?.needsCode" class="mx-auto mt-6 max-w-lg rounded-2xl bg-white p-6 ring-1 ring-ink/[0.07]">
      <h2 class="font-display text-2xl font-bold">Enter your access code</h2>
      <p class="mb-5 mt-1 text-sm text-ink/70">Type the access code you got from Examnix to open your institute. You need it only this once.</p>
      <AccessCodeForm @joined="loadSession" />
    </section>
    <p v-else-if="!membership" class="mt-6 rounded-2xl bg-white p-6 text-ink/70 ring-1 ring-ink/[0.07]"><template v-if="appBrand">This account is not from {{ appBrand.name }}. Sign out and use another email, or ask the institute to invite</template><template v-else>You are not a member of an institute. Ask an institute owner to invite</template> this email: {{ session?.user.email }}</p>

    <template v-else-if="isManager">
      <InstituteHome v-if="tab === 'home'" :institute-id="instituteId" @open="(page, extra) => go(page, extra)" />
      <StudentsPanel v-else-if="tab === 'students'" :institute-id="instituteId" :institute-name="instituteName" :student-id="studentId" :start-add="adding" :enquiry-id="enquiryId" @open="(id) => go('students', id ? { student: id } : {})" @fees="(id) => go('fees', { student: id })" @started="clear('action', 'enquiry')" />
      <EnquiriesPanel v-else-if="tab === 'enquiries'" :institute-id="instituteId" :institute-name="instituteName" :start-add="adding" @started="clear('action')" @make-student="(id) => go('students', { action: 'add', enquiry: id })" @open-student="(id) => go('students', { student: id })" />
      <TeachersPanel v-else-if="tab === 'teachers'" :institute-id="instituteId" :institute-name="instituteName" :teacher-id="teacherId" :start-add="adding" @open="(id) => go('teachers', id ? { teacher: id } : {})" @pay="go('fees', { part: 'teachers' })" @started="clear('action')" />
      <AttendancePanel v-else-if="tab === 'attendance'" ref="attendancePanel" :institute-id="instituteId" :institute-name="instituteName" />
      <TimetablePanel v-else-if="tab === 'timetable'" :institute-id="instituteId" />
      <NoticesPanel v-else-if="tab === 'notices'" :institute-id="instituteId" :start-add="adding" @started="clear('action')" />
      <ExamsPanel v-else-if="tab === 'exams'" :institute-id="instituteId" can-publish :start-add="adding" @started="clear('action')" />
      <QuestionBankPanel v-else-if="tab === 'bank'" :institute-id="instituteId" can-delete />
      <LeaderboardPanel v-else-if="tab === 'leaderboard'" :institute-id="instituteId" />
      <MaterialsPanel v-else-if="tab === 'notes'" :institute-id="instituteId" />
      <FeesPanel v-else-if="tab === 'fees'" :key="part" :institute-id="instituteId" :institute-name="instituteName" :is-owner="membership.role === 'OWNER'" :student-id="studentId" :start-part="part === 'teachers' ? 'teachers' : 'students'" />
      <ExpensesPanel v-else-if="tab === 'expenses'" :institute-id="instituteId" :is-owner="membership.role === 'OWNER'" :start-add="adding" @started="clear('action')" @open="go($event)" />
      <template v-else-if="tab === 'profile'">
        <InstituteProfileCard :institute-id="instituteId" :is-owner="membership.role === 'OWNER'" @renamed="renamed" />
        <PlanBilling v-if="BILLING_ENABLED" :institute-id="instituteId" />
      </template>
      <OurAppPanel v-else-if="tab === 'app'" :institute-id="instituteId" />
      <TeamPanel v-else-if="tab === 'team'" :institute-id="instituteId" :is-owner="membership.role === 'OWNER'" @open-teachers="go('teachers')" />
    </template>

    <!-- Viewers, and teachers who open the institute page instead of their own portal -->
    <template v-else>
      <template v-if="tab === 'home'">
        <div class="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
          <ActionTile v-if="isTeacher" label="Teacher portal" hint="Attendance, notes and more" :icon="Building2" to="/teacher" />
          <ActionTile label="Exams & results" hint="Marks and Excel reports" :icon="ListChecks" @open="go('exams')" />
          <ActionTile label="Students" hint="Results of each student" :icon="Users" @open="go('students')" />
          <ActionTile v-if="!isTeacher" label="Boarddeck" hint="PYQs and mock papers" :icon="BookOpenCheck" href="/boarddeck" />
        </div>
        <PushCard :owner="{ kind: 'staff' }" about="Notices from your institute pop up right away." />
        <TodayCard :institute-id="instituteId" :show-lectures="false" @open="go($event)" />
      </template>
      <ExamsPanel v-else-if="tab === 'exams'" :institute-id="instituteId" :can-publish="isTeacher" />
      <StudentResultsPanel v-else-if="tab === 'students'" :institute-id="instituteId" :teacher="isTeacher" :attendance-allowed="!isTeacher" :student-id="studentId" @open="(id) => go('students', id ? { student: id } : {})" />
      <NoticesPanel v-else-if="tab === 'notices'" :institute-id="instituteId" />
    </template>
  </WorkspaceShell>
</template>
