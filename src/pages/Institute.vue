<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import ExcelJS from "exceljs"
import { useRouter } from "vue-router"
import AppNav from "@/components/AppNav.vue"
import PlanBilling from "@/components/institute/PlanBilling.vue"
import InstituteTabs from "@/components/institute/InstituteTabs.vue"
import StudentsPanel from "@/components/institute/StudentsPanel.vue"
import TeachersPanel from "@/components/institute/TeachersPanel.vue"
import AttendancePanel from "@/components/institute/AttendancePanel.vue"
import FeesPanel from "@/components/institute/FeesPanel.vue"
import QuestionBankPanel from "@/components/institute/QuestionBankPanel.vue"
import InstituteProfileCard from "@/components/institute/InstituteProfileCard.vue"
import { CalendarCheck, GraduationCap, House, IndianRupee, Library, Users } from "lucide-vue-next"
import { platformApiUrl } from "@/lib/platformApi"
import { BILLING_ENABLED } from "@/config/features"
import { refreshSession } from "@/lib/useSession"

type Role = "OWNER" | "ADMIN" | "CONDUCTOR" | "VIEWER"
type InstituteMembership = {
  id: string
  role: Role
  institute: { id: string; name: string; slug: string; createdAt?: string }
}
type SessionInfo = {
  user: { id: string; email: string; name: string }
  memberships: InstituteMembership[]
}
type ExamSummary = {
  id: string
  title: string
  subject: string
  standard: string | null
  batch: string | null
  conductorName: string
  conductorEmail: string
  durationMinutes: number
  startsAt: string
  endsAt: string
  maxAttempts: number
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED"
  archivedAt: string | null
  createdAt: string
  _count: { attempts: number }
}
type StudentSummary = {
  id: string
  externalId: string | null
  name: string
  standard: string
  batch: string | null
  rollNumber: string | null
  email: string | null
  academicYear?: string | null
  subjects?: string[]
  isActive?: boolean
  accessCodeMasked?: string | null
  accessCodeExpiresAt?: string | null
  lastAccessedAt?: string | null
}
type MemberSummary = {
  id: string
  role: Role
  status: "ACTIVE" | "REVOKED"
  user: { id: string; email: string; name: string }
}
type LeaderboardEntry = {
  id: string
  name: string
  standard: string
  batch: string | null
  points: number
  completedExams: number
  correctAnswers: number
  rank: number
}
type AttemptSummary = {
  id: string
  studentProfileId: string | null
  studentName: string
  standard: string
  rollNumber: string
  batch: string | null
  email: string | null
  attemptNumber: number
  status: string
  submittedAt: string | null
  marksObtained: number | null
  maximumMarks: number | null
  percentage: number | null
  accuracy: number | null
  correctCount: number | null
  incorrectCount: number | null
  unattemptedCount: number | null
}
type StudentHistory = StudentSummary & {
  totalExamsAttempted: number
  averagePercentage: number
  averageMarks: number
  highestMarks: number
  latestMarks: number | null
  highestPercentage: number
  latestPercentage: number | null
  subjectPerformance: { subject: string; attempts: number; averageMarks: number; averagePercentage: number }[]
  attempts: (AttemptSummary & { exam: { id: string; title: string; subject: string } })[]
}
type TeacherAssignmentSummary = {
  id: string
  standard: string
  subject: string
  batch: string | null
  user: { id: string; name: string; email: string }
}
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

const router = useRouter()
const session = ref<SessionInfo | null>(null)
const loading = ref(true)
const error = ref("")
const selectedInstituteId = ref("")
const exams = ref<ExamSummary[]>([])
const instituteSubjects = ref<string[]>([])
const examCursor = ref<string | null>(null)
const loadingExams = ref(false)
const students = ref<StudentSummary[]>([])
const studentSearch = ref("")
const studentStandardFilter = ref("all")
const bulkStudentCodes = ref<{ studentId: string; studentName: string; accessCode: string; expiresAt: string }[]>([])
const studentCodeQueue = ref<{ studentId: string; studentName: string; standard: string; rollNumber: string; batch: string; accessCode: string; expiresAt: string }[]>([])
const studentStandards = computed(() => [...new Set(students.value.map((student) => student.standard.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
const filteredStudents = computed(() => {
  const query = studentSearch.value.toLocaleLowerCase()
  return students.value.filter((student) => {
    const matchesName = !query || student.name.toLocaleLowerCase().includes(query)
    const matchesStandard = studentStandardFilter.value === "all" || student.standard === studentStandardFilter.value
    return matchesName && matchesStandard
  })
})
const teacherAssignments = ref<TeacherAssignmentSummary[]>([])
const instituteMaterials = ref<InstituteMaterial[]>([])
const teacherSearch = ref("")
const teacherStandardFilter = ref("all")
const materialSearch = ref("")
const materialStandardFilter = ref("all")
const teacherStandards = computed(() => [...new Set(teacherAssignments.value.map((assignment) => assignment.standard.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
const filteredTeacherAssignments = computed(() => {
  const query = teacherSearch.value.toLocaleLowerCase()
  return teacherAssignments.value.filter((assignment) => (!query || `${assignment.user.name} ${assignment.subject}`.toLocaleLowerCase().includes(query)) && (teacherStandardFilter.value === "all" || assignment.standard === teacherStandardFilter.value))
})
const materialStandards = computed(() => [...new Set(instituteMaterials.value.map((note) => note.standard.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
const filteredInstituteMaterials = computed(() => {
  const query = materialSearch.value.toLocaleLowerCase()
  return instituteMaterials.value.filter((note) => (!query || `${note.title} ${note.teacherName || ""} ${note.subject}`.toLocaleLowerCase().includes(query)) && (materialStandardFilter.value === "all" || note.standard === materialStandardFilter.value))
})
const leaderboard = ref<LeaderboardEntry[]>([])
const leaderboardTotal = ref(0)
const loadingLeaderboard = ref(false)
const members = ref<MemberSummary[]>([])
const selectedExam = ref<ExamSummary | null>(null)
const examAttempts = ref<AttemptSummary[]>([])
const selectedStudent = ref<StudentHistory | null>(null)
const loadingDetails = ref(false)
const selectedSubject = ref("all")
const reportBatch = ref("")
const filterTitle = ref("")
const filterBatch = ref("")
const filterStandard = ref("")
const filterConductor = ref("")
const filterDateFrom = ref("")
const filterDateTo = ref("")
const inviteEmail = ref("")
const inviteRole = ref<"CONDUCTOR" | "VIEWER" | "ADMIN">("CONDUCTOR")
const inviteBusy = ref(false)
const inviteMessage = ref("")
const newStudentCode = ref("")
const newStudentCodeMessage = ref("Student code (copy and give to student):")
const newStudentCodeStudentId = ref("")
const studentActionBusyId = ref("")
const teacherAssignmentForm = ref({ teacherId: "", standard: "", subject: "", batch: "" })
const exportBusy = ref(false)
const planBilling = ref<InstanceType<typeof PlanBilling> | null>(null)
const fixedSubjects = [
  { label: "All Exams", value: "all" },
  { label: "Physics", value: "__category__:physics" },
  { label: "Chemistry", value: "__category__:chemistry" },
  { label: "Mathematics", value: "__category__:math" },
  { label: "Biology", value: "__category__:biology" },
  { label: "Full Mock Tests", value: "__category__:mock" },
]
const subjectTabs = computed(() => {
  const known = new Set(fixedSubjects.map((subject) => subject.label.toLowerCase()))
  const custom = [...new Set(instituteSubjects.value)]
    .filter((subject) => !known.has(subject.toLowerCase()))
    .map((subject) => ({ label: subject, value: subject }))
  return [...fixedSubjects, ...custom]
})
const studentTrend = computed(() => {
  const attempts = selectedStudent.value?.attempts || []
  return attempts.map((attempt, index) => {
    const previous = attempts[index + 1]
    return {
      ...attempt,
      change: previous?.percentage != null && attempt.percentage != null
        ? Math.round((attempt.percentage - previous.percentage) * 100) / 100
        : null,
    }
  })
})
const selectedMembership = computed(() => session.value?.memberships.find((membership) => membership.institute.id === selectedInstituteId.value) || null)
const canManageTeam = computed(() => selectedMembership.value?.role === "OWNER" || selectedMembership.value?.role === "ADMIN")
const canManageStudents = canManageTeam
const canPublish = computed(() => ["OWNER", "ADMIN", "CONDUCTOR"].includes(selectedMembership.value?.role || ""))
const workspaceTabs = [
  { id: "home", label: "Home", icon: House },
  { id: "students", label: "Students", icon: Users },
  { id: "attendance", label: "Attendance", icon: CalendarCheck },
  { id: "fees", label: "Fees", icon: IndianRupee },
  { id: "bank", label: "Question bank", short: "Q bank", icon: Library },
  { id: "teachers", label: "Teachers", icon: GraduationCap },
]
const activeTab = ref("home")
const attendancePanel = ref<InstanceType<typeof AttendancePanel> | null>(null)
type TodayAttendance = { sheets: number; present: number; absent: number }
const todayAttendance = ref<TodayAttendance | null>(null)
const studentAttendance = ref<{ overall: { percent: number | null; lectures: number; absent: number } } | null>(null)
type FeeSummary = { collected: number; pending: number; overdueCount: number; students: number }
const feeSummary = ref<FeeSummary | null>(null)
const studentFeeBalance = ref<{ balance: number; status: string } | null>(null)
async function loadFeeSummary() {
  feeSummary.value = null
  if (!canManageTeam.value || !selectedInstituteId.value) return
  try {
    feeSummary.value = await apiJson<FeeSummary>(instituteUrl("/fees/summary"))
  } catch {
    // The card simply stays hidden if fees can't be loaded.
  }
}
function changeTab(tab: string) {
  if (activeTab.value === "attendance" && attendancePanel.value?.hasUnsavedChanges() &&
    !window.confirm("You have unsaved attendance. Leave without saving?")) return
  activeTab.value = tab
}
async function loadTodayAttendance() {
  todayAttendance.value = null
  if (!canManageTeam.value || !selectedInstituteId.value) return
  try {
    const today = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const result = await apiJson<{ sessions: { presentCount: number; lateCount: number; absentCount: number }[] }>(
      instituteUrl(`/attendance/sessions?from=${today}&to=${today}`),
    )
    todayAttendance.value = {
      sheets: result.sessions.length,
      present: result.sessions.reduce((sum, item) => sum + item.presentCount + item.lateCount, 0),
      absent: result.sessions.reduce((sum, item) => sum + item.absentCount, 0),
    }
  } catch {
    // The card simply stays hidden if attendance can't be loaded.
  }
}
watch(canManageTeam, (canManage) => { if (!canManage) activeTab.value = "home" })
watch(activeTab, (tab) => {
  window.scrollTo({ top: 0, behavior: "smooth" })
  // People may have changed in another tab: refresh the lists Home shows.
  if (tab === "home" && selectedInstituteId.value) {
    void loadStudents()
    if (canManageTeam.value) {
      void loadTodayAttendance()
      void loadFeeSummary()
      void loadMembers()
      void loadTeacherAssignments()
    }
  }
})
const activeTeachers = computed(() => members.value.filter((member) => member.role === "CONDUCTOR" && member.status === "ACTIVE"))

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(platformApiUrl(url), { credentials: "same-origin", ...init })
  const result = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

function instituteUrl(path: string): string {
  return `/api/platform/institutes/${encodeURIComponent(selectedInstituteId.value)}${path}`
}

async function loadSession() {
  loading.value = true
  error.value = ""
  try {
    const result = await apiJson<SessionInfo>("/api/platform/me")
    session.value = result
    selectedInstituteId.value = result.memberships[0]?.institute.id || ""
    if (selectedInstituteId.value) await refreshInstitute()
  } catch (reason) {
    if (reason instanceof Error && reason.message.toLowerCase().includes("sign in")) {
      await router.replace("/platform/sign-in")
      return
    }
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

function filterParams(cursor?: string | null): URLSearchParams {
  const params = new URLSearchParams({ limit: "100" })
  if (selectedSubject.value !== "all") params.set("subject", selectedSubject.value)
  if (filterTitle.value.trim()) params.set("title", filterTitle.value.trim())
  if (filterBatch.value.trim()) params.set("batch", filterBatch.value.trim())
  if (filterStandard.value.trim()) params.set("standard", filterStandard.value.trim())
  if (filterConductor.value.trim()) params.set("conductor", filterConductor.value.trim())
  if (filterDateFrom.value) params.set("dateFrom", filterDateFrom.value)
  if (filterDateTo.value) params.set("dateTo", filterDateTo.value)
  if (cursor) params.set("cursor", cursor)
  return params
}

async function loadExams(append = false) {
  if (!selectedInstituteId.value) return
  loadingExams.value = true
  error.value = ""
  try {
    const cursor = append ? examCursor.value : null
    const result = await apiJson<{ exams: ExamSummary[]; nextCursor: string | null }>(
      `${instituteUrl("/exams")}?${filterParams(cursor).toString()}`,
    )
    exams.value = append ? [...exams.value, ...result.exams] : result.exams
    examCursor.value = result.nextCursor
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loadingExams.value = false
  }
}

async function loadStudents() {
  if (!selectedInstituteId.value) return
  try {
    const result = await apiJson<{ students: StudentSummary[] }>(
      `/api/platform/students?instituteId=${encodeURIComponent(selectedInstituteId.value)}`,
    )
    students.value = result.students
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadTeacherAssignments() {
  if (!selectedInstituteId.value || !canManageTeam.value) {
    teacherAssignments.value = []
    return
  }
  try {
    const result = await apiJson<{ assignments: TeacherAssignmentSummary[] }>(instituteUrl("/teacher-assignments"))
    teacherAssignments.value = result.assignments
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadInstituteMaterials() {
  if (!selectedInstituteId.value || !canManageTeam.value) {
    instituteMaterials.value = []
    return
  }
  try {
    const result = await apiJson<{ notes: InstituteMaterial[] }>(instituteUrl("/study-materials"))
    instituteMaterials.value = result.notes
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadLeaderboard() {
  if (!selectedInstituteId.value || !canManageTeam.value) {
    leaderboard.value = []
    leaderboardTotal.value = 0
    return
  }
  loadingLeaderboard.value = true
  try {
    const result = await apiJson<{ leaderboard: LeaderboardEntry[]; totalStudents: number }>(
      instituteUrl("/leaderboard"),
    )
    leaderboard.value = result.leaderboard
    leaderboardTotal.value = result.totalStudents
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loadingLeaderboard.value = false
  }
}

async function loadSubjects() {
  if (!selectedInstituteId.value) return
  try {
    const result = await apiJson<{ subjects: string[] }>(instituteUrl("/subjects"))
    instituteSubjects.value = result.subjects
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadMembers() {
  if (!selectedInstituteId.value || !canManageTeam.value) {
    members.value = []
    return
  }
  try {
    const result = await apiJson<{ members: MemberSummary[] }>(instituteUrl("/members"))
    members.value = result.members
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function refreshInstitute() {
  selectedExam.value = null
  selectedStudent.value = null
  await Promise.all([
    loadExams(),
    loadStudents(),
    loadMembers(),
    loadSubjects(),
    loadLeaderboard(),
    loadTeacherAssignments(),
    loadInstituteMaterials(),
    loadTodayAttendance(),
    loadFeeSummary(),
  ])
}

async function applyFilters() {
  examCursor.value = null
  await loadExams()
}

async function selectSubject(value: string) {
  selectedSubject.value = value
  examCursor.value = null
  await loadExams()
}

async function selectExam(exam: ExamSummary) {
  selectedExam.value = exam
  selectedStudent.value = null
  loadingDetails.value = true
  error.value = ""
  try {
    const result = await apiJson<{ attempts: AttemptSummary[] }>(instituteUrl(`/exams/${encodeURIComponent(exam.id)}/results`))
    examAttempts.value = result.attempts
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loadingDetails.value = false
  }
}

async function selectStudent(student: StudentSummary) {
  selectedExam.value = null
  selectedStudent.value = null
  studentAttendance.value = null
  studentFeeBalance.value = null
  loadingDetails.value = true
  error.value = ""
  try {
    const result = await apiJson<{ student: StudentHistory }>(instituteUrl(`/students/${encodeURIComponent(student.id)}`))
    selectedStudent.value = result.student
    apiJson<typeof studentAttendance.value>(instituteUrl(`/attendance/students/${encodeURIComponent(student.id)}`))
      .then((summary) => { if (selectedStudent.value?.id === student.id) studentAttendance.value = summary })
      .catch(() => { /* attendance is optional here */ })
    if (canManageTeam.value) {
      apiJson<{ total: { balance: number; status: string }; fees: unknown[] }>(instituteUrl(`/fees/students/${encodeURIComponent(student.id)}`))
        .then((ledger) => { if (selectedStudent.value?.id === student.id && ledger.fees.length) studentFeeBalance.value = ledger.total })
        .catch(() => { /* fees are optional here */ })
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loadingDetails.value = false
  }
}

async function inviteMember() {
  if (!selectedInstituteId.value) return
  inviteBusy.value = true
  error.value = ""
  inviteMessage.value = ""
  try {
    const result = await apiJson<{ email: string }>(instituteUrl("/invitations"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: inviteEmail.value, role: inviteRole.value }),
    })
    inviteMessage.value = `Invitation sent to ${result.email}.`
    inviteEmail.value = ""
    await loadMembers()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    inviteBusy.value = false
  }
}

async function updateMember(member: MemberSummary, changes: { role?: Role; status?: "ACTIVE" | "REVOKED" }) {
  try {
    await apiJson(instituteUrl(`/members/${encodeURIComponent(member.id)}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    })
    await loadMembers()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
    await loadMembers()
  }
}

async function bulkGenerateStudentCodes() {
  if (!selectedInstituteId.value) return
  studentActionBusyId.value = "bulk"
  error.value = ""
  bulkStudentCodes.value = []
  try {
    const result = await apiJson<{ codes: typeof bulkStudentCodes.value }>(
      instituteUrl("/students/bulk-access-codes"),
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    )
    bulkStudentCodes.value = result.codes
    const studentById = new Map(students.value.map((student) => [student.id, student]))
    for (const code of result.codes) {
      const student = studentById.get(code.studentId)
      queueStudentCode(code.studentId, code.studentName, student?.standard || "", student?.rollNumber || "", student?.batch || "", code.accessCode, code.expiresAt)
    }
    await loadStudents()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    studentActionBusyId.value = ""
  }
}

async function revokeStudentCode(student: StudentSummary) {
  if (!window.confirm(`Revoke ${student.name}'s student access code and sign out active portal sessions?`)) return
  studentActionBusyId.value = student.id
  error.value = ""
  try {
    await apiJson(instituteUrl(`/students/${encodeURIComponent(student.id)}/revoke-code`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    await loadStudents()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    studentActionBusyId.value = ""
  }
}

async function setStudentActive(student: StudentSummary) {
  studentActionBusyId.value = student.id
  error.value = ""
  try {
    await apiJson(instituteUrl(`/students/${encodeURIComponent(student.id)}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !student.isActive }),
    })
    await loadStudents()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    studentActionBusyId.value = ""
  }
}

async function createTeacherAssignment() {
  if (!selectedInstituteId.value) return
  error.value = ""
  try {
    await apiJson(instituteUrl("/teacher-assignments"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(teacherAssignmentForm.value),
    })
    teacherAssignmentForm.value = { teacherId: "", standard: "", subject: "", batch: "" }
    await loadTeacherAssignments()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function deleteTeacherAssignment(assignment: TeacherAssignmentSummary) {
  if (!window.confirm(`Remove ${assignment.user.name}'s ${assignment.standard} · ${assignment.subject} assignment?`)) return
  try {
    await apiJson(instituteUrl(`/teacher-assignments/${encodeURIComponent(assignment.id)}`), { method: "DELETE" })
    await loadTeacherAssignments()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function moderateMaterial(note: InstituteMaterial, status: InstituteMaterial["status"]) {
  try {
    await apiJson(instituteUrl(`/study-materials/${encodeURIComponent(note.id)}/status`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
    await loadInstituteMaterials()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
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
      platformApiUrl(instituteUrl(`/study-materials/${encodeURIComponent(note.id)}/file`)),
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

async function copyCode(code: string) {
  await navigator.clipboard.writeText(code)
}

function queueStudentCode(studentId: string, studentName: string, standard: string, rollNumber: string, batch: string, accessCode: string, expiresAt: string) {
  studentCodeQueue.value = [
    ...studentCodeQueue.value.filter((entry) => entry.studentId !== studentId),
    { studentId, studentName, standard, rollNumber, batch, accessCode, expiresAt },
  ]
}

async function downloadStudentCodes() {
  if (!studentCodeQueue.value.length) return
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("Student codes")
  sheet.columns = [
    { header: "Student name", key: "studentName", width: 26 },
    { header: "Standard", key: "standard", width: 16 },
    { header: "Roll number", key: "rollNumber", width: 18 },
    { header: "Batch", key: "batch", width: 20 },
    { header: "Student access code", key: "accessCode", width: 42 },
    { header: "Code expires", key: "expiresAt", width: 24 },
  ]
  for (const entry of studentCodeQueue.value) {
    sheet.addRow({ ...entry, expiresAt: entry.expiresAt ? new Date(entry.expiresAt).toLocaleString() : "" })
  }
  sheet.views = [{ state: "frozen", ySplit: 1 }]
  sheet.autoFilter = { from: "A1", to: "F1" }
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F5FE0" } }
  const buffer = await workbook.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = "student-access-codes.xlsx"
  anchor.click()
  URL.revokeObjectURL(url)
}

async function regenerateStudentCode(student: StudentSummary) {
  if (!window.confirm(`Generate a new access code for ${student.name}? Their old code will stop working.`)) return
  studentActionBusyId.value = student.id
  error.value = ""
  try {
    const result = await apiJson<{ accessCode: string }>(
      instituteUrl(`/students/${encodeURIComponent(student.id)}/access-code`),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    )
    newStudentCode.value = result.accessCode
    newStudentCodeMessage.value = `New code for ${student.name}; the old code no longer works:`
    newStudentCodeStudentId.value = student.id
    queueStudentCode(student.id, student.name, student.standard, student.rollNumber || "", student.batch || "", result.accessCode, student.accessCodeExpiresAt || "")
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    studentActionBusyId.value = ""
  }
}

async function deleteStudent(student: StudentSummary) {
  if (!window.confirm(`Delete ${student.name}'s student profile? Past exam attempts and results will be preserved but detached from this profile.`)) return
  studentActionBusyId.value = student.id
  error.value = ""
  try {
    await apiJson(instituteUrl(`/students/${encodeURIComponent(student.id)}`), {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    students.value = students.value.filter((candidate) => candidate.id !== student.id)
    if (selectedStudent.value?.id === student.id) selectedStudent.value = null
    if (newStudentCodeStudentId.value === student.id) {
      newStudentCode.value = ""
      newStudentCodeStudentId.value = ""
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    studentActionBusyId.value = ""
  }
}

async function copyStudentCode() {
  if (!newStudentCode.value) return
  await navigator.clipboard.writeText(newStudentCode.value)
}

async function archiveExam(exam: ExamSummary) {
  if (!window.confirm(`Archive "${exam.title}"? It will remain in institute history.`)) return
  try {
    await apiJson(instituteUrl(`/exams/${encodeURIComponent(exam.id)}/archive`), { method: "POST" })
    await loadExams()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function downloadReport(params: Record<string, string>) {
  if (!selectedInstituteId.value) return
  exportBusy.value = true
  error.value = ""
  try {
    const query = new URLSearchParams(params)
    const response = await fetch(platformApiUrl(`${instituteUrl("/exports")}?${query.toString()}`), { credentials: "same-origin" })
    if (!response.ok) {
      const result = await response.json() as { error?: string }
      throw new Error(result.error || `Could not download report (${response.status}).`)
    }
    const blob = await response.blob()
    const disposition = response.headers.get("Content-Disposition") || ""
    const filename = /filename="([^"]+)"/i.exec(disposition)?.[1] || "examnix-report.xlsx"
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    exportBusy.value = false
  }
}

async function exportSubjectReport() {
  if (selectedSubject.value === "all") {
    await downloadReport({ kind: "history" })
    return
  }
  await downloadReport({ kind: "subject", subject: selectedSubject.value })
}

async function signOut() {
  await fetch(platformApiUrl("/api/platform/auth/logout"), { method: "POST", credentials: "same-origin" })
  void refreshSession()
  await router.replace("/platform/sign-in")
}

function dateTime(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : "—"
}

onMounted(loadSession)
</script>

<template>
  <div class="paper-page min-h-screen pt-28 text-ink" :class="canManageTeam ? 'pb-28 sm:pb-16' : 'pb-16'">
    <AppNav />
    <main class="mx-auto max-w-6xl px-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-[0.25em] text-pen">Institute workspace · Assessment operations</p>
          <h1 class="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Your exams, in one place <span class="paper-sticker ml-1 text-2xl" aria-hidden="true">📋</span></h1>
          <p class="mt-2 max-w-2xl text-sm leading-relaxed text-ink/60">Manage exam schedules, student access and performance reports from your institute workspace.</p>
          <p v-if="session" class="mt-2 text-xs text-ink/50">Signed in as {{ session.user.name }} · {{ session.user.email }}</p>
        </div>
        <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <select v-if="session?.memberships.length" v-model="selectedInstituteId" class="min-h-[40px] min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-3 py-2 text-sm sm:flex-none" @change="refreshInstitute">
            <option v-for="membership in session.memberships" :key="membership.institute.id" :value="membership.institute.id">{{ membership.institute.name }} · {{ membership.role }}</option>
          </select>
          <RouterLink v-if="selectedMembership?.role === 'CONDUCTOR'" to="/teacher" class="inline-flex min-h-[40px] items-center rounded-xl bg-pen px-4 py-2 text-sm font-bold text-white">Teacher Portal</RouterLink>
          <a v-if="session?.memberships.length" href="/boarddeck" class="inline-flex min-h-[40px] items-center rounded-xl bg-pen/10 px-4 py-2 text-sm font-bold text-pen ring-1 ring-pen/25 hover:bg-pen/15" title="PYQs, mock papers and (for owners, admins and teachers) the question paper / DPP generator">Open Boarddeck</a>
          <button class="min-h-[40px] rounded-xl border-2 border-ink/12 px-4 py-2 text-sm font-bold text-ink/70 hover:border-ink/30" @click="signOut">Sign out</button>
        </div>
      </div>

      <p v-if="loading" class="mt-8 rounded-xl bg-white p-5 text-ink/60">Loading your institute data…</p>
      <p v-else-if="error" class="mt-6 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ error }}</p>
      <template v-else-if="session && selectedInstituteId">
        <InstituteTabs v-if="canManageTeam" :model-value="activeTab" :tabs="workspaceTabs" @update:model-value="changeTab" />
        <AttendancePanel v-if="canManageTeam && activeTab === 'attendance'" ref="attendancePanel" :institute-id="selectedInstituteId" :institute-name="selectedMembership?.institute.name || ''" />
        <StudentsPanel v-if="canManageTeam && activeTab === 'students'" :institute-id="selectedInstituteId" :institute-name="selectedMembership?.institute.name || ''" @changed="planBilling?.reload()" />
        <FeesPanel v-if="canManageTeam && activeTab === 'fees'" :institute-id="selectedInstituteId" :institute-name="selectedMembership?.institute.name || ''" :is-owner="selectedMembership?.role === 'OWNER'" />
        <QuestionBankPanel v-if="canManageTeam && activeTab === 'bank'" :institute-id="selectedInstituteId" :can-delete="canManageTeam" />
        <TeachersPanel v-if="canManageTeam && activeTab === 'teachers'" :institute-id="selectedInstituteId" :institute-name="selectedMembership?.institute.name || ''" />
        <template v-if="activeTab === 'home'">
        <section class="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <article class="rounded-xl bg-white p-4 ring-1 ring-ink/[0.07]"><p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Loaded historical exams</p><p class="mt-1 font-display text-3xl font-bold">{{ exams.length }}</p></article>
          <article class="rounded-xl bg-white p-4 ring-1 ring-ink/[0.07]"><p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Student profiles</p><p class="mt-1 font-display text-3xl font-bold">{{ students.length }}</p></article>
          <article class="col-span-2 rounded-xl bg-white p-4 ring-1 ring-ink/[0.07] sm:col-span-1"><p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Your institute role</p><p class="mt-2 font-display text-xl font-bold">{{ selectedMembership?.role }}</p></article>
        </section>

        <button
          v-if="todayAttendance"
          class="mt-6 flex w-full items-center gap-4 rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-ink/[0.07] hover:ring-pen/40"
          @click="changeTab('attendance')"
        >
          <span class="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-hlgreen/50"><CalendarCheck class="h-6 w-6" aria-hidden="true" /></span>
          <span class="min-w-0 flex-1">
            <span class="block font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">Today's attendance</span>
            <span v-if="todayAttendance.sheets" class="block font-bold">{{ todayAttendance.sheets }} lecture{{ todayAttendance.sheets === 1 ? "" : "s" }} marked · {{ todayAttendance.present }} present · <span :class="todayAttendance.absent ? 'text-redmargin' : ''">{{ todayAttendance.absent }} absent</span></span>
            <span v-else class="block font-bold">Nothing marked yet today</span>
          </span>
          <span class="shrink-0 rounded-xl bg-pen px-4 py-2.5 text-sm font-bold text-white">Take attendance</span>
        </button>

        <button
          v-if="feeSummary"
          class="mt-3 flex w-full items-center gap-4 rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-ink/[0.07] hover:ring-pen/40"
          @click="changeTab('fees')"
        >
          <span class="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-hlyellow/60"><IndianRupee class="h-6 w-6" aria-hidden="true" /></span>
          <span class="min-w-0 flex-1">
            <span class="block font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">Fees this month</span>
            <span v-if="feeSummary.students" class="block font-bold">₹{{ feeSummary.collected.toLocaleString("en-IN") }} collected · ₹{{ feeSummary.pending.toLocaleString("en-IN") }} pending<template v-if="feeSummary.overdueCount"> · <span class="text-redmargin">{{ feeSummary.overdueCount }} overdue</span></template></span>
            <span v-else class="block font-bold">Set up fee plans to track dues</span>
          </span>
          <span class="shrink-0 rounded-xl bg-pen px-4 py-2.5 text-sm font-bold text-white">{{ feeSummary.students ? "Record fee" : "Set up" }}</span>
        </button>

        <InstituteProfileCard v-if="canManageTeam" :institute-id="selectedInstituteId" @renamed="refreshSession()" />

        <PlanBilling v-if="BILLING_ENABLED" ref="planBilling" :institute-id="selectedInstituteId" />

        <section v-if="canManageTeam" class="mt-6 rounded-2xl border border-hlyellow/60 bg-white p-5 shadow-sm ring-1 ring-ink/[0.05]">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45">🏆 Friendly competition</p>
              <h2 class="mt-1 font-display text-2xl font-bold">Student leaderboard</h2>
              <p class="mt-1 max-w-2xl text-sm text-ink/55">Earn 10 XP the first time you complete an exam, plus 1 XP per correct answer from your best attempt. Retries can improve your score but do not let points be farmed.</p>
            </div>
            <button :disabled="loadingLeaderboard" class="min-h-[40px] rounded-lg border border-ink/15 px-3 py-2 text-sm font-bold disabled:opacity-50" @click="loadLeaderboard">{{ loadingLeaderboard ? "Refreshing…" : "Refresh" }}</button>
          </div>
          <p class="mt-3 text-xs text-ink/45">{{ leaderboardTotal }} students with submitted exams · Rankings are private to this institute.</p>
          <div v-if="loadingLeaderboard && !leaderboard.length" class="py-6 text-center text-sm text-ink/50">Loading student points…</div>
          <div v-else-if="!leaderboard.length" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-5 text-center text-sm text-ink/55">Once students submit institute exams, their XP and rankings will appear here.</div>
          <div v-else class="mt-4 max-h-[28rem] overflow-auto rounded-xl border border-ink/[0.07]">
            <table class="w-full min-w-[560px] text-left text-sm">
              <thead class="sticky top-0 border-b border-ink/10 bg-paper font-mono text-[10px] uppercase text-ink/45"><tr><th class="px-3 py-2">Rank</th><th class="px-3 py-2">Student</th><th class="px-3 py-2">Standard · Batch</th><th class="px-3 py-2 text-right">Exams</th><th class="px-3 py-2 text-right">XP</th></tr></thead>
              <tbody><tr v-for="entry in leaderboard" :key="entry.id" class="border-b border-ink/[0.05] last:border-0">
                <td class="px-3 py-3 font-display font-bold">{{ entry.rank === 1 ? "🥇" : entry.rank === 2 ? "🥈" : entry.rank === 3 ? "🥉" : `#${entry.rank}` }}</td>
                <td class="px-3 py-3 font-semibold">{{ entry.name }}</td>
                <td class="px-3 py-3 text-ink/55">{{ entry.standard }} · {{ entry.batch || "No batch" }}</td>
                <td class="px-3 py-3 text-right tabular-nums">{{ entry.completedExams }}</td>
                <td class="px-3 py-3 text-right font-display font-bold tabular-nums text-pen">{{ entry.points }} XP</td>
              </tr></tbody>
            </table>
          </div>
        </section>

        <section class="mt-8 rounded-2xl border border-ink/[0.06] bg-white/95 p-5 shadow-[0_14px_40px_-24px_rgba(27,30,60,0.3)] ring-1 ring-ink/[0.04]">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-[0.25em] text-ink/45">Assessment operations</p>
              <h2 class="mt-1 font-display text-2xl font-bold">Exam library and history</h2>
            </div>
            <div class="flex flex-wrap gap-2">
              <button :disabled="exportBusy" class="min-h-[40px] rounded-xl border-2 border-ink/12 px-3 py-2 text-xs font-bold disabled:opacity-50" @click="downloadReport({ kind: 'history' })">Export institute history</button>
              <RouterLink v-if="canPublish" to="/extract" class="inline-flex min-h-[40px] items-center rounded-xl bg-pen px-4 py-2 text-xs font-bold text-white">Create exam from paper</RouterLink>
            </div>
          </div>

          <div class="mt-5 flex flex-wrap gap-2">
            <button v-for="subject in subjectTabs" :key="subject.value" class="rounded-full border px-3.5 py-2 text-xs font-bold transition-colors" :class="selectedSubject === subject.value ? 'border-pen bg-pen text-white' : 'border-ink/10 bg-paper text-ink/65 hover:border-pen/40'" @click="selectSubject(subject.value)">{{ subject.label }}</button>
          </div>

          <form class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-6" @submit.prevent="applyFilters">
            <input v-model.trim="filterTitle" placeholder="Exam title" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model.trim="filterBatch" placeholder="Batch" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model.trim="filterStandard" placeholder="Standard" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model.trim="filterConductor" placeholder="Conductor" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model="filterDateFrom" type="date" aria-label="From date" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <input v-model="filterDateTo" type="date" aria-label="To date" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
            <button class="min-h-[40px] rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white sm:col-span-2 lg:col-span-1">Apply filters</button>
            <button type="button" class="min-h-[40px] rounded-lg border border-ink/15 px-4 py-2 text-sm font-semibold text-ink/60" @click="filterTitle = ''; filterBatch = ''; filterStandard = ''; filterConductor = ''; filterDateFrom = ''; filterDateTo = ''; selectedSubject = 'all'; applyFilters()">Clear</button>
          </form>

          <div v-if="loadingExams && !exams.length" class="py-8 text-center text-sm text-ink/50">Loading exam history…</div>
          <div v-else-if="!exams.length" class="mt-4 rounded-xl border border-dashed border-ink/15 bg-paper/60 p-6 text-center text-sm text-ink/55">No exams match these filters yet. Published institute exams will appear here and remain in history.</div>
          <div v-else class="mt-4 divide-y divide-ink/[0.07]">
            <article v-for="exam in exams" :key="exam.id" class="flex flex-wrap items-center justify-between gap-3 py-4">
              <button class="min-w-0 flex-1 text-left" @click="selectExam(exam)">
                <span class="block truncate font-display text-lg font-bold">{{ exam.title }}</span>
                <span class="mt-1 block text-xs text-ink/55">{{ exam.subject }} · {{ exam.standard || "Any standard" }} · {{ exam.batch || "Any batch" }}</span>
                <span class="mt-1 block text-xs text-ink/45">{{ dateTime(exam.startsAt) }} · {{ exam.conductorName }} · {{ exam._count.attempts }} attempts</span>
              </button>
              <div class="flex items-center gap-2">
                <span class="rounded-full px-3 py-1 font-mono text-[10px] font-bold" :class="exam.status === 'ARCHIVED' ? 'bg-ink/10 text-ink/55' : exam.status === 'PUBLISHED' ? 'bg-correct/10 text-correct' : 'bg-hlyellow/30 text-ink/70'">{{ exam.status }}</span>
                <button class="rounded-lg border border-ink/10 px-3 py-2 text-xs font-bold text-ink/60 hover:border-pen hover:text-pen" @click="downloadReport({ kind: 'exam', examId: exam.id })">Excel</button>
                <button v-if="exam.status !== 'ARCHIVED' && canPublish" class="rounded-lg border border-redmargin/20 px-3 py-2 text-xs font-bold text-redmargin" @click="archiveExam(exam)">Archive</button>
              </div>
            </article>
          </div>
          <button v-if="examCursor" :disabled="loadingExams" class="mt-3 min-h-[40px] rounded-lg border border-ink/15 px-4 py-2 text-sm font-semibold disabled:opacity-50" @click="loadExams(true)">{{ loadingExams ? "Loading…" : "Load older exams" }}</button>
        </section>

        <section v-if="selectedExam" class="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-ink/[0.07]">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div><p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Exam results</p><h2 class="font-display text-2xl font-bold">{{ selectedExam.title }}</h2></div>
            <button class="text-sm font-bold text-ink/45 underline" @click="selectedExam = null">Close</button>
          </div>
          <p v-if="loadingDetails" class="py-5 text-sm text-ink/55">Loading submitted attempts…</p>
          <div v-else-if="examAttempts.length" class="mt-4 overflow-x-auto">
            <table class="w-full min-w-[850px] text-left text-sm">
              <thead class="border-b border-ink/10 font-mono text-[10px] uppercase text-ink/45"><tr><th class="py-2 pr-3">Student</th><th class="py-2 pr-3">Standard / roll</th><th class="py-2 pr-3">Batch</th><th class="py-2 pr-3">Marks</th><th class="py-2 pr-3">Percentage</th><th class="py-2 pr-3">Accuracy</th><th class="py-2 pr-3">Status</th><th class="py-2">Submitted</th></tr></thead>
              <tbody><tr v-for="attempt in examAttempts" :key="attempt.id" class="border-b border-ink/[0.06]">
                <td class="py-3 pr-3 font-semibold">{{ attempt.studentName }}</td><td class="py-3 pr-3">{{ attempt.standard }} / {{ attempt.rollNumber }}</td><td class="py-3 pr-3">{{ attempt.batch || "—" }}</td>
                <td class="py-3 pr-3">{{ attempt.marksObtained ?? "—" }} / {{ attempt.maximumMarks ?? "—" }}</td><td class="py-3 pr-3">{{ attempt.percentage == null ? "—" : `${attempt.percentage}%` }}</td><td class="py-3 pr-3">{{ attempt.accuracy == null ? "—" : `${attempt.accuracy}%` }}</td><td class="py-3 pr-3">{{ attempt.status }}</td><td class="py-3">{{ dateTime(attempt.submittedAt) }}</td>
              </tr></tbody>
            </table>
          </div>
          <p v-else-if="!loadingDetails" class="mt-4 text-sm text-ink/55">No student attempts have been submitted for this exam.</p>
        </section>

        <section class="mt-8 grid gap-5 lg:grid-cols-[1fr_1.2fr]">
          <div class="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-ink/[0.07]">
            <div class="flex items-start justify-between gap-3">
              <div><p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Institute students</p><h2 class="font-display text-2xl font-bold">Student records</h2></div>
              <button :disabled="exportBusy" class="rounded-lg border border-ink/10 px-3 py-2 text-xs font-bold disabled:opacity-50" @click="exportSubjectReport">{{ selectedSubject === "all" ? "Export current history" : "Export subject report" }}</button>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <input v-model.trim="reportBatch" maxlength="100" placeholder="Batch to export" aria-label="Batch to export" class="min-h-[38px] rounded-lg border border-ink/15 bg-paper px-3 text-xs" />
              <button :disabled="!reportBatch || exportBusy" class="min-h-[38px] rounded-lg border border-ink/10 px-3 py-2 text-xs font-bold disabled:opacity-40" @click="downloadReport({ kind: 'batch', batch: reportBatch })">Export batch report</button>
            </div>
            <div v-if="canManageStudents" class="mt-4 rounded-xl bg-paper p-3 sm:p-4">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div><h3 class="font-display font-bold">Add or import students</h3><p class="text-xs text-ink/55">Add one student with full details, or bring in your whole register from Excel.</p></div>
                <button class="min-h-[44px] rounded-xl bg-pen px-4 text-sm font-bold text-white" @click="activeTab = 'students'">Open Students →</button>
              </div>
              <div v-if="newStudentCode" class="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-correct/20 bg-correct/5 p-3 text-sm">
                <span>{{ newStudentCodeMessage }}</span><code class="font-mono font-bold">{{ newStudentCode }}</code><button class="font-bold text-pen underline" @click="copyStudentCode">Copy</button>
              </div>
              <button :disabled="studentActionBusyId === 'bulk'" class="mt-3 min-h-[38px] rounded-lg border border-ink/15 px-3 text-xs font-bold disabled:opacity-50" @click="bulkGenerateStudentCodes">{{ studentActionBusyId === "bulk" ? "Generating…" : "Generate missing / expired codes in bulk" }}</button>
              <button :disabled="!studentCodeQueue.length" class="ml-2 mt-3 min-h-[38px] rounded-lg border border-ink/15 px-3 text-xs font-bold disabled:opacity-50" @click="downloadStudentCodes">Download student codes (Excel)</button>
              <div v-if="bulkStudentCodes.length" class="mt-3 max-h-56 divide-y divide-correct/10 overflow-auto rounded-lg border border-correct/20 bg-white p-3">
                <p class="pb-2 text-xs font-bold text-correct">New access codes — copy and share securely; they are shown only now.</p>
                <div v-for="code in bulkStudentCodes" :key="code.studentId" class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <span class="font-semibold">{{ code.studentName }}</span><code class="font-mono">{{ code.accessCode }}</code><button class="font-bold text-pen underline" @click="copyCode(code.accessCode)">Copy</button>
                </div>
              </div>
            </div>
            <div class="mt-4 max-h-96 divide-y divide-ink/[0.06] overflow-auto">
              <div class="sticky top-0 z-10 grid gap-2 bg-white py-2 sm:grid-cols-[1fr_12rem]">
                <input v-model.trim="studentSearch" type="search" placeholder="Search student by name" aria-label="Search students by name" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
                <select v-model="studentStandardFilter" aria-label="Filter students by class" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm">
                  <option value="all">All classes</option>
                  <option v-for="standard in studentStandards" :key="standard" :value="standard">Class {{ standard }}</option>
                </select>
              </div>
              <div v-for="student in filteredStudents" :key="student.id" class="flex flex-col items-stretch gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <button class="flex min-w-0 flex-1 items-center justify-between gap-2 text-left hover:bg-paper/60" @click="selectStudent(student)">
                  <span class="min-w-0">
                    <span class="block truncate text-sm font-bold">{{ student.name }}</span>
                    <span class="block truncate text-xs text-ink/50">{{ student.standard }} · {{ student.batch || "No batch" }} · {{ student.academicYear || "No academic year" }} · Roll {{ student.rollNumber || "—" }}</span>
                    <span class="block truncate text-[10px] text-ink/45">Subjects: {{ student.subjects?.length ? student.subjects.join(", ") : "All class subjects" }}</span>
                    <span class="block truncate text-[10px] text-ink/45">{{ student.accessCodeMasked || "No active access code" }} · {{ student.isActive ? "Active" : "Inactive" }} · Last access {{ dateTime(student.lastAccessedAt) }}</span>
                  </span>
                  <span class="shrink-0 text-xs font-bold text-pen">History →</span>
                </button>
                <div v-if="canManageStudents" class="flex shrink-0 flex-wrap gap-1 sm:justify-end">
                  <button
                    :disabled="studentActionBusyId === student.id"
                    class="rounded-md border border-ink/10 px-2 py-1 text-xs font-semibold disabled:opacity-50"
                    @click="regenerateStudentCode(student)"
                  >{{ studentActionBusyId === student.id ? "Working…" : "New code" }}</button>
                  <button
                    v-if="student.accessCodeMasked"
                    :disabled="studentActionBusyId === student.id"
                    class="rounded-md border border-ink/10 px-2 py-1 text-xs font-semibold disabled:opacity-50"
                    @click="revokeStudentCode(student)"
                  >Revoke code</button>
                  <button
                    :disabled="studentActionBusyId === student.id"
                    class="rounded-md border border-ink/10 px-2 py-1 text-xs font-semibold disabled:opacity-50"
                    @click="setStudentActive(student)"
                  >{{ student.isActive ? "Deactivate" : "Activate" }}</button>
                  <button
                    :disabled="studentActionBusyId === student.id"
                    class="rounded-md border border-redmargin/20 px-2 py-1 text-xs font-semibold text-redmargin disabled:opacity-50"
                    @click="deleteStudent(student)"
                  >Delete</button>
                </div>
              </div>
              <p v-if="!students.length" class="py-4 text-sm text-ink/50">No student profiles have been added to this institute.</p>
              <p v-else-if="!filteredStudents.length" class="py-4 text-sm text-ink/50">No students match this name and class filter.</p>
            </div>
          </div>

          <div v-if="selectedStudent" class="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-ink/[0.07]">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div><p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Student performance history</p><h2 class="font-display text-2xl font-bold">{{ selectedStudent.name }}</h2><p class="text-sm text-ink/55">{{ selectedStudent.standard }} · {{ selectedStudent.batch || "No batch" }} · Roll {{ selectedStudent.rollNumber || "—" }}</p></div>
              <button :disabled="exportBusy" class="rounded-lg border border-ink/10 px-3 py-2 text-xs font-bold" @click="downloadReport({ kind: 'student', studentId: selectedStudent.id })">Export student history</button>
            </div>
            <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Exams</span><b>{{ selectedStudent.totalExamsAttempted }}</b></div>
              <div class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Average marks</span><b>{{ selectedStudent.averageMarks }}</b></div>
              <div class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Highest marks</span><b>{{ selectedStudent.highestMarks }}</b></div>
              <div class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Latest marks</span><b>{{ selectedStudent.latestMarks ?? "—" }}</b></div>
              <div class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Average percentage</span><b>{{ selectedStudent.averagePercentage }}%</b></div>
              <div v-if="studentAttendance" class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Attendance ({{ studentAttendance.overall.lectures }} lectures)</span><b :class="studentAttendance.overall.percent !== null && studentAttendance.overall.percent < 75 ? 'text-redmargin' : ''">{{ studentAttendance.overall.percent ?? "—" }}{{ studentAttendance.overall.percent !== null ? "%" : "" }}</b></div>
              <div v-if="studentFeeBalance" class="rounded-lg bg-paper p-3"><span class="block text-[10px] text-ink/45">Fee balance</span><b :class="studentFeeBalance.status === 'OVERDUE' ? 'text-redmargin' : ''">₹{{ Math.max(0, studentFeeBalance.balance).toLocaleString("en-IN") }}{{ studentFeeBalance.status === "OVERDUE" ? " · overdue" : "" }}</b></div>
            </div>
            <h3 class="mt-5 font-display font-bold">Subject-wise performance</h3>
            <div class="mt-2 overflow-x-auto">
              <table class="w-full min-w-[380px] text-left text-xs">
                <thead class="border-b border-ink/10 font-mono text-[9px] uppercase text-ink/45"><tr><th class="py-2 pr-3">Subject</th><th class="py-2 pr-3">Attempts</th><th class="py-2 pr-3">Average marks</th><th class="py-2">Average %</th></tr></thead>
                <tbody><tr v-for="subject in selectedStudent.subjectPerformance" :key="subject.subject" class="border-b border-ink/[0.05]"><td class="py-2 pr-3 font-semibold">{{ subject.subject }}</td><td class="py-2 pr-3">{{ subject.attempts }}</td><td class="py-2 pr-3">{{ subject.averageMarks }}</td><td class="py-2">{{ subject.averagePercentage }}%</td></tr></tbody>
              </table>
            </div>
            <h3 class="mt-5 font-display font-bold">Performance over time</h3>
            <div class="mt-4 max-h-[28rem] divide-y divide-ink/[0.06] overflow-auto">
              <article v-for="attempt in studentTrend" :key="attempt.id" class="flex items-start justify-between gap-3 py-3 text-sm sm:items-center">
                <div class="min-w-0"><b class="break-words">{{ attempt.exam.title }}</b><p class="text-xs text-ink/50">{{ attempt.exam.subject }} · {{ dateTime(attempt.submittedAt) }}</p></div>
                <span class="shrink-0 text-right font-bold">{{ attempt.percentage == null ? attempt.status : `${attempt.percentage}%` }}<small class="block font-normal text-ink/50">{{ attempt.marksObtained ?? "—" }} / {{ attempt.maximumMarks ?? "—" }}</small><small v-if="attempt.change != null" class="block max-w-40 whitespace-normal font-semibold" :class="attempt.change >= 0 ? 'text-correct' : 'text-redmargin'">{{ attempt.change >= 0 ? "+" : "" }}{{ attempt.change }} percentage points vs previous result</small></span>
              </article>
              <p v-if="!selectedStudent.attempts.length" class="py-4 text-sm text-ink/50">No attempt history is available for this student.</p>
            </div>
          </div>
          <section v-else-if="canManageTeam" class="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-ink/[0.07]">
            <p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Team access</p>
            <h2 class="font-display text-2xl font-bold">Team access</h2>
            <p class="mt-1 text-sm text-ink/55">Invite admins and viewers here. To add a <b>teacher</b> with their classes and pay, use the <button class="font-bold text-pen underline" @click="activeTab = 'teachers'">Teachers tab</button>.</p>
            <form class="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]" @submit.prevent="inviteMember">
              <input v-model.trim="inviteEmail" required type="email" maxlength="254" placeholder="colleague@example.com" class="min-h-[42px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
              <select v-model="inviteRole" class="min-h-[42px] rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="CONDUCTOR">Teacher / Conductor</option><option value="VIEWER">Viewer</option><option v-if="selectedMembership?.role === 'OWNER'" value="ADMIN">Admin</option></select>
              <button :disabled="inviteBusy" class="min-h-[42px] rounded-lg bg-pen px-4 text-sm font-bold text-white disabled:opacity-50">{{ inviteBusy ? "Sending…" : "Invite" }}</button>
            </form>
            <p v-if="inviteMessage" class="mt-2 text-sm text-correct" role="status">{{ inviteMessage }}</p>
            <div class="mt-4 divide-y divide-ink/[0.06]">
              <div v-for="member in members" :key="member.id" class="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span class="min-w-0 truncate">{{ member.user.name }} <small class="text-ink/45">{{ member.user.email }}</small></span>
                <div class="flex shrink-0 items-center gap-2">
                  <select :value="member.role" class="min-h-[34px] rounded border border-ink/10 bg-paper px-2 text-[10px]" aria-label="Member role" @change="updateMember(member, { role: ($event.target as HTMLSelectElement).value as Role })">
                    <option value="CONDUCTOR">Conductor</option>
                    <option value="VIEWER">Viewer</option>
                    <option v-if="selectedMembership?.role === 'OWNER'" value="ADMIN">Admin</option>
                    <option v-if="member.role === 'OWNER'" value="OWNER">Owner</option>
                  </select>
                  <button class="font-mono text-[10px] font-bold text-redmargin underline" @click="updateMember(member, { status: member.status === 'ACTIVE' ? 'REVOKED' : 'ACTIVE' })">{{ member.status === "ACTIVE" ? "Revoke" : "Restore" }}</button>
                </div>
              </div>
            </div>
            <div class="mt-6 border-t border-ink/[0.07] pt-5">
              <h3 class="font-display text-lg font-bold">Teacher class and subject assignments</h3>
              <form class="mt-3 grid gap-2 sm:grid-cols-2" @submit.prevent="createTeacherAssignment">
                <select v-model="teacherAssignmentForm.teacherId" required class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="" disabled>Select active teacher</option><option v-for="member in activeTeachers" :key="member.user.id" :value="member.user.id">{{ member.user.name }} · {{ member.user.email }}</option></select>
                <input v-model.trim="teacherAssignmentForm.standard" required maxlength="80" placeholder="Standard / class" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
                <input v-model.trim="teacherAssignmentForm.subject" required maxlength="100" placeholder="Subject" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
                <input v-model.trim="teacherAssignmentForm.batch" maxlength="100" placeholder="Batch / division (optional)" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
                <button :disabled="!activeTeachers.length" class="min-h-[40px] rounded-lg bg-pen px-4 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2">Assign teacher</button>
              </form>
              <div v-if="teacherAssignments.length" class="mt-3 grid gap-2 sm:grid-cols-[1fr_12rem]">
                <input v-model.trim="teacherSearch" type="search" placeholder="Search teacher or subject" aria-label="Search teacher assignments" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm" />
                <select v-model="teacherStandardFilter" aria-label="Filter teacher assignments by class" class="min-h-[40px] rounded-lg border border-ink/15 bg-paper px-3 text-sm"><option value="all">All classes</option><option v-for="standard in teacherStandards" :key="standard" :value="standard">Class {{ standard }}</option></select>
              </div>
              <div v-if="teacherAssignments.length" class="divide-y divide-ink/[0.06]">
                <div v-for="assignment in filteredTeacherAssignments" :key="assignment.id" class="flex items-center justify-between gap-3 py-2 text-sm">
                  <span class="min-w-0 truncate"><b>{{ assignment.user.name }}</b><small class="block text-ink/50">{{ assignment.standard }} · {{ assignment.subject }} · {{ assignment.batch || "All batches" }}</small></span>
                  <button class="shrink-0 text-xs font-bold text-redmargin underline" @click="deleteTeacherAssignment(assignment)">Remove</button>
                </div>
                <p v-if="!filteredTeacherAssignments.length" class="py-3 text-sm text-ink/50">No teacher assignments match this search and class filter.</p>
              </div>
              <p v-else class="mt-3 text-sm text-ink/50">Invite a teacher as Teacher / Conductor, then assign their classes and subjects here.</p>
            </div>
            <div class="mt-6 border-t border-ink/[0.07] pt-5">
              <h3 class="font-display text-lg font-bold">Institute study materials</h3>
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
              <p v-else class="mt-3 text-sm text-ink/50">Teacher uploads from this institute will appear here for moderation.</p>
            </div>
          </section>
          <section v-else class="rounded-2xl bg-white p-5 ring-1 ring-ink/[0.07]">
            <p class="font-mono text-[10px] uppercase tracking-wider text-ink/45">Student performance</p>
            <h2 class="font-display text-2xl font-bold">Select a student</h2>
            <p class="mt-2 text-sm leading-relaxed text-ink/55">Choose a student profile to view the historical results you are authorized to access.</p>
          </section>
        </section>
        </template>
      </template>
      <p v-else-if="session" class="mt-8 rounded-xl bg-white p-5 text-ink/60">You are not a member of an institute. Ask an institute owner to invite this verified email.</p>
    </main>
  </div>
</template>
