<script setup lang="ts">
import { computed, ref, watch } from "vue"
import ExcelJS from "exceljs"
import { Camera, Download, FileBarChart, IndianRupee, KeyRound, FileSpreadsheet, MessageCircle, Pencil, Phone, Printer, Search, Trash2, UserPlus } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import ParentReportsSheet from "./ParentReportsSheet.vue"
import StudentProfileView from "./StudentProfileView.vue"
import { sendAppNow } from "./sendApp"
import { DEFAULT_COLOR } from "@/config/brand"
import { absoluteApiUrl, appPageUrl, cachedBrand, loadBrand } from "./profile"
import {
  dateInput,
  downloadReport,
  errorText,
  initials,
  instituteApi,
  photoUrl,
  resizePhoto,
  shortDate,
  whatsappLink,
  type DirectoryStudent,
} from "./api"
import type { Enquiry } from "@/config/enquiries"

const props = defineProps<{ instituteId: string; instituteName: string; studentId?: string; startAdd?: boolean; enquiryId?: string }>()
watch(() => props.instituteId, (id) => void loadBrand(id), { immediate: true })
const emit = defineEmits<{ changed: []; open: [studentId: string]; fees: [studentId: string]; started: [] }>()

type StudentForm = {
  name: string; standard: string; rollNumber: string; batch: string; phone: string; parentPhone: string
  parentName: string; parentEmail: string; email: string; dateOfBirth: string; gender: string; address: string
  schoolName: string; admissionDate: string; academicYear: string; subjects: string; externalId: string
}
type CreatedCode = { studentId: string; name: string; standard: string; rollNumber: string | null; batch: string | null; accessCode: string; accessCodeExpiresAt: string }

const students = ref<DirectoryStudent[]>([])
const loading = ref(false)
const loadError = ref("")
const search = ref("")
const classFilter = ref("all")
const batchFilter = ref("all")
const toast = ref("")
let toastTimer: ReturnType<typeof setTimeout> | undefined

const chosen = computed(() => students.value.find((student) => student.id === props.studentId) || null)
const classes = computed(() => uniqueSorted(students.value.map((student) => student.standard)))
const batches = computed(() => uniqueSorted(students.value
  .filter((student) => classFilter.value === "all" || student.standard === classFilter.value)
  .map((student) => student.batch || "")))
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  return students.value.filter((student) => {
    if (classFilter.value !== "all" && student.standard !== classFilter.value) return false
    if (batchFilter.value !== "all" && (student.batch || "") !== batchFilter.value) return false
    if (!query) return true
    return [student.name, student.rollNumber, student.phone, student.parentPhone, student.parentName, student.externalId]
      .some((value) => value?.toLowerCase().includes(query))
  })
})

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
}

function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = "" }, 3500)
}

async function load() {
  if (!props.instituteId) return
  loading.value = true
  loadError.value = ""
  try {
    students.value = (await instituteApi<{ students: DirectoryStudent[] }>(props.instituteId, "/students/directory")).students
  } catch (reason) {
    loadError.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

watch(() => props.instituteId, () => {
  classFilter.value = "all"
  batchFilter.value = "all"
  void load()
}, { immediate: true })
watch(classFilter, () => { batchFilter.value = "all" })

// ── Add / edit ──────────────────────────────────────────────────────────────
const emptyForm = (): StudentForm => ({
  name: "", standard: classFilter.value !== "all" ? classFilter.value : "", rollNumber: "", batch: batchFilter.value !== "all" ? batchFilter.value : "",
  phone: "", parentPhone: "", parentName: "", parentEmail: "", email: "", dateOfBirth: "", gender: "", address: "",
  schoolName: "", admissionDate: new Date().toISOString().slice(0, 10), academicYear: "", subjects: "", externalId: "",
})
const formOpen = ref(false)
const editing = ref<DirectoryStudent | null>(null)
const reportsOpen = ref(false)
const reportsFor = ref<string | null>(null)
function openReports(studentId: string | null = null) {
  reportsFor.value = studentId
  reportsOpen.value = true
}
const form = ref<StudentForm>(emptyForm())
const showMore = ref(false)
const saving = ref(false)
const formError = ref("")
const photoPreview = ref("")
const photoChanged = ref<"none" | "set" | "remove">("none")
const created = ref<CreatedCode | null>(null)
// The same sheet shows a replacement code for a student who is already here.
const replacedCode = ref(false)
const createdParentPhone = ref("")
const createdParentName = ref("")

// "Make student" on an enquiry: the form opens filled in, and saving marks the enquiry as joined.
const fromEnquiry = ref("")
async function fillFromEnquiry(id: string) {
  try {
    const { enquiry } = await instituteApi<{ enquiry: Enquiry }>(props.instituteId, `/enquiries/${id}`)
    if (!formOpen.value || editing.value || created.value) return
    Object.assign(form.value, {
      name: enquiry.name, parentName: enquiry.parentName || "", parentPhone: enquiry.phone,
      standard: enquiry.standard || form.value.standard, subjects: enquiry.subjects || "",
    })
    fromEnquiry.value = id
  } catch (reason) {
    formError.value = errorText(reason)
  }
}

function openAdd() {
  fromEnquiry.value = ""
  editing.value = null
  form.value = emptyForm()
  showMore.value = false
  formError.value = ""
  photoPreview.value = ""
  photoChanged.value = "none"
  created.value = null
  replacedCode.value = false
  formOpen.value = true
}

function openEdit(student: DirectoryStudent) {
  fromEnquiry.value = ""
  editing.value = student
  form.value = {
    name: student.name, standard: student.standard, rollNumber: student.rollNumber || "", batch: student.batch || "",
    phone: student.phone || "", parentPhone: student.parentPhone || "", parentName: student.parentName || "",
    parentEmail: student.parentEmail || "", email: student.email || "", dateOfBirth: dateInput(student.dateOfBirth),
    gender: student.gender || "", address: student.address || "", schoolName: student.schoolName || "",
    admissionDate: dateInput(student.admissionDate), academicYear: student.academicYear || "",
    subjects: student.subjects.join(", "), externalId: student.externalId || "",
  }
  showMore.value = true
  formError.value = ""
  photoPreview.value = student.hasPhoto ? photoUrl(props.instituteId, student.id, student.photoVersion) : ""
  photoChanged.value = "none"
  created.value = null
  replacedCode.value = false
  formOpen.value = true
}

async function pickPhoto(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  try {
    photoPreview.value = await resizePhoto(file)
    photoChanged.value = "set"
  } catch (reason) {
    formError.value = errorText(reason)
  }
}

function removePhoto() {
  photoPreview.value = ""
  photoChanged.value = editing.value?.hasPhoto ? "remove" : "none"
}

async function savePhoto(studentId: string) {
  if (photoChanged.value === "set") {
    await instituteApi(props.instituteId, `/students/${studentId}/photo`, { method: "PUT", body: { dataUrl: photoPreview.value } })
  } else if (photoChanged.value === "remove") {
    await instituteApi(props.instituteId, `/students/${studentId}/photo`, { method: "DELETE", body: {} })
  }
}

async function saveStudent() {
  saving.value = true
  formError.value = ""
  try {
    const body = { ...form.value, subjects: form.value.subjects }
    if (editing.value) {
      await instituteApi(props.instituteId, `/students/${editing.value.id}/profile`, { method: "PATCH", body })
      await savePhoto(editing.value.id)
      formOpen.value = false
      showToast(`${form.value.name}'s details saved.`)
    } else {
      const result = await instituteApi<{ student: DirectoryStudent; accessCode: string; accessCodeExpiresAt: string }>(
        props.instituteId, "/students", { method: "POST", body },
      )
      if (fromEnquiry.value) {
        const enquiry = fromEnquiry.value
        fromEnquiry.value = ""
        try {
          await instituteApi(props.instituteId, `/enquiries/${enquiry}`, { method: "PATCH", body: { studentProfileId: result.student.id } })
        } catch (reason) {
          showToast(`Student added, but the enquiry is not marked as joined: ${errorText(reason)}`)
        }
      }
      try {
        await savePhoto(result.student.id)
      } catch (reason) {
        showToast(`Student added, but the photo could not be saved: ${errorText(reason)}`)
      }
      created.value = {
        studentId: result.student.id, name: result.student.name, standard: result.student.standard,
        rollNumber: result.student.rollNumber, batch: result.student.batch,
        accessCode: result.accessCode, accessCodeExpiresAt: result.accessCodeExpiresAt,
      }
      codeQueue.value.push(created.value)
      createdParentPhone.value = form.value.parentPhone
      createdParentName.value = form.value.parentName
    }
    await load()
    emit("changed")
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

function addAnother() {
  const keep = { standard: form.value.standard, batch: form.value.batch, admissionDate: form.value.admissionDate, academicYear: form.value.academicYear }
  form.value = { ...emptyForm(), ...keep }
  photoPreview.value = ""
  photoChanged.value = "none"
  created.value = null
  replacedCode.value = false
  formError.value = ""
}

function studentLoginUrl(): string {
  return appPageUrl(cachedBrand(props.instituteId), "/student/portal")
}

function welcomeMessage(code: CreatedCode, parentName: string): string {
  return `Hello${parentName ? ` ${parentName}` : ""}! ${code.name} is now registered with ${props.instituteName}.\n\nStudent login: ${studentLoginUrl()}\nAccess code: ${code.accessCode}\n\nPlease keep this code private.`
}

async function sendParentApp(studentId: string) {
  try {
    await sendAppNow(props.instituteId, "parents", studentId)
  } catch (reason) {
    showToast(errorText(reason))
  }
}

async function copyText(value: string, label = "Copied") {
  try {
    await navigator.clipboard.writeText(value)
    showToast(label)
  } catch {
    showToast("Could not copy. Please select and copy it manually.")
  }
}

async function toggleActive(student: DirectoryStudent) {
  if (student.isActive && !window.confirm(`Mark ${student.name} as left? They will be signed out and can't take tests until you activate them again.`)) return
  try {
    await instituteApi(props.instituteId, `/students/${student.id}`, { method: "PATCH", body: { isActive: !student.isActive } })
    await load()
    emit("changed")
    showToast(student.isActive ? `${student.name} marked as left.` : `${student.name} is active again.`)
  } catch (reason) {
    showToast(errorText(reason))
  }
}

// ── Login codes, reports, delete ────────────────────────────────────────────
const toolsOpen = ref(false)
const busy = ref("")
const toolsError = ref("")
// Codes made while this page is open. They can't be read again later, so they can be downloaded together.
const codeQueue = ref<CreatedCode[]>([])
const reportBatch = ref("")
const allBatches = computed(() => uniqueSorted(students.value.map((student) => student.batch || "")))

function queueCodes(codes: CreatedCode[]) {
  const ids = new Set(codes.map((code) => code.studentId))
  codeQueue.value = [...codeQueue.value.filter((code) => !ids.has(code.studentId)), ...codes]
}

async function newCode(student: DirectoryStudent) {
  if (student.accessCodeMasked && !window.confirm(`Make a new login code for ${student.name}? The old code will stop working.`)) return
  busy.value = "code"
  try {
    const result = await instituteApi<{ accessCode: string; accessCodeExpiresAt?: string; expiresAt?: string }>(props.instituteId, `/students/${student.id}/access-code`, { method: "POST", body: {} })
    await load()
    const fresh = students.value.find((item) => item.id === student.id)
    created.value = {
      studentId: student.id, name: student.name, standard: student.standard, rollNumber: student.rollNumber, batch: student.batch,
      accessCode: result.accessCode, accessCodeExpiresAt: result.accessCodeExpiresAt || result.expiresAt || fresh?.accessCodeExpiresAt || "",
    }
    queueCodes([created.value])
    createdParentPhone.value = student.parentPhone || ""
    createdParentName.value = student.parentName || ""
    replacedCode.value = true
    formOpen.value = true
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    busy.value = ""
  }
}

async function revokeCode(student: DirectoryStudent) {
  if (!window.confirm(`Stop ${student.name}'s login code? They will be signed out until you make a new one.`)) return
  busy.value = "code"
  try {
    await instituteApi(props.instituteId, `/students/${student.id}/revoke-code`, { method: "PATCH", body: {} })
    await load()
    showToast("Login code stopped.")
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    busy.value = ""
  }
}

async function makeMissingCodes() {
  busy.value = "bulk"
  toolsError.value = ""
  try {
    const { codes } = await instituteApi<{ codes: { studentId: string; studentName: string; accessCode: string; expiresAt: string }[] }>(props.instituteId, "/students/bulk-access-codes", { method: "POST", body: {} })
    const byId = new Map(students.value.map((student) => [student.id, student]))
    queueCodes(codes.map((code) => {
      const student = byId.get(code.studentId)
      return { studentId: code.studentId, name: code.studentName, standard: student?.standard || "", rollNumber: student?.rollNumber || null, batch: student?.batch || null, accessCode: code.accessCode, accessCodeExpiresAt: code.expiresAt }
    }))
    if (!codes.length) showToast("Every student already has a working code.")
    await load()
  } catch (reason) {
    toolsError.value = errorText(reason)
  } finally {
    busy.value = ""
  }
}

async function exportResults(params: Record<string, string>) {
  busy.value = "export"
  toolsError.value = ""
  try {
    await downloadReport(props.instituteId, params)
  } catch (reason) {
    toolsError.value = errorText(reason)
  } finally {
    busy.value = ""
  }
}

async function deleteStudent(student: DirectoryStudent) {
  if (!window.confirm(`Delete ${student.name}? Their details are removed for good. Past test results are kept but no longer linked to them. If the student has only left, use "Mark as left" instead.`)) return
  busy.value = "delete"
  try {
    await instituteApi(props.instituteId, `/students/${student.id}`, { method: "DELETE", body: {} })
    emit("open", "")
    await load()
    emit("changed")
    showToast(`${student.name} deleted.`)
  } catch (reason) {
    showToast(errorText(reason))
  } finally {
    busy.value = ""
  }
}

watch(() => props.instituteId, () => { codeQueue.value = []; toolsOpen.value = false; reportBatch.value = "" })
watch(() => props.startAdd, (start) => {
  if (!start) return
  openAdd()
  if (props.enquiryId) void fillFromEnquiry(props.enquiryId)
  emit("started")
}, { immediate: true })

// ── Excel import ────────────────────────────────────────────────────────────
const COLUMNS: { key: keyof StudentForm; label: string; aliases: string[]; example: string }[] = [
  { key: "name", label: "Name", aliases: ["name", "full name", "student name"], example: "Aarav Patil" },
  { key: "standard", label: "Class", aliases: ["class", "standard", "std"], example: "12" },
  { key: "rollNumber", label: "Roll number", aliases: ["roll number", "roll no", "roll", "rollno"], example: "14" },
  { key: "batch", label: "Batch", aliases: ["batch", "division", "div", "section"], example: "Science A" },
  { key: "phone", label: "Student phone", aliases: ["student phone", "phone", "mobile", "student mobile"], example: "9876543210" },
  { key: "parentName", label: "Parent name", aliases: ["parent name", "father name", "mother name", "guardian name", "parent"], example: "Suresh Patil" },
  { key: "parentPhone", label: "Parent phone", aliases: ["parent phone", "parent mobile", "father mobile", "father phone", "guardian phone"], example: "9876500000" },
  { key: "parentEmail", label: "Parent email", aliases: ["parent email", "father email", "guardian email"], example: "" },
  { key: "email", label: "Student email", aliases: ["student email", "email"], example: "" },
  { key: "dateOfBirth", label: "Date of birth", aliases: ["date of birth", "dob", "birth date"], example: "21/05/2009" },
  { key: "gender", label: "Gender", aliases: ["gender", "sex"], example: "Male" },
  { key: "schoolName", label: "School / college", aliases: ["school / college", "school", "college", "school name"], example: "" },
  { key: "address", label: "Address", aliases: ["address"], example: "" },
  { key: "admissionDate", label: "Admission date", aliases: ["admission date", "date of admission", "joining date"], example: "01/06/2026" },
  { key: "academicYear", label: "Academic year", aliases: ["academic year", "year", "session"], example: "2026-27" },
  { key: "subjects", label: "Subjects", aliases: ["subjects", "subject"], example: "Physics, Chemistry, Maths" },
  { key: "externalId", label: "Student ID", aliases: ["student id", "admission no", "admission number", "gr no", "id"], example: "" },
]

const importOpen = ref(false)
const importRows = ref<Record<string, string>[]>([])
const importFileName = ref("")
const importError = ref("")
const importBusy = ref(false)
const importProgress = ref(0)
const importResult = ref<{ created: CreatedCode[]; skipped: { row: number; message: string }[]; errors: { row: number; message: string }[] } | null>(null)

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9/ ]/g, " ").replace(/\s+/g, " ").trim()
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((part) => part.text).join("").trim()
    if ("text" in value) return String(value.text).trim()
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue)
    return ""
  }
  return String(value).trim()
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === "\"" && text[i + 1] === "\"") { cell += "\""; i++ } else if (char === "\"") quoted = false
      else cell += char
    } else if (char === "\"") quoted = true
    else if (char === ",") { row.push(cell.trim()); cell = "" }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++
      row.push(cell.trim()); rows.push(row); row = []; cell = ""
    } else cell += char
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row) }
  return rows.filter((cells) => cells.some(Boolean))
}

function mapRows(table: string[][]): Record<string, string>[] {
  const [header, ...body] = table
  if (!header) throw new Error("The file is empty.")
  const columnKeys = header.map((title) => {
    const normalized = normalizeHeader(title)
    return COLUMNS.find((column) => column.aliases.includes(normalized))?.key || null
  })
  if (!columnKeys.includes("name") || !columnKeys.includes("standard")) {
    throw new Error("The first row must have column titles, including at least \"Name\" and \"Class\". Download the template to see the format.")
  }
  return body.map((cells) => {
    const row: Record<string, string> = {}
    columnKeys.forEach((key, index) => { if (key && cells[index]) row[key] = cells[index] })
    return row
  }).filter((row) => Object.keys(row).length)
}

async function pickImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  importError.value = ""
  importRows.value = []
  importResult.value = null
  if (!file) return
  importFileName.value = file.name
  try {
    let table: string[][]
    if (/\.csv$/i.test(file.name)) {
      table = parseCsv(await file.text())
    } else {
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(await file.arrayBuffer())
      const sheet = workbook.worksheets[0]
      if (!sheet) throw new Error("The Excel file has no sheets.")
      table = []
      sheet.eachRow((row) => {
        const values: string[] = []
        for (let column = 1; column <= sheet.columnCount; column++) values.push(cellText(row.getCell(column).value))
        if (values.some(Boolean)) table.push(values)
      })
    }
    const rows = mapRows(table)
    if (!rows.length) throw new Error("No student rows were found under the header row.")
    if (rows.length > 1500) throw new Error("Please import at most 1,500 students at a time.")
    importRows.value = rows
  } catch (reason) {
    importError.value = errorText(reason)
  }
}

async function runImport() {
  importBusy.value = true
  importError.value = ""
  importProgress.value = 0
  const total: NonNullable<typeof importResult.value> = { created: [], skipped: [], errors: [] }
  try {
    for (let start = 0; start < importRows.value.length; start += 100) {
      const chunk = importRows.value.slice(start, start + 100)
      const result = await instituteApi<NonNullable<typeof importResult.value>>(props.instituteId, "/students/import", { method: "POST", body: { rows: chunk } })
      const shift = (row: number) => row + start // server numbers rows within the chunk
      total.created.push(...result.created.map((item) => ({ ...item, row: shift((item as CreatedCode & { row: number }).row) })))
      total.skipped.push(...result.skipped.map((item) => ({ ...item, row: shift(item.row) })))
      total.errors.push(...result.errors.map((item) => ({ ...item, row: shift(item.row) })))
      importProgress.value = Math.min(importRows.value.length, start + chunk.length)
    }
  } catch (reason) {
    importError.value = errorText(reason)
  } finally {
    importResult.value = total
    importRows.value = []
    importBusy.value = false
    if (total.created.length) {
      await load()
      emit("changed")
    }
  }
}

function openImport() {
  importRows.value = []
  importResult.value = null
  importError.value = ""
  importFileName.value = ""
  importOpen.value = true
}

async function saveWorkbook(workbook: ExcelJS.Workbook, filename: string) {
  const buffer = await workbook.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function downloadTemplate() {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("Students")
  sheet.addRow(COLUMNS.map((column) => column.label))
  sheet.addRow(COLUMNS.map((column) => column.example))
  sheet.getRow(1).font = { bold: true }
  sheet.columns.forEach((column) => { column.width = 20 })
  await saveWorkbook(workbook, "examnix-students-template.xlsx")
}

async function downloadCodes(codes: CreatedCode[]) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("Access codes")
  sheet.addRow(["Name", "Class", "Batch", "Roll number", "Access code", "Valid until", "Login at"])
  sheet.getRow(1).font = { bold: true }
  for (const code of codes) {
    sheet.addRow([code.name, code.standard, code.batch || "", code.rollNumber || "", code.accessCode, shortDate(code.accessCodeExpiresAt), studentLoginUrl()])
  }
  sheet.columns.forEach((column) => { column.width = 22 })
  await saveWorkbook(workbook, `examnix-access-codes-${new Date().toISOString().slice(0, 10)}.xlsx`)
}

// ── ID cards ────────────────────────────────────────────────────────────────
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] || char)
}

function printIdCards() {
  const list = filtered.value.filter((student) => student.isActive)
  if (!list.length) {
    showToast("No active students in this list to print.")
    return
  }
  const win = window.open("", "_blank")
  if (!win) {
    showToast("Allow pop-ups for this site to print ID cards.")
    return
  }
  const origin = window.location.origin
  const brand = cachedBrand(props.instituteId)
  const instituteLogo = absoluteApiUrl(brand?.logoUrl ?? null)
  const header = `<header>${instituteLogo ? `<img src="${escapeHtml(instituteLogo)}" alt="" />` : ""}<b>${escapeHtml(brand?.name || props.instituteName)}</b></header>`
  const contact = [brand?.address, brand?.phone ? `Ph. ${brand.phone}` : null].filter(Boolean).join(" · ")
  const cards = list.map((student) => {
    const photo = student.hasPhoto
      ? `<img class="photo" src="${origin}${photoUrl(props.instituteId, student.id, student.photoVersion)}" alt="" />`
      : `<div class="photo initials">${escapeHtml(initials(student.name))}</div>`
    const rows = [
      ["Class", [student.standard, student.batch].filter(Boolean).join(" · ")],
      ["Roll no.", student.rollNumber || "—"],
      ["Student ID", student.externalId || "—"],
      ["Date of birth", student.dateOfBirth ? shortDate(student.dateOfBirth) : "—"],
      ["Parent phone", student.parentPhone || "—"],
    ].map(([label, value]) => `<tr><th>${label}</th><td>${escapeHtml(value || "—")}</td></tr>`).join("")
    return `<section class="card">${header}
      <div class="body">${photo}<div><h2>${escapeHtml(student.name)}</h2><table>${rows}</table></div></div>
      <footer>${contact ? `${escapeHtml(contact)} · ` : ""}Login: ${escapeHtml(studentLoginUrl().replace(/^https?:\/\//, ""))} · Powered by Examnix</footer></section>`
  }).join("")
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>ID cards · ${escapeHtml(props.instituteName)}</title>
  <style>
    @page { size: A4; margin: 10mm }
    * { box-sizing: border-box }
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #23203A; background: #fff }
    .grid { display: grid; grid-template-columns: repeat(2, 86mm); gap: 6mm; justify-content: center }
    .card { width: 86mm; height: 54mm; border: 1.5px solid #23203A22; border-radius: 4mm; overflow: hidden; break-inside: avoid; display: flex; flex-direction: column; background: #FBF8F1 }
    header { background: ${brand?.app.color ?? DEFAULT_COLOR}; print-color-adjust: exact; -webkit-print-color-adjust: exact; color: #fff; padding: 1.6mm 3.5mm; display: flex; align-items: center; gap: 2mm }
    header img { width: 7mm; height: 7mm; border-radius: 1.2mm; object-fit: contain; background: #fff; flex-shrink: 0 }
    header b { font-size: 10.5pt; line-height: 1.1; max-height: 2.2em; overflow: hidden; overflow-wrap: anywhere }
    .body { flex: 1; display: flex; gap: 3mm; padding: 2.5mm 3.5mm; align-items: center }
    .photo { width: 22mm; height: 26mm; border-radius: 2mm; object-fit: cover; flex-shrink: 0; border: 1px solid #23203A22 }
    .initials { display: grid; place-items: center; background: #FFD84D; font-size: 18pt; font-weight: 800 }
    h2 { margin: 0 0 1.2mm; font-size: 11pt; line-height: 1.15 }
    table { border-collapse: collapse; font-size: 7.5pt } th { text-align: left; font-weight: 600; color: #23203A99; padding: .3mm 2mm .3mm 0; white-space: nowrap } td { padding: .3mm 0 }
    footer { font-size: 6pt; line-height: 1.25; overflow-wrap: anywhere; padding: 1mm 3.5mm; border-top: 1px dashed #23203A22; color: #23203A99 }
    .hint { text-align: center; font-size: 12px; color: #666; margin: 12px } @media print { .hint { display: none } }
  </style></head><body><p class="hint">Use your browser's Print → "Save as PDF" or print on card stock. ${list.length} card${list.length === 1 ? "" : "s"}.</p><div class="grid">${cards}</div>
  <script>window.addEventListener("load", function () { setTimeout(function () { window.print() }, 400) })<\/script></body></html>`)
  win.document.close()
}
</script>

<template>
  <section :class="chosen ? '' : 'mt-6'" :aria-label="chosen ? chosen.name : 'Students'">
    <StudentProfileView v-if="chosen" :institute-id="instituteId" :student-id="chosen.id" :student="chosen" manager @back="emit('open', '')">
      <template #actions>
        <button class="profile-action bg-pen text-white" @click="openEdit(chosen)"><Pencil class="h-4 w-4" aria-hidden="true" />Edit</button>
        <button class="profile-action ring-1 ring-ink/15" @click="emit('fees', chosen.id)"><IndianRupee class="h-4 w-4" aria-hidden="true" />Fees</button>
        <button v-if="chosen.isActive" class="profile-action ring-1 ring-ink/15" @click="openReports(chosen.id)"><FileBarChart class="h-4 w-4" aria-hidden="true" />Parent report</button>
        <a v-if="chosen.parentPhone" :href="`tel:${chosen.parentPhone}`" class="profile-action ring-1 ring-ink/15"><Phone class="h-4 w-4" aria-hidden="true" />Call parent</a>
        <a v-if="chosen.parentPhone" :href="whatsappLink(chosen.parentPhone, `Hello${chosen.parentName ? ` ${chosen.parentName}` : ''}, this is ${instituteName}.`)" target="_blank" rel="noopener" class="profile-action ring-1 ring-ink/15"><MessageCircle class="h-4 w-4" aria-hidden="true" />WhatsApp</a>
        <button class="profile-action ring-1 ring-ink/15 disabled:opacity-50" :disabled="busy === 'code'" @click="newCode(chosen)"><KeyRound class="h-4 w-4" aria-hidden="true" />{{ chosen.accessCodeMasked ? "New login code" : "Make login code" }}</button>
        <button v-if="chosen.accessCodeMasked" class="profile-action ring-1 ring-ink/15 disabled:opacity-50" :disabled="busy === 'code'" @click="revokeCode(chosen)">Stop login code</button>
        <button class="profile-action ring-1 ring-ink/15" @click="toggleActive(chosen)">{{ chosen.isActive ? "Mark as left" : "Mark as active" }}</button>
        <button class="profile-action text-redmargin ring-1 ring-redmargin/30 disabled:opacity-50" :disabled="busy === 'delete'" @click="deleteStudent(chosen)"><Trash2 class="h-4 w-4" aria-hidden="true" />Delete</button>
      </template>
    </StudentProfileView>
    <template v-else>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="students-heading" class="font-display text-2xl font-bold">Students <span class="text-ink/35">{{ students.length || "" }}</span></h2>
      </div>
      <div class="flex flex-wrap gap-2">
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold text-ink/75 hover:border-ink/25" @click="openImport">
          <FileSpreadsheet class="h-4 w-4" aria-hidden="true" />Import from Excel
        </button>
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold text-ink/75 hover:border-ink/25" @click="openReports()">
          <FileBarChart class="h-4 w-4" aria-hidden="true" />Parent reports
        </button>
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold text-ink/75 hover:border-ink/25" @click="printIdCards">
          <Printer class="h-4 w-4" aria-hidden="true" />ID cards
        </button>
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold text-ink/75 hover:border-ink/25" @click="toolsError = ''; toolsOpen = true">
          <KeyRound class="h-4 w-4" aria-hidden="true" />Codes & Excel
        </button>
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white shadow-sm hover:bg-pen/90" @click="openAdd">
          <UserPlus class="h-4 w-4" aria-hidden="true" />Add student
        </button>
      </div>
    </div>

    <div class="mt-4 grid gap-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-ink/[0.07] sm:grid-cols-[1fr_11rem_11rem]">
      <label class="relative block">
        <span class="sr-only">Search students</span>
        <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
        <input v-model="search" type="search" placeholder="Search name, roll no. or phone" class="min-h-[44px] w-full rounded-xl border border-ink/10 bg-paper pl-9 pr-3 text-sm" />
      </label>
      <select v-model="classFilter" aria-label="Filter by class" class="min-h-[44px] rounded-xl border border-ink/10 bg-paper px-3 text-sm">
        <option value="all">All classes</option>
        <option v-for="value in classes" :key="value" :value="value">Class {{ value }}</option>
      </select>
      <select v-model="batchFilter" aria-label="Filter by batch" class="min-h-[44px] rounded-xl border border-ink/10 bg-paper px-3 text-sm">
        <option value="all">All batches</option>
        <option v-for="value in batches" :key="value" :value="value">{{ value }}</option>
      </select>
    </div>

    <p v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }}</p>

    <div v-if="loading && !students.length" class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      <div v-for="n in 6" :key="n" class="flex h-24 animate-pulse items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-ink/[0.05]">
        <div class="h-12 w-12 rounded-full bg-ink/10" /><div class="flex-1 space-y-2"><div class="h-3 w-2/3 rounded bg-ink/10" /><div class="h-3 w-1/2 rounded bg-ink/[0.06]" /></div>
      </div>
    </div>

    <div v-else-if="!students.length && !loadError" class="mt-4 rounded-2xl border-2 border-dashed border-ink/15 bg-white/70 p-8 text-center">
      <p class="font-display text-xl font-bold">No students yet</p>
      <p class="mx-auto mt-1 max-w-md text-sm text-ink/55">Add your first student, or bring your whole register in at once from an Excel sheet.</p>
      <div class="mt-4 flex flex-wrap justify-center gap-2">
        <button class="min-h-[44px] rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="openAdd">Add student</button>
        <button class="min-h-[44px] rounded-xl border-2 border-ink/10 bg-white px-5 text-sm font-bold" @click="openImport">Import from Excel</button>
      </div>
    </div>

    <template v-else>
      <p v-if="!filtered.length" class="mt-4 rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.05]">No students match this search.</p>
      <ul class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="student in filtered" :key="student.id" class="flex flex-col rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/[0.06]" :class="student.isActive ? '' : 'opacity-60'">
          <div class="flex items-start gap-3">
            <img v-if="student.hasPhoto" :src="photoUrl(instituteId, student.id, student.photoVersion)" alt="" loading="lazy" class="h-12 w-12 shrink-0 rounded-full object-cover ring-2 ring-paper" />
            <span v-else class="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-hlyellow/70 font-display text-sm font-bold" aria-hidden="true">{{ initials(student.name) }}</span>
            <div class="min-w-0 flex-1">
              <button class="block max-w-full truncate text-left font-bold hover:text-pen" @click="emit('open', student.id)">{{ student.name }}</button>
              <p class="truncate text-xs text-ink/55">Class {{ student.standard }}<template v-if="student.batch"> · {{ student.batch }}</template> · Roll {{ student.rollNumber || "—" }}</p>
              <span v-if="!student.isActive" class="mt-1 inline-block rounded-full bg-ink/[0.07] px-2 py-0.5 font-mono text-[10px] font-bold uppercase">Left</span>
            </div>
            <button class="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink/50 hover:bg-paper hover:text-pen" :aria-label="`Edit ${student.name}`" @click="openEdit(student)">
              <Pencil class="h-4 w-4" />
            </button>
          </div>
          <div v-if="student.parentPhone || student.phone" class="mt-3 flex flex-wrap gap-2 border-t border-dashed border-ink/10 pt-3 text-xs">
            <a v-if="student.parentPhone" :href="`tel:${student.parentPhone}`" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-paper px-2.5 font-semibold hover:bg-pen/10">
              <Phone class="h-3.5 w-3.5" aria-hidden="true" />{{ student.parentName ? student.parentName.split(" ")[0] : "Parent" }}
            </a>
            <a v-if="student.parentPhone" :href="whatsappLink(student.parentPhone, `Hello${student.parentName ? ` ${student.parentName}` : ''}, this is ${instituteName}.`)" target="_blank" rel="noopener" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-hlgreen/40 px-2.5 font-semibold hover:bg-hlgreen/70">
              <MessageCircle class="h-3.5 w-3.5" aria-hidden="true" />WhatsApp
            </a>
            <a v-if="student.phone" :href="`tel:${student.phone}`" class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-paper px-2.5 font-semibold hover:bg-pen/10">
              <Phone class="h-3.5 w-3.5" aria-hidden="true" />Student
            </a>
          </div>
          <button class="mt-3 min-h-[44px] w-full rounded-xl bg-pen/10 text-sm font-bold text-pen hover:bg-pen/15" @click="emit('open', student.id)">Open profile</button>
        </li>
      </ul>
    </template>
    </template>

    <AppSheet :open="toolsOpen" title="Login codes and Excel" @close="toolsOpen = false">
      <div class="space-y-6">
        <div>
          <h3 class="font-bold">Student login codes</h3>
          <p class="mt-1 text-sm text-ink/65">Students sign in with a private code. Make codes for everyone whose code is missing or has expired.</p>
          <button class="mt-3 min-h-[46px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50" :disabled="busy === 'bulk'" @click="makeMissingCodes">{{ busy === "bulk" ? "Making codes…" : "Make missing codes" }}</button>
          <div v-if="codeQueue.length" class="mt-3 rounded-xl bg-hlgreen/40 p-3">
            <p class="text-sm font-bold">{{ codeQueue.length }} new code{{ codeQueue.length === 1 ? "" : "s" }}. Save them now, they are shown only once.</p>
            <button class="mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold" @click="downloadCodes(codeQueue)"><Download class="h-4 w-4" aria-hidden="true" />Download codes (Excel)</button>
            <ul class="mt-2 max-h-56 divide-y divide-ink/10 overflow-auto">
              <li v-for="code in codeQueue" :key="code.studentId" class="flex flex-wrap items-center gap-2 py-2 text-sm"><b class="min-w-0 flex-1 basis-28 break-words">{{ code.name }}</b><code class="break-all text-xs">{{ code.accessCode }}</code><button class="min-h-[40px] px-2 font-bold text-pen" @click="copyText(code.accessCode, 'Code copied')">Copy</button></li>
            </ul>
          </div>
        </div>
        <div class="border-t border-ink/10 pt-5">
          <h3 class="font-bold">Test results in Excel</h3>
          <button class="mt-3 min-h-[46px] w-full rounded-xl bg-white text-sm font-bold ring-1 ring-ink/15 disabled:opacity-50" :disabled="busy === 'export'" @click="exportResults({ kind: 'history' })">All students</button>
          <div class="mt-2 flex gap-2">
            <select v-model="reportBatch" aria-label="Batch" class="field min-w-0 flex-1"><option value="">Choose a batch</option><option v-for="batch in allBatches" :key="batch" :value="batch">{{ batch }}</option></select>
            <button class="min-h-[46px] shrink-0 rounded-xl bg-white px-4 text-sm font-bold ring-1 ring-ink/15 disabled:opacity-40" :disabled="!reportBatch || busy === 'export'" @click="exportResults({ kind: 'batch', batch: reportBatch })">Download batch</button>
          </div>
        </div>
        <p v-if="toolsError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ toolsError }}</p>
      </div>
    </AppSheet>

    <!-- Add / edit student -->
    <AppSheet :open="formOpen" :title="created ? (replacedCode ? 'New login code' : 'Student added') : editing ? 'Edit student' : 'Add student'" :subtitle="created ? undefined : 'Only name, class and roll number are required.'" @close="formOpen = false">
      <div v-if="created" class="space-y-4">
        <div class="rounded-2xl bg-hlgreen/35 p-4">
          <p class="font-display text-lg font-bold">{{ replacedCode ? `New code for ${created.name}` : `${created.name} is added` }}</p>
          <p class="mt-1 text-sm text-ink/65">Share this access code with the student. It is shown only now — you can make a new one later if it's lost.</p>
          <div class="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-white p-3">
            <code class="min-w-0 flex-1 break-all font-mono text-sm font-bold">{{ created.accessCode }}</code>
            <button class="min-h-[40px] rounded-lg border-2 border-ink/10 px-3 text-sm font-bold" @click="copyText(created.accessCode, 'Access code copied')">Copy</button>
          </div>
        </div>
        <a
          v-if="createdParentPhone"
          :href="whatsappLink(createdParentPhone, welcomeMessage(created, createdParentName))"
          target="_blank"
          rel="noopener"
          class="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#1FA45C] px-4 text-sm font-bold text-white"
        ><MessageCircle class="h-4 w-4" aria-hidden="true" />Send login details to parent on WhatsApp</a>
        <button v-else class="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-ink/10 bg-white px-4 text-sm font-bold" @click="copyText(welcomeMessage(created, ''), 'Message copied — paste it in WhatsApp or SMS')">Copy login message</button>
        <button v-if="createdParentPhone" class="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-[#1C7C3C] px-4 text-sm font-bold text-[#1C7C3C]" @click="sendParentApp(created.studentId)"><MessageCircle class="h-4 w-4" aria-hidden="true" />Send app to parent on WhatsApp</button>
      </div>

      <form v-else id="student-form" class="space-y-4" @submit.prevent="saveStudent">
        <div class="flex items-center gap-4">
          <div class="relative">
            <img v-if="photoPreview" :src="photoPreview" alt="Student photo" class="h-20 w-20 rounded-2xl object-cover ring-1 ring-ink/10" />
            <span v-else class="grid h-20 w-20 place-items-center rounded-2xl bg-white text-ink/30 ring-1 ring-dashed ring-ink/20"><Camera class="h-7 w-7" aria-hidden="true" /></span>
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="inline-flex min-h-[40px] cursor-pointer items-center rounded-lg border-2 border-ink/10 bg-white px-3 text-sm font-bold hover:border-ink/25">
              {{ photoPreview ? "Change photo" : "Add photo" }}
              <input type="file" accept="image/*" class="sr-only" @change="pickPhoto" />
            </label>
            <button v-if="photoPreview" type="button" class="text-left text-xs font-bold text-redmargin" @click="removePhoto">Remove photo</button>
          </div>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block sm:col-span-2"><span class="field-label">Full name *</span><input v-model.trim="form.name" required maxlength="100" autocomplete="off" class="field" placeholder="e.g. Aarav Patil" /></label>
          <label class="block"><span class="field-label">Class *</span><input v-model.trim="form.standard" required maxlength="80" list="class-options" class="field" placeholder="e.g. 12" /></label>
          <label class="block"><span class="field-label">Roll number *</span><input v-model.trim="form.rollNumber" :required="!editing" maxlength="80" inputmode="numeric" class="field" placeholder="e.g. 14" /></label>
          <label class="block"><span class="field-label">Batch</span><input v-model.trim="form.batch" maxlength="100" list="batch-options" class="field" placeholder="e.g. Science A" /></label>
          <label class="block"><span class="field-label">Parent phone</span><input v-model.trim="form.parentPhone" type="tel" inputmode="tel" maxlength="20" class="field" placeholder="10-digit mobile" /></label>
        </div>
        <datalist id="class-options"><option v-for="value in classes" :key="value" :value="value" /></datalist>
        <datalist id="batch-options"><option v-for="value in batches" :key="value" :value="value" /></datalist>

        <button type="button" class="text-sm font-bold text-pen" :aria-expanded="showMore" @click="showMore = !showMore">{{ showMore ? "− Fewer details" : "+ More details (parent, date of birth, address…)" }}</button>
        <div v-if="showMore" class="grid gap-3 sm:grid-cols-2">
          <label class="block"><span class="field-label">Parent name</span><input v-model.trim="form.parentName" maxlength="100" class="field" /></label>
          <label class="block"><span class="field-label">Parent email</span><input v-model.trim="form.parentEmail" type="email" maxlength="254" class="field" /></label>
          <label class="block"><span class="field-label">Student phone</span><input v-model.trim="form.phone" type="tel" inputmode="tel" maxlength="20" class="field" /></label>
          <label class="block"><span class="field-label">Student email</span><input v-model.trim="form.email" type="email" maxlength="254" class="field" /></label>
          <label class="block"><span class="field-label">Date of birth</span><input v-model="form.dateOfBirth" type="date" class="field" /></label>
          <label class="block"><span class="field-label">Gender</span>
            <select v-model="form.gender" class="field"><option value="">—</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></select>
          </label>
          <label class="block sm:col-span-2"><span class="field-label">School / college</span><input v-model.trim="form.schoolName" maxlength="150" class="field" /></label>
          <label class="block sm:col-span-2"><span class="field-label">Address</span><textarea v-model.trim="form.address" maxlength="500" rows="2" class="field py-2" /></label>
          <label class="block"><span class="field-label">Admission date</span><input v-model="form.admissionDate" type="date" class="field" /></label>
          <label class="block"><span class="field-label">Academic year</span><input v-model.trim="form.academicYear" maxlength="30" class="field" placeholder="e.g. 2026-27" /></label>
          <label class="block"><span class="field-label">Student ID / GR no.</span><input v-model.trim="form.externalId" maxlength="100" class="field" /></label>
          <label class="block"><span class="field-label">Subjects</span><input v-model.trim="form.subjects" maxlength="3000" class="field" placeholder="Leave empty for all subjects" /></label>
        </div>

        <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>
        <div v-if="editing" class="flex flex-wrap gap-2 border-t border-dashed border-ink/10 pt-4">
          <button v-if="editing.isActive" type="button" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-bold text-pen hover:bg-pen/10" @click="formOpen = false; openReports(editing.id)">
            <FileBarChart class="h-4 w-4" aria-hidden="true" />Report & remark
          </button>
          <button type="button" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-bold" :class="editing.isActive ? 'text-redmargin hover:bg-redmargin/10' : 'text-correct hover:bg-correct/10'" @click="formOpen = false; toggleActive(editing)">
            <Trash2 v-if="editing.isActive" class="h-4 w-4" aria-hidden="true" />{{ editing.isActive ? "Mark as left" : "Mark as active again" }}
          </button>
        </div>
      </form>

      <template #footer>
        <button v-if="created && replacedCode" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white" @click="formOpen = false">Done</button>
        <div v-else-if="created" class="flex gap-2">
          <button class="min-h-[48px] flex-1 rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="formOpen = false">Done</button>
          <button class="min-h-[48px] flex-1 rounded-xl bg-pen text-sm font-bold text-white" @click="addAnother">Add another</button>
        </div>
        <button v-else type="submit" form="student-form" :disabled="saving" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">
          {{ saving ? "Saving…" : editing ? "Save changes" : "Add student" }}
        </button>
      </template>
    </AppSheet>

    <!-- Excel import -->
    <AppSheet :open="importOpen" title="Import students from Excel" subtitle="Add many students at once from an .xlsx or .csv file." @close="importOpen = false">
      <div class="space-y-4">
        <ol class="space-y-3 text-sm">
          <li class="flex gap-3"><span class="step">1</span><div><p class="font-bold">Download the template</p><p class="text-ink/55">Fill one student per row. Only Name, Class and Roll number are required.</p>
            <button class="mt-2 inline-flex min-h-[40px] items-center gap-2 rounded-lg border-2 border-ink/10 bg-white px-3 text-sm font-bold" @click="downloadTemplate"><Download class="h-4 w-4" aria-hidden="true" />Template (.xlsx)</button></div></li>
          <li class="flex gap-3"><span class="step">2</span><div class="min-w-0 flex-1"><p class="font-bold">Choose your filled file</p>
            <label class="mt-2 flex min-h-[64px] cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-pen/30 bg-white px-4 text-center text-sm font-bold text-pen hover:bg-pen/5">
              {{ importFileName || "Tap to choose .xlsx or .csv" }}
              <input type="file" accept=".xlsx,.csv" class="sr-only" @change="pickImportFile" />
            </label></div></li>
        </ol>
        <p v-if="importError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ importError }}</p>
        <div v-if="importRows.length" class="rounded-xl bg-white p-3 text-sm ring-1 ring-ink/[0.07]">
          <p><b>{{ importRows.length }}</b> student{{ importRows.length === 1 ? "" : "s" }} found. First few:</p>
          <ul class="mt-2 space-y-1 text-ink/65">
            <li v-for="(row, index) in importRows.slice(0, 4)" :key="index" class="truncate">{{ row.name || "(no name)" }} · Class {{ row.standard || "?" }} · Roll {{ row.rollNumber || "?" }}</li>
          </ul>
        </div>
        <div v-if="importBusy" class="rounded-xl bg-white p-3 text-sm" role="status">Adding students… {{ importProgress }} / {{ importRows.length || importProgress }}</div>
        <div v-if="importResult" class="space-y-3">
          <p class="rounded-xl bg-hlgreen/35 p-3 text-sm font-bold" role="status">{{ importResult.created.length }} added<template v-if="importResult.skipped.length"> · {{ importResult.skipped.length }} already existed</template><template v-if="importResult.errors.length"> · {{ importResult.errors.length }} need fixing</template></p>
          <button v-if="importResult.created.length" class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-pen px-4 text-sm font-bold text-white" @click="downloadCodes(importResult.created)">
            <Download class="h-4 w-4" aria-hidden="true" />Download access codes (.xlsx)
          </button>
          <p v-if="importResult.created.length" class="text-xs text-ink/55">Download now — codes are shown only once. You can make new ones later from the student list.</p>
          <ul v-if="importResult.errors.length" class="max-h-48 space-y-1 overflow-auto rounded-xl bg-white p-3 text-xs ring-1 ring-redmargin/20">
            <li v-for="item in importResult.errors" :key="`e${item.row}`"><b>Row {{ item.row }}:</b> {{ item.message }}</li>
          </ul>
          <ul v-if="importResult.skipped.length" class="max-h-32 space-y-1 overflow-auto rounded-xl bg-white p-3 text-xs text-ink/55 ring-1 ring-ink/[0.07]">
            <li v-for="item in importResult.skipped" :key="`s${item.row}`"><b>Row {{ item.row }}:</b> {{ item.message }}</li>
          </ul>
        </div>
      </div>
      <template #footer>
        <button v-if="!importResult" :disabled="!importRows.length || importBusy" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-40" @click="runImport">
          {{ importBusy ? "Importing…" : importRows.length ? `Add ${importRows.length} students` : "Choose a file first" }}
        </button>
        <button v-else class="min-h-[48px] w-full rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="importOpen = false">Done</button>
      </template>
    </AppSheet>

    <Transition name="toast">
      <p v-if="toast" class="fixed inset-x-4 bottom-24 z-[95] mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-sm font-semibold text-white shadow-lg sm:bottom-8" role="status">{{ toast }}</p>
    </Transition>
    <ParentReportsSheet :open="reportsOpen" :institute-id="instituteId" :focus-student-id="reportsFor" @close="reportsOpen = false" />
  </section>
</template>

<style scoped>
.profile-action {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  gap: 0.5rem;
  border-radius: 0.75rem;
  padding: 0 0.9rem;
  font-size: 0.875rem;
  font-weight: 700;
}
.field {
  display: block;
  width: 100%;
  min-height: 46px;
  border-radius: 0.75rem;
  border: 1px solid rgb(35 32 58 / 0.15);
  background: #fff;
  padding: 0 0.85rem;
  font-size: 0.95rem;
}
.field:focus {
  outline: 2px solid #2F5FE0;
  outline-offset: 1px;
}
.field-label {
  display: block;
  margin-bottom: 0.3rem;
  font-size: 0.8rem;
  font-weight: 700;
  color: rgb(35 32 58 / 0.7);
}
.step {
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  flex-shrink: 0;
  border-radius: 999px;
  background: #FFD84D;
  font-weight: 800;
  font-size: 0.8rem;
}
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
