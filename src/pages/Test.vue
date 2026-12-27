<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue"
import { RouterLink, useRouter } from "vue-router"
import type { UniversalPaper } from "@/types"
import { getDB } from "@/lib/db"
import { platformApiUrl } from "@/lib/platformApi"
import { decodeSharedPaper, parseSharedPaper } from "@/lib/sharedTest"
import MathText from "@/components/MathText.vue"
import gsap from 'gsap'
import { t } from "@/lib/i18n"

const router = useRouter()
const paper = ref<UniversalPaper | null>(null)
const idx = ref(0)
const answers = ref<Record<string, string | string[]>>({})
const status = ref<Record<string, "notVisited"|"notAnswered"|"answered"|"marked"|"markedAnswered">>({})
const timeLeft = ref(0)
let timer: number | null = null
let testListenersAttached = false
const isSharedExam = ref(false)
const examStarted = ref(false)
const sharedLoadError = ref("")
const centralExamToken = ref("")
// "Start test" in the student portal: signed in, so no name or code to type.
const portalExamId = ref("")
const attemptsLeft = ref(0)
const signInNeeded = ref(false)
const starting = ref(false)
const clock = ref(Date.now())
let clockTimer: number | null = null
let serverAhead = 0
const centralExam = ref<{ id: string; title: string; subject: string; durationMinutes: number; startsAt: string; endsAt: string } | null>(null)
const centralAttemptId = ref("")
const centralAttemptSecret = ref("")
const centralDeadlineAt = ref<number | null>(null)
const centralSubmitting = ref(false)
const centralSubmitError = ref("")
const centralSaveWarning = ref("")
let centralSaveTimer: ReturnType<typeof setTimeout> | null = null
const studentName = ref("")
const studentStandard = ref("")
const studentRollNumber = ref("")
const studentBatch = ref("")
const studentEmail = ref("")
const studentCode = ref("")
const candidate = ref<{ name: string; standard: string; rollNumber: string; batch?: string; email?: string } | null>(null)
type CentralGrade = {
  marksObtained: number
  maximumMarks: number
  percentage: number
  accuracy: number
  correctCount: number
  incorrectCount: number
  unattemptedCount: number
}
const centralGrade = ref<CentralGrade | null>(null)
function isCentralGrade(value: unknown): value is CentralGrade {
  if (!value || typeof value !== "object") return false
  const grade = value as Record<string, unknown>
  return ["marksObtained", "maximumMarks", "percentage", "accuracy", "correctCount", "incorrectCount", "unattemptedCount"]
    .every((key) => typeof grade[key] === "number" && Number.isFinite(grade[key]))
}
/* ── 1. timer presets + practice mode ── */
const PRESETS = [15, 30, 60, 90, 120, 180]
const showPresetMenu = ref(false)
const customMins = ref("")
const practiceMode = ref(false)
watch(practiceMode, v => {
  if (!isSharedExam.value) {
    try { localStorage.setItem("rpdf2cbt-practice", v ? "1" : "0") } catch {}
  }
})
function setPreset(mins: number) {
  if (!paper.value || isSharedExam.value) return
  paper.value.meta.durationMinutes = mins
  if (!practiceMode.value) timeLeft.value = mins * 60
  // persist so back/refresh keeps it
  localStorage.setItem("rpdf2cbt-current", JSON.stringify(paper.value))
  showPresetMenu.value = false
}
function applyCustom() {
  const v = parseInt(customMins.value, 10)
  if (!isNaN(v) && v >= 5 && v <= 600) setPreset(v)
}
/* ── 4. font size + fullscreen ── */
const fontLevel = ref(1) // 0 small 1 normal 2 large 3 xl
try { const s = localStorage.getItem("rpdf2cbt-font"); if (s) fontLevel.value = Math.min(3, Math.max(0, parseInt(s,10)||1)) } catch {}
watch(fontLevel, v => { try { localStorage.setItem("rpdf2cbt-font", String(v)) } catch {} })
function incFont() { if (fontLevel.value < 3) fontLevel.value++ }
function decFont() { if (fontLevel.value > 0) fontLevel.value-- }
const qFontClass = computed(() => {
  const m = ["text-[14px] lg:text-[15px]", "text-[15px] lg:text-[16px]", "text-[17px] lg:text-[18px]", "text-[19px] lg:text-[20px]"]
  return m[fontLevel.value] || m[1]
})
/* proportional scaling — A-/A+ scales stem + options + feedback + NAT together */
const optFontClass = computed(() => {
  const m = ["text-[13px] lg:text-[14px]", "text-[15px]", "text-[17px] lg:text-[18px]", "text-[19px] lg:text-[20px]"]
  return m[fontLevel.value] || m[1]
})
const metaFontClass = computed(() => {
  const m = ["text-[10px]", "text-[11px]", "text-[12px]", "text-[13px]"]
  return m[fontLevel.value] || m[1]
})
const tinyFontClass = computed(() => {
  const m = ["text-[9px]", "text-[10px]", "text-[11px]", "text-[12px]"]
  return m[fontLevel.value] || m[1]
})
const isFullscreen = ref(false)
const violationCount = ref(0)
const violations = ref<{ reason: string; at: string }[]>([])
const warningOpen = ref(false)
const submitted = ref(false)
let focusIncident = false
const MAX_WARNINGS = 2
const MAX_VIOLATIONS = MAX_WARNINGS + 1
const CUSTOM_TONE_URL = `${import.meta.env.BASE_URL}audio/third-interruption.mp3`
let audioContext: AudioContext | null = null
const warningMessage = computed(() =>
  t("test.security.warningText").replace("{{count}}", String(violationCount.value)),
)

function primeAudio() {
  try {
    audioContext ??= new AudioContext()
    if (audioContext.state === "suspended") {
      void audioContext.resume().catch((error: unknown) => {
        console.warn("Unable to enable the test alert sound.", error)
      })
    }
  } catch (error) {
    console.warn("Web Audio is unavailable for the test alert sound.", error)
  }
}
function playFallbackTone() {
  if (!audioContext) {
    console.warn("The test alert tone could not be played because audio is unavailable.")
    return
  }
  try {
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    const startAt = audioContext.currentTime
    oscillator.type = "sine"
    oscillator.frequency.value = 880
    gain.gain.setValueAtTime(0.0001, startAt)
    gain.gain.exponentialRampToValueAtTime(0.2, startAt + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.35)
    oscillator.connect(gain)
    gain.connect(audioContext.destination)
    oscillator.start(startAt)
    oscillator.stop(startAt + 0.36)
  } catch (error) {
    console.warn("Unable to play the built-in test alert tone.", error)
  }
}
function playViolationTone() {
  const audio = new Audio(CUSTOM_TONE_URL)
  audio.volume = 0.8
  void audio.play().catch((error: unknown) => {
    console.warn("Custom test alert audio could not be played; using the built-in tone.", error)
    playFallbackTone()
  })
}

function toggleFullscreen() {
  const el = document.getElementById("test-root")
  if (!el) return
  if (!document.fullscreenElement) el.requestFullscreen?.()
  else document.exitFullscreen?.()
}
function onFsChange() { isFullscreen.value = !!document.fullscreenElement }
function recordViolation(reason: string) {
  if (submitted.value || focusIncident) return
  focusIncident = true
  violationCount.value += 1
  violations.value.push({ reason, at: new Date().toISOString() })
  if (violationCount.value >= MAX_VIOLATIONS) {
    playViolationTone()
    submit("violation_limit")
    return
  }
  warningOpen.value = true
}
function onVisibilityChange() {
  if (document.visibilityState === "hidden") recordViolation("page_hidden")
  else focusIncident = false
}
function onWindowBlur() {
  if (document.visibilityState !== "hidden") recordViolation("window_blurred")
}
function onWindowFocus() {
  if (document.visibilityState !== "hidden") focusIncident = false
}
onMounted(() => {
  document.addEventListener("fullscreenchange", onFsChange)
  window.addEventListener("pointerdown", primeAudio)
  window.addEventListener("keydown", primeAudio)
})
onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", onFsChange)
  document.removeEventListener("visibilitychange", onVisibilityChange)
  window.removeEventListener("blur", onWindowBlur)
  window.removeEventListener("focus", onWindowFocus)
  window.removeEventListener("pointerdown", primeAudio)
  window.removeEventListener("keydown", primeAudio)
})

const practiceFeedback = computed(() => {
  if (!practiceMode.value || !q.value) return null
  const a = answers.value[q.value.id]
  if (q.value.type === "msq") {
    const sel = (a as string[] | undefined) || []
    if (!sel.length) return null
    const exp = (q.value.answers || []).slice().sort().join(",")
    const got = [...sel].sort().join(",")
    const ok = got === exp
    return { ok, text: ok ? "Correct!" : `Wrong — correct: ${exp.split(",").map(i=>String.fromCharCode(65+Number(i))).join(", ")}` }
  }
  if (q.value.options) {
    if (!a) return null
    const ok = String(a) === String(q.value.answer)
    const expLetter = String.fromCharCode(64 + Number(q.value.answer))
    return { ok, text: ok ? "Correct!" : `Wrong — correct: ${expLetter}` }
  }
  if (q.value.type === "nat" || q.value.type === "fill-blank") {
    if (!a) return null
    const ok = String(a).trim() === String(q.value.answer).trim()
    return { ok, text: ok ? "Correct!" : `Wrong — correct: ${q.value.answer}` }
  }
  return null
})

/* ── 2. bookmarks / doubt ── */
const bookmarks = ref<Record<string, boolean>>({})
function toggleBookmark() {
  if (!q.value) return
  bookmarks.value[q.value.id] = !bookmarks.value[q.value.id]
  try { localStorage.setItem("rpdf2cbt-bookmarks", JSON.stringify(bookmarks.value)) } catch {}
}

/* ── 12. per-question timer analytics ── */
const timeSpent = ref<Record<string, number>>({})
let activeQId: string | null = null
let tickStart = Date.now()
function startQTimer(qId: string) {
  activeQId = qId
  tickStart = Date.now()
}
function flushQTimer() {
  if (!activeQId) return
  const delta = Math.round((Date.now() - tickStart) / 1000)
  if (delta > 0) timeSpent.value[activeQId] = (timeSpent.value[activeQId] || 0) + delta
  tickStart = Date.now()
}

const q = computed(() => paper.value?.questions[idx.value] ?? null)
const total = computed(() => paper.value?.questions.length ?? 0)

onMounted(async () => {
  const centralToken = new URLSearchParams(window.location.search).get("exam")
  const remotePaperId = new URLSearchParams(window.location.search).get("paper")
  const portalTest = new URLSearchParams(window.location.search).get("test")
  const sharedPayload = new URLSearchParams(window.location.hash.slice(1)).get("exam")
  if (centralToken || portalTest) clockTimer = window.setInterval(() => { clock.value = Date.now() + serverAhead }, 1000)
  if (portalTest && !centralToken) {
    portalExamId.value = portalTest
    isSharedExam.value = true
    try {
      const response = await fetch(platformApiUrl(`/api/platform/student/exams/${encodeURIComponent(portalTest)}`), { credentials: "same-origin" })
      const result = await response.json() as { exam?: typeof centralExam.value; attemptsLeft?: number; running?: boolean; now?: string; error?: string }
      signInNeeded.value = response.status === 401
      if (!response.ok) throw new Error(result.error || `Could not load this test (${response.status}).`)
      if (!result.exam) throw new Error("The exam service returned incomplete data.")
      centralExam.value = result.exam
      attemptsLeft.value = result.attemptsLeft ?? 0
      if (result.now) serverAhead = new Date(result.now).getTime() - Date.now()
      clock.value = Date.now() + serverAhead
      // Refreshed or came back in the middle of the test: the clock is running, so go straight in.
      if (result.running) await startPortalExam()
    } catch (error) {
      sharedLoadError.value = error instanceof Error ? error.message : String(error)
      return
    }
  } else if (centralToken) {
    centralExamToken.value = centralToken
    isSharedExam.value = true
    try {
      const response = await fetch(platformApiUrl(`/api/platform/public/exams/${encodeURIComponent(centralToken)}`))
      const result = await response.json() as { exam?: typeof centralExam.value; error?: string }
      if (!response.ok) throw new Error(result.error || `Could not load this exam (${response.status}).`)
      if (!result.exam) throw new Error("The exam service returned incomplete data.")
      centralExam.value = result.exam
    } catch (error) {
      sharedLoadError.value = error instanceof Error ? error.message : String(error)
      return
    }
    const savedAttempt = sessionStorage.getItem(`examnix-attempt-${centralToken}`)
    if (savedAttempt) {
      try {
        const saved = JSON.parse(savedAttempt) as {
          attemptId: string; attemptSecret: string; candidate: NonNullable<typeof candidate.value>
        }
        if (saved.attemptId && saved.attemptSecret) {
          centralAttemptId.value = saved.attemptId
          centralAttemptSecret.value = saved.attemptSecret
          candidate.value = saved.candidate
          const response = await fetch(platformApiUrl(`/api/platform/attempts/${encodeURIComponent(saved.attemptId)}`), {
            headers: { Authorization: `Bearer ${saved.attemptSecret}` },
          })
          const state = await response.json() as {
            attempt?: Partial<CentralGrade> & { deadlineAt?: string; answers?: Record<string, string | string[]>; timeSpent?: Record<string, number>; status?: string }
            paper?: unknown
            answers?: Record<string, string | string[]>
            error?: string
          }
          if (!response.ok) throw new Error(state.error || "Could not restore this attempt.")
          const restoredTimeSpent = state.attempt?.timeSpent || {}
          if (state.attempt?.status === "SUBMITTED") {
            if (!isCentralGrade(state.attempt)) throw new Error("The result service returned an incomplete grade.")
            centralGrade.value = state.attempt
            const result = {
              paper: state.paper,
              answers: state.answers || {},
              status: {},
              candidate: candidate.value,
              isSharedExam: true,
              createdAt: Date.now(),
              timeSpent: restoredTimeSpent,
              serverScore: {
                obtained: state.attempt.marksObtained,
                maximum: state.attempt.maximumMarks,
                percentage: state.attempt.percentage,
                accuracy: state.attempt.accuracy,
                correct: state.attempt.correctCount,
                incorrect: state.attempt.incorrectCount,
                unattempted: state.attempt.unattemptedCount,
              },
            }
            localStorage.setItem("rpdf2cbt-last-result", JSON.stringify(result))
            await router.replace("/shared-results")
            return
          }
          if (state.attempt?.deadlineAt) {
            paper.value = parseSharedPaper(state.paper)
            centralDeadlineAt.value = new Date(state.attempt.deadlineAt).getTime()
            answers.value = state.attempt.answers || {}
            timeSpent.value = state.attempt.timeSpent || {}
            status.value = Object.fromEntries(Object.entries(answers.value).map(([id, value]) => [
              id,
              Array.isArray(value) ? (value.length ? "answered" : "notAnswered") : value ? "answered" : "notAnswered",
            ])) as typeof status.value
            examStarted.value = true
            beginTest()
          }
        }
      } catch (error) {
        sharedLoadError.value = error instanceof Error ? error.message : String(error)
        return
      }
    }
  } else if (remotePaperId !== null) {
    const submittedKey = `rpdf2cbt-submitted-${remotePaperId}`
    if (sessionStorage.getItem(submittedKey) === "1") {
      await router.replace("/shared-results")
      return
    }
    isSharedExam.value = true
    try {
      const response = await fetch(`/api/shared-exam?id=${encodeURIComponent(remotePaperId)}`)
      const result = await response.json() as unknown
      if (!response.ok) {
        const detail = result && typeof result === "object" ? (result as { error?: unknown }).error : null
        throw new Error(typeof detail === "string" ? detail : `Could not load this test (${response.status}).`)
      }
      paper.value = parseSharedPaper(result)
    } catch (error) {
      sharedLoadError.value = error instanceof Error ? error.message : String(error)
      return
    }
  } else if (sharedPayload !== null) {
    isSharedExam.value = true
    try {
      paper.value = await decodeSharedPaper(sharedPayload)
    } catch (error) {
      sharedLoadError.value = error instanceof Error ? error.message : String(error)
      return
    }
  } else {
    const raw = localStorage.getItem("rpdf2cbt-current") || localStorage.getItem("rpdf2cbt-review")
    if (raw) paper.value = JSON.parse(raw)
    else {
      const rec = await getDB().papers.get("current")
      if (rec) paper.value = rec.paper
    }
  }
  // An institute test sends its questions only after the student starts.
  if (!centralExam.value && !paper.value?.questions.length) return
  if (!isSharedExam.value) {
    try { practiceMode.value = localStorage.getItem("rpdf2cbt-practice") === "1" } catch {}
  }
  // restore bookmarks
  try { bookmarks.value = JSON.parse(localStorage.getItem("rpdf2cbt-bookmarks") || "{}") } catch { bookmarks.value = {} }
  if (!isSharedExam.value) beginTest()
})

onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  if (clockTimer) clearInterval(clockTimer)
  if (testListenersAttached) {
    window.removeEventListener("keydown", onKey)
    document.removeEventListener("visibilitychange", onVisibilityChange)
    window.removeEventListener("blur", onWindowBlur)
    window.removeEventListener("focus", onWindowFocus)
  }
  flushQTimer()
  if (centralSaveTimer) clearTimeout(centralSaveTimer)
  if (centralAttemptId.value && !submitted.value) {
    void saveCentralAnswers(true).catch((error: unknown) => {
      console.warn("Could not save the final local answer snapshot.", error)
    })
  }
})

function startCountdown() {
  if (timer) clearInterval(timer)
  timer = window.setInterval(() => {
    if (!practiceMode.value) {
      if (timeLeft.value > 1) timeLeft.value -= 1
      else {
        timeLeft.value = 0
        submit("time_expired")
      }
    }
    if (activeQId) timeSpent.value[activeQId] = (timeSpent.value[activeQId] || 0) + 1
  }, 1000)
}

function beginTest() {
  if (!paper.value || !paper.value.questions.length) return
  timeLeft.value = centralDeadlineAt.value
    ? Math.max(0, Math.ceil((centralDeadlineAt.value - Date.now()) / 1000))
    : paper.value.meta.durationMinutes * 60
  paper.value.questions.forEach((qq) => {
    if (!status.value[qq.id]) status.value[qq.id] = "notVisited"
    if (timeSpent.value[qq.id] == null) timeSpent.value[qq.id] = 0
  })
  status.value[paper.value.questions[0].id] = "notAnswered"
  startQTimer(paper.value.questions[0].id)
  startCountdown()
  if (!testListenersAttached) {
    document.addEventListener("visibilitychange", onVisibilityChange)
    window.addEventListener("blur", onWindowBlur)
    window.addEventListener("focus", onWindowFocus)
    window.addEventListener("keydown", onKey)
    testListenersAttached = true
  }
}

type StartedAttempt = {
  attemptId?: string; attemptSecret?: string; deadlineAt?: string; paper?: unknown
  answers?: Record<string, string | string[]>; timeSpent?: Record<string, number>
  student?: { name: string; standard: string; rollNumber: string; batch: string }
}
/** Takes the questions, the clock and any answers already saved for this attempt. */
function openAttempt(result: StartedAttempt) {
  if (!result.attemptId || !result.attemptSecret || !result.deadlineAt || !result.paper) throw new Error("The exam service returned an invalid attempt.")
  paper.value = parseSharedPaper(result.paper)
  centralAttemptId.value = result.attemptId
  centralAttemptSecret.value = result.attemptSecret
  centralDeadlineAt.value = new Date(result.deadlineAt).getTime() - serverAhead
  answers.value = result.answers || {}
  timeSpent.value = result.timeSpent || {}
  status.value = Object.fromEntries(Object.entries(answers.value).map(([id, value]) => [id, value.length ? "answered" : "notAnswered"])) as typeof status.value
}
const notStarted = computed(() => Boolean(centralExam.value && clock.value < new Date(centralExam.value.startsAt).getTime()))
const ended = computed(() => Boolean(centralExam.value && clock.value > new Date(centralExam.value.endsAt).getTime()))
const examTime = (value: string) => new Date(value).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })

async function startPortalExam() {
  if (starting.value) return
  starting.value = true
  sharedLoadError.value = ""
  try {
    const response = await fetch(platformApiUrl(`/api/platform/student/exams/${encodeURIComponent(portalExamId.value)}/attempts`), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startRequestKey: crypto.randomUUID() }),
    })
    const result = await response.json() as StartedAttempt & { error?: string }
    signInNeeded.value = response.status === 401
    if (!response.ok) throw new Error(result.error || `Could not start the test (${response.status}).`)
    openAttempt(result)
    candidate.value = result.student ?? null
    examStarted.value = true
    beginTest()
  } catch (error) {
    sharedLoadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    starting.value = false
  }
}

async function startSharedExam() {
  if (!isSharedExam.value || !studentName.value.trim() || !studentStandard.value.trim() || !studentRollNumber.value.trim()) return
  candidate.value = {
    name: studentName.value.trim(),
    standard: studentStandard.value.trim(),
    rollNumber: studentRollNumber.value.trim(),
    batch: studentBatch.value.trim(),
    email: studentEmail.value.trim(),
  }
  if (centralExamToken.value) {
    if (starting.value) return
    starting.value = true
    sharedLoadError.value = ""
    try {
      const startRequestKey = crypto.randomUUID()
      const response = await fetch(platformApiUrl(`/api/platform/public/exams/${encodeURIComponent(centralExamToken.value)}/attempts`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: candidate.value.name,
          standard: candidate.value.standard,
          rollNumber: candidate.value.rollNumber,
          batch: candidate.value.batch,
          email: candidate.value.email || null,
          studentCode: studentCode.value.trim(),
          startRequestKey,
        }),
      })
      const result = await response.json() as StartedAttempt & { error?: string }
      if (!response.ok) throw new Error(result.error || `Could not start the exam (${response.status}).`)
      openAttempt(result)
      sessionStorage.setItem(`examnix-attempt-${centralExamToken.value}`, JSON.stringify({
        attemptId: result.attemptId,
        attemptSecret: result.attemptSecret,
        candidate: candidate.value,
      }))
    } catch (error) {
      sharedLoadError.value = error instanceof Error ? error.message : String(error)
      return
    } finally {
      starting.value = false
    }
  }
  examStarted.value = true
  beginTest()
}

async function saveCentralAnswers(keepalive = false) {
  if (!centralAttemptId.value || !centralAttemptSecret.value || submitted.value) return
  const response = await fetch(platformApiUrl(`/api/platform/attempts/${encodeURIComponent(centralAttemptId.value)}/answers`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${centralAttemptSecret.value}`,
    },
    body: JSON.stringify({ answers: answers.value, timeSpent: timeSpent.value }),
    keepalive,
  })
  const result = await response.json() as { error?: string }
  if (!response.ok) throw new Error(result.error || `Could not save your answers (${response.status}).`)
  centralSaveWarning.value = ""
}

function scheduleCentralSave(delay: number) {
  if (!centralAttemptId.value || submitted.value) return
  if (centralSaveTimer) clearTimeout(centralSaveTimer)
  centralSaveTimer = setTimeout(() => {
    centralSaveTimer = null
    void saveCentralAnswers().catch((error: unknown) => {
      centralSaveWarning.value = error instanceof Error ? error.message : "Your latest answers could not be saved."
    })
  }, delay)
}

watch(answers, () => scheduleCentralSave(1200), { deep: true })
// The time counter changes every second, so it must never push back a waiting save of the answers.
watch(timeSpent, () => { if (!centralSaveTimer) scheduleCentralSave(30_000) }, { deep: true })

function displayOption(option: string): string {
  return option.replace(/^\s*(?:\([A-D]\)|[A-D][.)])\s*/i, "")
}

function selectOption(optIdx: string) {
  if (!q.value) return
  if (q.value.type === "msq") {
    const cur = (answers.value[q.value.id] as string[] | undefined) || []
    const next = cur.includes(optIdx) ? cur.filter((x) => x !== optIdx) : [...cur, optIdx].sort()
    answers.value[q.value.id] = next
    status.value[q.value.id] = next.length ? "answered" : "notAnswered"
    return
  }
  answers.value[q.value.id] = optIdx
  status.value[q.value.id] = "answered"
}

/* ── 4. keyboard ── */
function onKey(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return
  if (showPresetMenu.value) return
  // ArrowLeft / ArrowRight → prev / next question (as requested)
  if (e.key === 'ArrowRight') { e.preventDefault(); if (idx.value < total.value - 1) go(idx.value + 1); return }
  if (e.key === 'ArrowLeft') { e.preventDefault(); if (idx.value > 0) go(idx.value - 1); return }
  const k = e.key.toLowerCase()
  if (k >= '1' && k <= '4' && q.value?.options) {
    const oi = parseInt(k, 10) - 1
    if (oi < q.value.options.length) {
      e.preventDefault()
      if (q.value.type === 'msq') selectOption(String(oi))
      else selectOption(String(oi + 1))
    }
  } else if (k === 'm') { e.preventDefault(); mark() }
  else if (k === 'n') { e.preventDefault(); if (idx.value < total.value - 1) go(idx.value + 1) }
  else if (k === 'p') { e.preventDefault(); if (idx.value > 0) go(idx.value - 1) }
  else if (k === 'c') { e.preventDefault(); clearResponse() }
  else if (k === 'b') { e.preventDefault(); toggleBookmark() }
}

function go(n: number) {
  if (!paper.value) return
  if (n < 0 || n >= total.value) return
  flushQTimer()
  const nextId = paper.value.questions[n].id
  if (status.value[nextId] === "notVisited") status.value[nextId] = "notAnswered"
  idx.value = n
  startQTimer(nextId)
}

function mark() {
  if (!q.value) return
  const s = status.value[q.value.id]
  status.value[q.value.id] = s === "answered" ? "markedAnswered" : s === "marked" ? "notAnswered" : "marked"
}

function markNext() { mark(); if (idx.value < total.value - 1) go(idx.value + 1) }

function clearResponse() {
  if (!q.value) return
  delete answers.value[q.value.id]
  status.value[q.value.id] = "notAnswered"
}

/** NAT virtual keypad */
function natKey(k: string) {
  if (!q.value) return
  const cur = (answers.value[q.value.id] as string) || ""
  if (k === "⌫") { answers.value[q.value.id] = cur.slice(0, -1); return }
  if (k === "✓") { // commit
    status.value[q.value.id] = cur ? "answered" : status.value[q.value.id]
    return
  }
  if (k === "+/-") { // toggle sign — only when there is something to toggle
    if (!cur || cur === "-") { answers.value[q.value.id] = cur ? "" : "-"; return }
    answers.value[q.value.id] = cur.startsWith("-") ? cur.slice(1) : "-" + cur
    return
  }
  if (k === "." && cur.includes(".")) return
  if (cur.replace("-", "").replace(".", "").length >= 10) return
  answers.value[q.value.id] = cur + k
}

/** Save & Next — commit current selection state and advance */
function saveNext() {
  if (!q.value) return
  const a = answers.value[q.value.id]
  const has = q.value.type === "msq" ? ((a as string[]) || []).length > 0 : !!a
  status.value[q.value.id] = has ? "answered" : "notAnswered"
  if (idx.value < total.value - 1) go(idx.value + 1)
}

const counts = computed(() => {
  const c = { answered: 0, notAnswered: 0, notVisited: 0, marked: 0, markedAnswered: 0 }
  for (const qq of paper.value?.questions || []) c[status.value[qq.id] || "notVisited"]++
  return c
})
const bookmarkCount = computed(() => Object.values(bookmarks.value).filter(Boolean).length)

/* ── palette colour fix for practice mode ── */
function isCorrectForPalette(qq: UniversalPaper["questions"][number]): boolean {
  const a: unknown = answers.value[qq.id]
  if (qq.type === "msq") {
    const sel = (a as string[] | undefined) || []
    const exp = (qq.answers || []).slice().sort().join(",")
    return sel.length > 0 && [...sel].sort().join(",") === exp
  }
  return !!a && String(a) === String(qq.answer)
}
function hasAttemptForPalette(qq: UniversalPaper["questions"][number]): boolean {
  const a: unknown = answers.value[qq.id]
  if (qq.type === "msq") return Array.isArray(a) && (a as string[]).length > 0
  return !!a
}
function paletteClass(qq: UniversalPaper["questions"][number]): string {
  const st = status.value[qq.id] || "notVisited"
  if (st === "markedAnswered") return "bg-[#8b5cf6] text-white"
  if (st === "marked") return "bg-[#8b5cf6] text-white"
  if (practiceMode.value && hasAttemptForPalette(qq)) {
    return isCorrectForPalette(qq) ? "bg-correct text-white" : "bg-redmargin text-white"
  }
  if (st === "answered") return "bg-correct text-white"
  if (st === "notAnswered") return "bg-redmargin text-white"
  return "bg-paper border border-dashed border-ink/30 text-ink/45"
}

/* practice legend counts — must match paletteClass (marked stays purple) */
const practiceCounts = computed(() => {
  let correct = 0, wrong = 0
  for (const qq of paper.value?.questions || []) {
    const st = status.value[qq.id] || "notVisited"
    if (st === "marked" || st === "markedAnswered") continue
    if (!hasAttemptForPalette(qq)) continue
    if (isCorrectForPalette(qq)) correct++
    else wrong++
  }
  return { correct, wrong }
})

async function submit(reason: "manual" | "time_expired" | "violation_limit" = "manual") {
  if (!paper.value || submitted.value || centralSubmitting.value) return
  if (timer) clearInterval(timer)
  flushQTimer()
  if (centralAttemptId.value && centralAttemptSecret.value) {
    centralSubmitting.value = true
    centralSubmitError.value = ""
    if (centralSaveTimer) clearTimeout(centralSaveTimer)
    try {
      const response = await fetch(platformApiUrl(`/api/platform/attempts/${encodeURIComponent(centralAttemptId.value)}/submit`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${centralAttemptSecret.value}`,
        },
        body: JSON.stringify({
          answers: answers.value,
          timeSpent: timeSpent.value,
          reason,
          idempotencyKey: `${centralAttemptId.value}:submit`,
        }),
      })
      const serverResult = await response.json() as { paper?: unknown; answers?: Record<string, string | string[]>; attempt?: unknown; error?: string }
      if (!response.ok) throw new Error(serverResult.error || `Could not submit the exam (${response.status}).`)
      if (!serverResult.paper || !serverResult.answers) throw new Error("The result service returned an incomplete submission.")
      if (!isCentralGrade(serverResult.attempt)) throw new Error("The result service returned an incomplete grade.")
      centralGrade.value = serverResult.attempt
      paper.value = parseSharedPaper(serverResult.paper)
      answers.value = serverResult.answers
      sessionStorage.setItem(`examnix-submitted-${centralAttemptId.value}`, "1")
    } catch (error) {
      centralSubmitError.value = error instanceof Error ? error.message : String(error)
      centralSubmitting.value = false
      return
    }
    centralSubmitting.value = false
  }
  submitted.value = true
  warningOpen.value = false
  // 9. streak — local daily
  try {
    const today = new Date().toISOString().slice(0, 10)
    const raw = localStorage.getItem("rpdf2cbt-streak")
    const s = raw ? JSON.parse(raw) : { count: 0, lastDate: "", best: 0 }
    if (s.lastDate !== today) {
      const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
      s.count = s.lastDate === yest ? s.count + 1 : 1
      s.lastDate = today
      s.best = Math.max(s.best || 0, s.count)
      localStorage.setItem("rpdf2cbt-streak", JSON.stringify(s))
    }
  } catch {}
  const result = {
    paperId: "current",
    paper: paper.value,
    candidate: candidate.value,
    isSharedExam: isSharedExam.value,
    answers: { ...answers.value },
    status: { ...status.value },
    timeLeft: timeLeft.value,
    timeSpent: { ...timeSpent.value },
    ...(centralGrade.value ? {
      serverScore: {
        obtained: centralGrade.value.marksObtained,
        maximum: centralGrade.value.maximumMarks,
        percentage: centralGrade.value.percentage,
        accuracy: centralGrade.value.accuracy,
        correct: centralGrade.value.correctCount,
        incorrect: centralGrade.value.incorrectCount,
        unattempted: centralGrade.value.unattemptedCount,
      },
    } : {}),
    bookmarks: { ...bookmarks.value },
    security: {
      autoSubmitted: reason !== "manual",
      reason,
      violationCount: violationCount.value,
      violations: [...violations.value],
    },
    createdAt: Date.now(),
  }
  localStorage.setItem("rpdf2cbt-last-result", JSON.stringify(result))
  if (isSharedExam.value) {
    const remotePaperId = new URLSearchParams(window.location.search).get("paper")
    sessionStorage.setItem("rpdf2cbt-shared-submitted", "1")
    if (remotePaperId) sessionStorage.setItem(`rpdf2cbt-submitted-${remotePaperId}`, "1")
  }
  const isCorrect = (qq: typeof paper.value.questions[number]) => {
    const a = answers.value[qq.id]
    if (qq.type === "msq") {
      const sel = (a as string[] | undefined) || []
      const exp = (qq.answers || []).slice().sort()
      return sel.length === exp.length && sel.every((v, i) => v === exp[i])
    }
    return !!a && (a as string) === qq.answer
  }
  const correct = paper.value.questions.filter(isCorrect).length
  getDB().results.add({ paperId: "current", paper: paper.value, score: { total: total.value, obtained: correct, percentage: Math.round(100*correct/total.value) }, breakdown: [], createdAt: Date.now() })
  if (isSharedExam.value) router.replace("/shared-results")
  else router.push("/results")
}

const fmt = computed(() => {
  const m = Math.floor(timeLeft.value/60); const s = timeLeft.value%60
  return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`
})

// Question transition animation
watch(idx, () => {
  const sheet = document.querySelector('.q-sheet')
  if (sheet) {
    gsap.fromTo(sheet, { opacity: 0.5, y: 12 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' })
  }
})

// Timer urgency shake when <60s
watch(timeLeft, (val) => {
  if (val === 60) {
    const timerEl = document.querySelector('.timer-display')
    if (timerEl) {
      gsap.fromTo(timerEl, { x: -3 }, { x: 0, duration: 0.4, ease: 'elastic.out(1,0.3)', repeat: 2 })
    }
  }
})
</script>

<template>
  <div v-if="portalExamId && !examStarted" class="paper-page grid min-h-dvh place-items-center px-4 py-6 text-ink">
    <section class="w-full max-w-lg rounded-2xl bg-white p-5 shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06] sm:p-8">
      <template v-if="centralExam">
        <p class="text-sm font-bold text-pen">{{ centralExam.subject }}</p>
        <h1 class="mt-1 break-words font-display text-2xl font-extrabold leading-tight sm:text-3xl">{{ centralExam.title }}</h1>
        <dl class="mt-5 divide-y divide-ink/[0.07] rounded-xl bg-paper px-4 text-sm">
          <div class="flex justify-between gap-4 py-3"><dt class="text-ink/65">Time to answer</dt><dd class="font-bold">{{ centralExam.durationMinutes }} minutes</dd></div>
          <div class="flex justify-between gap-4 py-3"><dt class="text-ink/65">{{ notStarted ? "Starts" : "Open until" }}</dt><dd class="text-right font-bold">{{ examTime(notStarted ? centralExam.startsAt : centralExam.endsAt) }}</dd></div>
        </dl>
      </template>
      <div v-else-if="!sharedLoadError" class="h-40 animate-pulse rounded-xl bg-paper" aria-busy="true" aria-label="Loading the test" />
      <p v-if="sharedLoadError" class="mt-4 rounded-lg border border-redmargin/30 bg-redmargin/[0.06] px-3 py-2.5 text-sm text-redmargin" role="alert">{{ sharedLoadError }}</p>
      <RouterLink v-if="signInNeeded" :to="{ path: '/student/portal', query: { next: `/give-exam?test=${portalExamId}` } }" class="mt-5 grid min-h-[52px] place-items-center rounded-xl bg-pen px-5 font-bold text-white">Sign in with your student code</RouterLink>
      <template v-else-if="centralExam">
        <p v-if="ended" class="mt-5 rounded-xl bg-paper p-4 text-center font-bold">This test has ended.</p>
        <p v-else-if="!attemptsLeft" class="mt-5 rounded-xl bg-paper p-4 text-center font-bold">You have already taken this test.</p>
        <template v-else>
          <p class="mt-4 text-sm text-ink/70">The time starts when you press Start test, and it does not stop if you close this page. Keep your internet on.</p>
          <button class="mt-5 min-h-[52px] w-full rounded-xl bg-pen px-5 text-base font-bold text-white hover:bg-pen/90 disabled:opacity-50" :disabled="notStarted || starting" @click="startPortalExam">{{ starting ? "Starting…" : notStarted ? "Not started yet" : "Start test" }}</button>
        </template>
      </template>
      <RouterLink to="/student/portal" class="mt-3 grid min-h-[44px] place-items-center text-sm font-bold text-pen">Back to my portal</RouterLink>
    </section>
  </div>
  <div v-else-if="!paper && !centralExam" class="paper-page min-h-screen grid place-items-center text-ink">
    <div class="text-center px-5">
      <img v-if="!sharedLoadError" src="/images/notebook/empty-state-mascot.webp" alt="" class="w-36 mx-auto mb-4" loading="lazy" />
      <p class="font-hand text-2xl text-ink/50 -rotate-2">{{ sharedLoadError || t('test.empty.hand') }}</p>
      <div v-if="!sharedLoadError" class="font-display font-bold text-2xl mt-1">{{ t('test.empty.title') }}</div>
      <button v-if="!isSharedExam" class="mt-4 px-5 py-2.5 rounded-xl bg-pen text-white text-sm font-bold" @click="router.push('/review')">{{ t('test.empty.cta') }}</button>
    </div>
  </div>
  <div v-else-if="isSharedExam && !examStarted" class="paper-page min-h-dvh flex items-start justify-center px-4 py-6 text-ink sm:px-5 sm:py-10">
    <form class="relative my-auto w-full max-w-lg overflow-hidden rounded-2xl bg-white/95 p-4 shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06] sm:p-6 md:p-8" @submit.prevent="startSharedExam">
      <span class="paper-sticker absolute right-6 top-5 text-2xl" aria-hidden="true">✏️</span>
      <div class="font-mono text-[11px] uppercase tracking-[0.25em] text-pen">{{ t('test.student.eyebrow') }}</div>
      <h1 class="mt-2 break-words font-display text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{{ paper?.meta.title ?? centralExam?.title }}</h1>
      <p v-if="centralExam && notStarted" class="mt-3 rounded-lg bg-hlyellow/40 px-3 py-2.5 text-sm font-bold">This test starts on {{ examTime(centralExam.startsAt) }}.</p>
      <p class="mt-2 text-sm leading-relaxed text-ink/60">{{ t('test.student.intro') }}</p>
      <p v-if="sharedLoadError" class="mt-4 rounded-lg border border-redmargin/30 bg-redmargin/[0.06] px-3 py-2.5 text-sm text-redmargin" role="alert">{{ sharedLoadError }}</p>
      <div class="mt-6 grid gap-4">
        <label class="grid gap-1.5 text-sm font-semibold">
          {{ t('test.student.name') }}
          <input v-model.trim="studentName" required maxlength="80" autocomplete="name" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
        </label>
        <label class="grid gap-1.5 text-sm font-semibold">
          {{ t('test.student.standard') }}
          <input v-model.trim="studentStandard" required maxlength="40" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
        </label>
        <label class="grid gap-1.5 text-sm font-semibold">
          {{ t('test.student.rollNumber') }}
          <input v-model.trim="studentRollNumber" required maxlength="40" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
        </label>
        <template v-if="centralExamToken">
          <label class="grid gap-1.5 text-sm font-semibold">
            Batch
            <input v-model.trim="studentBatch" required maxlength="100" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <label class="grid gap-1.5 text-sm font-semibold">
            Email <span class="font-normal text-ink/50">(optional)</span>
            <input v-model.trim="studentEmail" type="email" maxlength="254" autocomplete="email" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <label class="grid gap-1.5 text-sm font-semibold">
            Institute student access code
            <input v-model.trim="studentCode" required maxlength="100" autocomplete="off" class="min-h-[44px] rounded-lg border border-ink/15 bg-paper px-3 py-2 font-mono font-normal focus:outline-none focus:ring-2 focus:ring-pen/40" />
          </label>
          <p class="-mt-2 text-xs leading-relaxed text-ink/50">Use the unique access code issued by your institute. It connects your exam history without relying on roll number alone.</p>
        </template>
      </div>
      <p class="mt-4 rounded-lg bg-hlyellow/20 px-3 py-2.5 text-xs leading-relaxed text-ink/70">{{ t('test.student.privacy') }}</p>
      <button type="submit" :disabled="starting" class="mt-5 min-h-[46px] w-full rounded-xl bg-pen px-5 py-3 text-sm font-bold text-white disabled:opacity-50 shadow-[0_12px_28px_-14px_rgba(61,91,217,0.7)] transition-transform hover:-translate-y-0.5 hover:bg-pen/90">{{ t('test.student.start') }} →</button>
      <RouterLink v-if="centralExamToken" to="/student/history" class="mt-4 block text-center text-sm font-semibold text-pen underline">Already submitted an exam? View your results</RouterLink>
    </form>
  </div>
  <div id="test-root" v-else-if="paper" class="min-h-screen lg:h-screen lg:overflow-hidden bg-paper flex flex-col text-ink">
    <div v-if="warningOpen" class="fixed inset-0 z-[100] grid place-items-center bg-ink/60 px-4 py-6" role="alertdialog" aria-modal="true" aria-labelledby="security-warning-title">
      <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div class="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-redmargin/10 text-xl text-redmargin">!</div>
        <h2 id="security-warning-title" class="font-display text-xl font-extrabold">{{ t('test.security.warningTitle') }}</h2>
        <p class="mt-2 text-sm leading-relaxed text-ink/70">{{ warningMessage }}</p>
        <p class="mt-3 rounded-lg bg-paper px-3 py-2 text-sm font-bold">{{ t('test.security.warningCount') }} {{ violationCount }} / {{ MAX_WARNINGS }}</p>
        <p class="mt-3 text-xs leading-relaxed text-ink/50">{{ t('test.security.limitation') }}</p>
        <button class="mt-5 min-h-[44px] w-full rounded-xl bg-pen px-4 py-2.5 text-sm font-bold text-white" @click="warningOpen = false">{{ t('test.security.continue') }}</button>
      </div>
    </div>
    <!-- exam header -->
    <div class="bg-white/90 backdrop-blur border-b-2 border-ink/[0.07] px-4 lg:px-5 py-3 flex flex-wrap items-center justify-between gap-2 sticky top-0 z-30">
      <div class="font-display font-bold flex items-center gap-2.5 tracking-tight min-w-0 flex-1">
        <span class="w-2.5 h-2.5 rounded-full bg-correct shrink-0"></span>
        <span class="truncate break-words min-w-0">{{ paper.meta.title }}</span>
        <span class="paper-sticker hidden sm:inline-block text-sm" aria-hidden="true">✦</span>
        <span class="hidden sm:inline font-mono text-[10px] text-ink/35">· {{ paper.meta.durationMinutes }} min</span>
      </div>
      <div class="flex items-center gap-1.5 lg:gap-2 shrink-0">
        <div class="hidden sm:flex items-center gap-1 rounded-full border border-ink/10 bg-paper p-1">
          <button @click="decFont" :disabled="fontLevel===0" class="w-7 h-7 grid place-items-center rounded-full text-xs font-bold hover:bg-white disabled:opacity-30" title="Smaller font">A-</button>
          <button @click="incFont" :disabled="fontLevel===3" class="w-7 h-7 grid place-items-center rounded-full text-sm font-bold hover:bg-white disabled:opacity-30" title="Larger font">A+</button>
        </div>
        <button @click="toggleFullscreen" :title="isFullscreen ? 'Exit fullscreen' : 'Fullscreen — hall feel'" class="hidden lg:grid h-10 w-10 place-items-center rounded-xl border border-ink/10 bg-white text-ink/60 hover:text-ink hover:border-ink/20 transition-colors">
          <svg v-if="!isFullscreen" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
          <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3v5H3M16 3v5h5M3 16v5h5M16 16v5h5"/></svg>
        </button>
        <button v-if="!isSharedExam" @click="practiceMode = !practiceMode" :class="['min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors', practiceMode ? 'bg-hlyellow border-hlyellow text-ink' : 'bg-paper border-ink/12 text-ink/60 hover:border-ink/30']" :title="practiceMode ? 'Exit practice — back to timed exam' : 'Practice: instant feedback, no timer'">{{ practiceMode ? '✓ Practice' : 'Practice' }}</button>
        <div class="relative">
          <button v-if="!practiceMode && !isSharedExam" @click="showPresetMenu = !showPresetMenu" class="timer-display min-h-[40px] flex items-center gap-1.5 font-mono text-sm font-bold px-3.5 py-1.5 rounded-lg tabular-nums border" :class="timeLeft < 300 ? 'bg-redmargin/10 text-redmargin animate-pulse border-redmargin/20' : 'bg-paper text-ink/70 border-ink/10 hover:border-pen/40'">{{ fmt }} <span class="text-[10px] opacity-50">▼</span></button>
          <span v-else-if="practiceMode" class="min-h-[40px] flex items-center font-mono text-xs font-bold px-3 py-1.5 rounded-lg bg-hlyellow/20 border border-hlyellow text-ink">No timer</span>
          <span v-else class="timer-display min-h-[40px] flex items-center font-mono text-sm font-bold px-3.5 py-1.5 rounded-lg tabular-nums border bg-paper text-ink/70 border-ink/10">{{ fmt }}</span>
          <div v-if="showPresetMenu" class="absolute right-0 top-full mt-2 w-64 bg-white rounded-xl shadow-xl ring-1 ring-ink/10 p-3 z-50">
            <div class="font-mono text-[10px] font-bold tracking-wider text-ink/50 mb-2">TIMER PRESET — tap to switch</div>
            <div class="grid grid-cols-3 gap-1.5">
              <button v-for="m in PRESETS" :key="m" @click="setPreset(m)" :class="['py-2 rounded-lg text-xs font-bold border transition-colors', paper.meta.durationMinutes===m ? 'bg-pen text-white border-pen' : 'bg-paper border-ink/10 hover:border-pen text-ink/70']">{{ m }}m</button>
            </div>
            <div class="flex gap-1.5 mt-2.5">
              <input v-model="customMins" placeholder="Custom mins (5-600)" type="number" class="flex-1 min-w-0 border border-ink/15 rounded-lg px-2.5 py-2 text-xs bg-paper focus:outline-none focus:ring-2 focus:ring-pen/40" />
              <button @click="applyCustom" class="px-4 py-2 rounded-lg bg-ink text-white text-xs font-bold hover:bg-ink/90">Set</button>
            </div>
            <button @click="showPresetMenu=false" class="mt-2 w-full py-1.5 text-[11px] text-ink/40 hover:text-ink">Close</button>
          </div>
        </div>
        <button :disabled="centralSubmitting" class="min-h-[40px] px-5 py-2.5 rounded-xl bg-pen hover:bg-pen/90 text-white text-sm font-bold transition-colors disabled:opacity-50" @click="submit()">{{ centralSubmitting ? 'Submitting…' : t('test.submit') }}</button>
      </div>
    </div>
    <div v-if="candidate" class="shrink-0 border-b border-ink/[0.07] bg-hlyellow/15 px-4 py-1.5 font-mono text-[10px] text-ink/60 break-words">
      {{ candidate.name }} · {{ candidate.standard }} · {{ candidate.rollNumber }}
    </div>
    <div v-if="centralSaveWarning || centralSubmitError" class="shrink-0 border-b border-redmargin/20 bg-redmargin/[0.06] px-4 py-2 text-sm text-redmargin" role="alert">
      {{ centralSubmitError || centralSaveWarning }}
      <button v-if="centralSubmitError" class="ml-2 font-bold underline" @click="submit('manual')">Retry submission</button>
    </div>
    <div v-if="showPresetMenu" class="fixed inset-0 z-20" @click="showPresetMenu=false"></div>

    <div class="flex-1 lg:min-h-0 flex flex-col lg:flex-row">
      <!-- question sheet — fills all leftover space, seamless white -->
      <div class="flex-1 lg:min-h-0 lg:overflow-hidden flex flex-col bg-white min-w-0 overflow-hidden">
        <div class="flex-1 lg:overflow-y-auto px-4 lg:px-6 md:px-10 py-5 md:py-6 min-w-0">
        <div v-if="q" class="q-sheet min-w-0 break-words">
          <div :class="['flex flex-wrap items-center gap-2 font-mono tracking-wider text-ink/50 uppercase break-words', metaFontClass]">
              <span>Q{{ q.number }} / {{ total }}</span><span class="text-ink/25">·</span>
              <span class="break-words">{{ q.type.toUpperCase() }}</span><span class="text-ink/25">·</span>
              <span class="truncate break-words min-w-0">{{ q.subject || t('test.general') }}</span>
              <span v-if="q.hasDiagram" class="bg-hlyellow text-ink px-2 py-0.5 rounded-full font-sans font-bold normal-case tracking-normal break-words">{{ t('test.diagramBelow') }}</span>
              <button @click="toggleBookmark" :title="bookmarks[q.id] ? 'Remove bookmark (B)' : 'Bookmark doubt (B)'" :class="['ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold border transition-colors', metaFontClass, bookmarks[q.id] ? 'bg-hlyellow border-hlyellow text-ink' : 'bg-paper border-ink/15 text-ink/50 hover:border-hlyellow hover:text-ink']">{{ bookmarks[q.id] ? '★ Bookmarked' : '☆ Bookmark' }}</button>
            </div>
            <div :class="['mt-1 font-mono text-ink/35 hidden sm:block', tinyFontClass]">Keys: 1-4 select · ←/→ or N/P next/prev · M mark · C clear · B bookmark</div>
            <div :class="['mt-3.5 leading-relaxed whitespace-pre-wrap break-words overflow-hidden', qFontClass]"><MathText :text="q.text" /></div>
            <div v-if="q.diagrams?.length" class="mt-3 flex gap-2.5 flex-wrap">
              <img v-for="d in q.diagrams" :key="d" :src="d" class="max-h-44 max-w-full rounded-lg border border-ink/10 bg-white" />
            </div>

            <div v-if="q.options" class="mt-5 grid gap-2.5 min-w-0">
              <template v-if="q.type==='msq'">
                <label v-for="(opt, oi) in q.options" :key="oi" :class="['flex items-center gap-3 text-left rounded-xl border-2 px-4 py-3 cursor-pointer transition-all min-h-[44px] break-words', optFontClass, ((answers[q.id] as string[])||[]).includes(String(oi)) ? 'border-pen bg-pen/[0.05] font-medium' : 'border-ink/10 bg-paper hover:border-ink/25']">
                  <input type="checkbox" :checked="((answers[q.id] as string[])||[]).includes(String(oi))" @change="selectOption(String(oi))" class="accent-pen w-4 h-4 shrink-0" />
                  <span class="font-mono text-[0.85em] text-ink/50 shrink-0">{{ String.fromCharCode(65+oi) }}.</span><span class="min-w-0 flex-1 break-words"><MathText :text="displayOption(opt)" /></span>
                </label>
              </template>
              <template v-else>
                <button v-for="(opt, oi) in q.options" :key="oi" @click="selectOption(String(oi+1))" :class="['text-left rounded-xl border-2 px-4 py-3 transition-all min-h-[44px] break-words overflow-hidden', optFontClass, answers[q.id]===String(oi+1) ? 'border-pen bg-pen text-white font-medium' : 'border-ink/10 bg-paper hover:border-ink/30']">
                  <span class="font-mono text-[0.85em] mr-2.5 shrink-0" :class="answers[q.id]===String(oi+1) ? 'text-white/70' : 'text-ink/50'">{{ String.fromCharCode(65+oi) }}.</span><span class="min-w-0 break-words"><MathText :text="displayOption(opt)" /></span>
                </button>
              </template>
            </div>
            <div v-if="practiceMode && practiceFeedback" :class="['mt-4 px-4 py-3 rounded-xl border-2 font-semibold flex items-center gap-2', optFontClass, practiceFeedback.ok ? 'bg-correct/[0.08] border-correct/30 text-green-700' : 'bg-redmargin/[0.06] border-redmargin/30 text-redmargin']">
              <span class="w-7 h-7 rounded-full grid place-items-center text-[0.9em] font-bold shrink-0" :class="practiceFeedback.ok ? 'bg-correct text-white' : 'bg-redmargin text-white'">{{ practiceFeedback.ok ? '✓' : '✗' }}</span>
              <span>{{ practiceFeedback.text }}</span>
            </div>

            <div v-if="q.type==='nat'" class="mt-5 flex flex-wrap items-start gap-4 min-w-0">
              <div class="min-w-0">
                <div :class="['font-mono uppercase tracking-wider text-ink/45 mb-1.5', tinyFontClass]">{{ t('test.nat.answer') }}</div>
                <div :class="['w-full max-w-48 h-11 rounded-lg border-2 border-pen/40 bg-paper grid place-items-center font-mono font-bold tabular-nums break-all px-2', qFontClass]">{{ answers[q.id] || '—' }}</div>
              </div>
              <div class="w-full max-w-52 min-w-0">
                <div :class="['w-full h-11 rounded-lg border-2 border-pen/40 bg-paper grid place-items-center font-mono font-bold tabular-nums mb-2 break-all px-2', qFontClass]">{{ answers[q.id] || '' }}</div>
                <div class="grid grid-cols-3 gap-1.5">
                  <button v-for="k in ['1','2','3','4','5','6','7','8','9','.','0','+/-']" :key="k" @click="natKey(k)" :class="['w-full min-h-[44px] h-11 rounded-lg border border-ink/15 bg-paper font-bold text-ink hover:border-pen hover:text-pen transition-colors', optFontClass]">{{ k }}</button>
                </div>
                <div class="grid grid-cols-3 gap-1.5 mt-1.5">
                  <button @click="natKey('⌫')" :class="['min-h-[44px] h-11 rounded-lg border border-redmargin/40 bg-redmargin/[0.07] text-redmargin grid place-items-center hover:bg-redmargin/[0.12] transition-colors', optFontClass]" :title="t('test.nat.backspaceT')">⌫</button>
                  <button @click="natKey('✓')" :class="['col-span-2 min-h-[44px] h-11 rounded-lg border border-pen/40 bg-pen/[0.08] text-pen grid place-items-center font-bold hover:bg-pen/[0.14] transition-colors', optFontClass]" :title="t('test.nat.saveAnsT')">✓</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- classic CBT action bar — pinned under the sheet -->
        <div class="shrink-0 bg-white border-t-2 border-ink/[0.07] px-3 lg:px-4 md:px-6 py-3">
          <div class="flex flex-wrap items-center gap-2 lg:gap-2.5">
            <button class="min-h-[40px] px-3 lg:px-4 py-2.5 rounded-lg bg-[#8b5cf6] text-white text-sm font-bold hover:brightness-110 transition-colors break-words" @click="markNext">{{ t('test.markForReview') }}</button>
            <button class="min-h-[40px] px-3 lg:px-4 py-2.5 rounded-lg border-2 border-correct/50 text-sm font-bold text-green-700 hover:bg-correct/[0.06] transition-colors break-words" @click="clearResponse">{{ t('test.clearResponse') }}</button>
            <button :disabled="idx===0" @click="go(idx-1)" class="min-h-[40px] ml-auto px-3 lg:px-4 py-2.5 rounded-lg bg-ink/[0.06] text-sm font-bold text-ink/70 hover:bg-ink/[0.1] transition-colors disabled:opacity-40 disabled:pointer-events-none">‹‹ {{ t('test.back') }}</button>
            <button v-if="idx < total-1" @click="saveNext" class="min-h-[40px] px-6 lg:px-8 py-2.5 rounded-lg bg-pen text-white text-sm font-bold transition-transform hover:-translate-y-0.5 break-words">{{ t('test.saveNext') }}</button>
            <button v-else @click="submit()" class="min-h-[40px] px-6 lg:px-8 py-2.5 rounded-lg bg-correct text-white text-sm font-bold break-words">{{ t('test.submitTest') }}</button>
          </div>
        </div>
      </div>

      <!-- classic CBT right panel -->
      <aside class="lg:w-80 shrink-0 bg-white border-t-2 lg:border-t-0 lg:border-l-2 border-ink/[0.07] flex flex-col lg:h-full lg:min-h-0">
        <div class="shrink-0 px-4 py-3 border-b border-ink/[0.08] bg-paper/60 flex items-center justify-between">
          <div class="font-mono text-[10px] uppercase tracking-[0.25em] text-ink/50">{{ t('test.palette') }}</div>
          <div class="font-mono text-[10px] text-ink/45">{{ total }} {{ t('test.qsUnit') }}</div>
        </div>

        <div class="shrink-0 px-4 py-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] font-medium text-ink/60 border-b border-ink/[0.06]">
          <div v-if="!practiceMode" class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-correct inline-block"></span> {{ t('test.legend.answered') }} ({{ counts.answered }})</div>
          <div v-if="!practiceMode" class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-redmargin inline-block"></span> {{ t('test.legend.notAnswered') }} ({{ counts.notAnswered }})</div>
          <div v-if="practiceMode" class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-correct inline-block"></span> Correct ({{ practiceCounts.correct }})</div>
          <div v-if="practiceMode" class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-redmargin inline-block"></span> Wrong ({{ practiceCounts.wrong }})</div>
          <div class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-[#8b5cf6] inline-block"></span> {{ t('test.legend.marked') }} ({{ counts.marked }})</div>
          <div class="flex items-center gap-1.5"><span class="relative w-3.5 h-3.5 rounded bg-[#8b5cf6] inline-block"><span class="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-correct border border-white"></span></span> {{ t('test.legend.ansMarked') }} ({{ counts.markedAnswered }})</div>
          <div class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-paper border border-dashed border-ink/35 inline-block"></span> {{ t('test.legend.notVisited') }} ({{ counts.notVisited }})</div>
          <div class="flex items-center gap-1.5"><span class="w-3.5 h-3.5 rounded bg-hlyellow border border-hlyellow inline-block grid place-items-center text-[9px]">★</span> Bookmarks ({{ bookmarkCount }})</div>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto px-4 py-4 overflow-x-hidden">
          <div class="grid grid-cols-5 gap-2 lg:grid-cols-5">
            <button v-for="(qq,i) in paper.questions" :key="qq.id" @click="go(i)" :class="['w-10 h-10 min-h-[40px] min-w-[40px] rounded-lg text-xs font-bold transition-all relative grid place-items-center', idx===i ? 'ring-2 ring-pen ring-offset-2 ring-offset-white' : '', paletteClass(qq), bookmarks[qq.id] ? 'ring-1 ring-hlyellow' : '']">{{ qq.number }}<span v-if="status[qq.id]==='markedAnswered'" class="absolute -bottom-1 -right-1 w-3 h-3 rounded-full bg-correct border border-white"></span><span v-if="bookmarks[qq.id]" class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-hlyellow border-2 border-white grid place-items-center text-[8px] leading-none">★</span></button>
          </div>

          <div class="mt-5 grid grid-cols-2 gap-2">
            <button class="min-h-[40px] py-2.5 rounded-xl border-2 border-ink/12 text-xs font-bold text-ink/70 hover:border-ink/30 transition-colors disabled:opacity-40" @click="go(idx-1)" :disabled="idx===0">{{ t('test.prev') }}</button>
            <button class="min-h-[40px] py-2.5 rounded-xl border-2 border-ink/12 text-xs font-bold text-ink/70 hover:border-ink/30 transition-colors disabled:opacity-40" @click="go(idx+1)" :disabled="idx===total-1">{{ t('test.next') }}</button>
          </div>
        </div>

        <div class="shrink-0 p-4 pt-3 border-t border-ink/[0.08] bg-paper/40">
          <div class="text-[11px] font-mono text-ink/50 mb-2 break-words">{{ counts.answered + counts.markedAnswered }}/{{ total }} {{ t('test.attemptedSuffix') }}</div>
          <button class="w-full min-h-[44px] py-3 rounded-xl bg-correct text-white text-sm font-extrabold tracking-wide hover:brightness-110 transition-colors" @click="submit()">{{ t('test.submit') }}</button>
        </div>
      </aside>
    </div>
  </div>
</template>
