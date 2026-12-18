<script setup lang="ts">
import AppNav from '@/components/AppNav.vue'
import { ref, onMounted, computed, nextTick } from "vue"
import { useRouter } from "vue-router"
import gsap from "gsap"
import { ScrollTrigger } from 'gsap/ScrollTrigger'
gsap.registerPlugin(ScrollTrigger)
import { renderMath } from "@/lib/math"
import MathText from "@/components/MathText.vue"
import { t } from "@/lib/i18n"
import { loadProviders, fetchEnvStatus, chat, type ProviderEntry } from "@/lib/providers"
import { buildTutorMessages, parseTutorRevision, type TutorRevision } from "@/lib/aiTutor"
const router = useRouter()

interface LastResult {
  paper: import("@/types").UniversalPaper
  answers: Record<string, string | string[]>
  createdAt: number
  candidate?: { name: string; standard: string; rollNumber: string } | null
  isSharedExam?: boolean
  timeSpent?: Record<string, number>
  bookmarks?: Record<string, boolean>
  security?: { autoSubmitted: boolean; reason: string }
  serverScore?: {
    obtained: number
    maximum: number
    percentage: number
    accuracy: number
    correct: number
    incorrect: number
    unattempted: number
  }
}
const result = ref<LastResult | null>(null)
const scoreDisplay = ref(0)
const revisionCache = ref<Record<string, TutorRevision>>({})
const revisionLoading = ref<Record<string, boolean>>({})
const revisionErrors = ref<Record<string, string>>({})
const isSharedExamResult = computed(() => {
  const sharedRoute = router.currentRoute.value.name === "shared-results"
  const sharedQuery = new URLSearchParams(window.location.search).get("shared") === "1"
  const submittedSharedResult = sessionStorage.getItem("rpdf2cbt-shared-submitted") === "1"
  return sharedRoute || sharedQuery || submittedSharedResult || result.value?.isSharedExam === true
})

onMounted(async () => {
  const raw = localStorage.getItem("rpdf2cbt-last-result")
  if (raw) { try { result.value = JSON.parse(raw) } catch {} }
  if (!result.value) return
  await nextTick()
  const s = stats.value!
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scoreDisplay.value = s.score
    return
  }
  gsap.from(".res-hero", { y: 40, opacity: 0, duration: 0.9, ease: "power4.out" })
  gsap.from(".stat-card", { y: 50, opacity: 0, duration: 0.7, stagger: 0.1, delay: 0.15, ease: "power3.out" })
  const scoreObj = { v: 0 }
  gsap.to(scoreObj, { v: s.score, duration: 1.6, delay: 0.4, ease: "power2.out", onUpdate: () => (scoreDisplay.value = Math.round(scoreObj.v)) })
  gsap.fromTo(".bar-fill", { width: "0%" }, { width: (i, el: HTMLElement) => el.dataset.w || "0%", duration: 1.2, delay: 0.6, stagger: 0.12, ease: "power3.out" })

  // Donut ring animation
  document.querySelectorAll('.donut-seg').forEach((seg) => {
    const el = seg as SVGGeometryElement
    const target = el.getAttribute('stroke-dasharray') || '0 339.3'
    el.setAttribute('stroke-dasharray', '0 339.3')
    gsap.to(el, { attr: { 'stroke-dasharray': target }, duration: 1.2, delay: 0.8, ease: 'power3.out' })
  })

  // Verdict row cascade
  ScrollTrigger.batch('.verdict-row', {
    onEnter: batch => gsap.from(batch, { x: -20, opacity: 0, duration: 0.4, stagger: 0.04, ease: 'power2.out' }),
    start: 'top 92%',
    once: true
  })

  // Grade circle bounce
  const gradeEl = document.querySelector('.grade')
  if (gradeEl) {
    gsap.from(gradeEl, { scale: 0, rotation: -20, duration: 0.6, delay: 0.3, ease: 'back.out(2)' })
  }

  if (s.total > 0 && s.correct / s.total >= 0.6) {
    try {
      const confetti = (await import("canvas-confetti")).default
      // Burst from center
      confetti({ particleCount: 80, spread: 60, origin: { y: 0.5, x: 0.5 }, colors: ["#3D5BD9", "#F6A81C", "#0F9488", "#F2726B"] })
      // Side bursts
      setTimeout(() => {
        confetti({ particleCount: 40, angle: 60, spread: 55, origin: { x: 0 }, colors: ["#3D5BD9", "#F6A81C"] })
        confetti({ particleCount: 40, angle: 120, spread: 55, origin: { x: 1 }, colors: ["#0F9488", "#F2726B"] })
      }, 300)
    } catch {}
  }
})

const stats = computed(() => {
  if (!result.value) return null
  const qs = result.value.paper.questions
  let correct=0, wrong=0, unattempted=0, score=0
  const bySubject: Record<string,{total:number,correct:number}> = {}
  for (const q of qs) {
    const ans: string | string[] | undefined = result.value!.answers[q.id] as unknown as string | string[] | undefined
    const subj = q.subject || "General"
    if (!bySubject[subj]) bySubject[subj] = { total:0, correct:0 }
    bySubject[subj].total++
    const isMsq = q.type === "msq"
    const isCorrect = isMsq
      ? Array.isArray(ans) && (ans as string[]).slice().sort().join(",") === (q.answers||[]).slice().sort().join(",") && (ans as string[]).length>0
      : ans === q.answer
    const isAttempted = isMsq ? Array.isArray(ans) && (ans as string[]).length>0 : !!ans
    if (!isAttempted) unattempted++
    else if (isCorrect) { correct++; bySubject[subj].correct++; score += q.marks }
    else { wrong++; score += - (q.negativeMarks || 0) }
  }
  const serverScore = result.value.serverScore
  if (serverScore) {
    correct = serverScore.correct
    wrong = serverScore.incorrect
    unattempted = serverScore.unattempted
    score = serverScore.obtained
  }
  return { correct, wrong, unattempted, score, total: qs.length, bySubject }
})

const analytics = computed(() => {
  const s = stats.value
  if (!s || !result.value) return null
  let maxMarks = result.value.serverScore?.maximum || 0
  if (!result.value.serverScore) {
    for (const q of result.value.paper.questions) maxMarks += q.marks || 0
  }
  const attempted = s.correct + s.wrong
  const pct = result.value.serverScore?.percentage ?? (maxMarks ? Math.round((s.score / maxMarks) * 100) : 0)
  const accuracy = result.value.serverScore?.accuracy ?? (attempted ? Math.round((s.correct / attempted) * 100) : 0)
  const segs = [
    { key: "correct", n: s.correct, color: "#0F9488" },
    { key: "wrong", n: s.wrong, color: "#E5534B" },
    { key: "skipped", n: s.unattempted, color: "#C9C6D8" },
  ].filter((x) => x.n > 0)
  const C = 2 * Math.PI * 54
  let acc = 0
  const arcs = segs.map((seg) => {
    const len = s.total ? (seg.n / s.total) * C : 0
    const arc = { ...seg, dasharray: `${len} ${C - len}`, offset: C / 4 - acc }
    acc += len
    return arc
  })
  const strip = result.value.paper.questions.map((q) => {
    const a: unknown = result.value!.answers[q.id]
    const isMsq = q.type === "msq"
    const correct = isMsq ? Array.isArray(a) && (a as string[]).slice().sort().join(",") === (q.answers || []).slice().sort().join(",") : a === q.answer
    const att = isMsq ? Array.isArray(a) && (a as string[]).length > 0 : !!a
    return { id: q.id, num: q.number, st: (correct ? "c" : att ? "w" : "s") as "c" | "w" | "s" }
  })
  // per-type performance
  const byType: Record<string, { total: number; correct: number }> = {}
  for (const q of result.value.paper.questions) {
    const tt = byType[q.type] || (byType[q.type] = { total: 0, correct: 0 })
    tt.total++
    const st = strip.find((x) => x.id === q.id)!.st
    if (st === "c") tt.correct++
  }
  return { maxMarks, pct, accuracy, arcs, strip, attempted, byType }
})

function verdictOf(q: import("@/types").UniversalQuestion): "c" | "w" | "s" {
  const a: unknown = result.value?.answers[q.id]
  const isMsq = q.type === "msq"
  const correct = isMsq ? Array.isArray(a) && (a as string[]).slice().sort().join(",") === (q.answers || []).slice().sort().join(",") : a === q.answer
  const att = isMsq ? Array.isArray(a) && (a as string[]).length > 0 : !!a
  return correct ? "c" : att ? "w" : "s"
}

/** Deep link into Priza (/priza?topic=...) for a short narrated whiteboard video on this question. */
function prizaLink(q: import("@/types").UniversalQuestion): string {
  const plain = (q.text || "")
    .replace(/\$\$?([^$]*)\$\$?/g, " $1 ") // keep the maths, drop the $ delimiters
    .replace(/\\(?:text|mathrm|mathbf)\{([^}]*)\}/g, "$1")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}_^*#`>|]/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
  const context = [q.subject, q.topic].filter(Boolean).join(" · ")
  const lead = context ? `${context}: ` : ""
  const topic = `Explain how to solve this exam question — ${lead}${plain}`.slice(0, 280)
  return `/priza?topic=${encodeURIComponent(topic)}`
}

async function generateRevision(q: import("@/types").UniversalQuestion, force = false) {
  if (!result.value || (!force && revisionCache.value[q.id]) || revisionLoading.value[q.id]) return
  revisionLoading.value = { ...revisionLoading.value, [q.id]: true }
  revisionErrors.value = { ...revisionErrors.value, [q.id]: "" }

  try {
    const envStatus = await fetchEnvStatus()
    const providers = loadProviders()
    const isConfigured = (provider: ProviderEntry) =>
      (!provider.isPreset && !!provider.apiKey?.trim()) ||
      (provider.isPreset && !!provider.envKey && envStatus[provider.envKey] === true)
    const usableProviders = providers.filter(isConfigured)
    if (!usableProviders.length) {
      throw new Error("Examnix Mentor is not available yet. Please try again later.")
    }

    const { system, user } = buildTutorMessages(q, result.value.answers[q.id], result.value.paper.meta.title)
    let content = ""
    let lastError: unknown = null
    for (const provider of usableProviders) {
      const models = [...new Set([provider.model, ...provider.models].filter((model): model is string => !!model))]
      for (const model of models) {
        try {
          content = await chat(provider, {
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            temperature: 0.2,
            maxTokens: 3500,
            responseFormat: { type: "json_object" },
          })
          if (content) break
        } catch (error) {
          lastError = error
        }
      }
      if (content) break
    }
    if (!content) throw lastError instanceof Error ? lastError : new Error("Examnix Mentor is temporarily unavailable.")
    const revision = parseTutorRevision(content)
    revisionCache.value = { ...revisionCache.value, [q.id]: revision }
  } catch (error) {
    let message = error instanceof Error ? error.message : "Unable to generate revision guidance."
    const jsonStart = message.indexOf("{")
    if (jsonStart >= 0) {
      try {
        const detail = JSON.parse(message.slice(jsonStart)) as { error?: unknown }
        if (typeof detail.error === "string") message = detail.error
      } catch {}
    }
    if (/timed?\s*out|timeout|abort/i.test(message)) {
      message = "Examnix Mentor took too long to respond. Please try again."
    } else if (/429|rate.?limit/i.test(message)) {
      message = "Examnix Mentor is busy right now. Please wait a moment and try again."
    } else if (/503|UNAVAILABLE|high demand/i.test(message)) {
      message = "Examnix Mentor is experiencing high demand. Please try again in a moment."
    } else if (/502|504|temporarily unavailable|service unavailable/i.test(message)) {
      message = "Examnix Mentor is temporarily unavailable. Please try again shortly."
    }
    revisionErrors.value = { ...revisionErrors.value, [q.id]: message }
  } finally {
    revisionLoading.value = { ...revisionLoading.value, [q.id]: false }
  }
}

/** human-readable "your answer" — option TEXT not raw index */
function yourAnswerText(q: import("@/types").UniversalQuestion): string {
  const a: unknown = result.value?.answers[q.id]
  if (q.type === "msq") {
    if (!Array.isArray(a) || !a.length) return "—"
    return a.map((i) => q.options?.[Number(i)] ?? `${t("results.optFallback")} ${i}`).join("  ·  ")
  }
  if (a == null || a === "") return "—"
  if (q.options && /^\d+$/.test(String(a))) return q.options[Number(a) - 1] ?? String(a)
  return String(a)
}

function correctAnswerText(q: import("@/types").UniversalQuestion): string {
  if (q.type === "msq") return (q.answers || []).map((i) => q.options?.[Number(i)] ?? `${t("results.optFallback")} ${i}`).join("  ·  ") || "—"
  if (q.options && /^\d+$/.test(q.answer)) return q.options[Number(q.answer) - 1] ?? q.answer
  return q.answer || "—"
}

const takenMeta = computed(() => ({
  when: result.value ? new Date(result.value.createdAt).toLocaleString() : "—",
  platform: `Examnix PDF2CBT · ${t("results.webApp")}`,
  duration: result.value ? `${result.value.paper.meta.durationMinutes} min` : "—",
}))

/* ── 12. per-question time analytics ── */
const timeAnalytics = computed(() => {
  const r: any = result.value as any
  if (!r?.timeSpent || !r?.paper?.questions) return null
  const entries = r.paper.questions.map((qq: any) => ({
    id: qq.id,
    num: qq.number,
    text: qq.text?.slice(0, 60) || "",
    secs: r.timeSpent[qq.id] || 0,
    verdict: verdictOf(qq),
  }))
  const totalSec = entries.reduce((a: number, x: any) => a + x.secs, 0)
  const avg = entries.length ? Math.round(totalSec / entries.length) : 0
  const sorted = [...entries].sort((a: any, b: any) => b.secs - a.secs)
  const slowest = sorted.slice(0, 5)
  const fastest = [...entries].sort((a: any, b: any) => a.secs - b.secs).slice(0, 3)
  const fmt = (s: number) => s < 60 ? `${s}s` : `${Math.floor(s/60)}m ${s%60}s`
  return { entries, totalSec, avg, slowest, fastest, fmt }
})

/* ── 9. streak ── */
const streakInfo = computed(() => {
  try {
    const raw = localStorage.getItem("rpdf2cbt-streak")
    if (!raw) return null
    const s = JSON.parse(raw)
    return s.count ? s : null
  } catch { return null }
})

function renderLatex(text: string): string {
  return renderMath(text || "")
}

function printWindow(title: string, bodyHTML: string, filename: string) {
  // Same robust pattern as Review.vue — self-printing window, never blank
  const w = window.open('', '_blank')
  if (w) {
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css"><style>body{margin:0;padding:20px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1B1E3C;background:#fff} @media print{body{padding:0} @page{margin:12mm} .no-print{display:none}} img{max-width:100%} .katex{font-size:1em}</style></head><body>${bodyHTML}<script>setTimeout(()=>{focus();print()}, 500)<\/script></body></html>`)
    w.document.close()
    return true
  }
  return false
}

async function saveWithHtml2pdf(el: HTMLElement, filename: string) {
  const { default: html2pdf } = await import('html2pdf.js')
  const wrapper = document.createElement('div')
  // keep in viewport but invisible — html2canvas can't capture left:-9999px (blank bug)
  wrapper.style.cssText = 'position:absolute;left:0;top:0;width:210mm;background:#fff;opacity:0;pointer-events:none;z-index:-1;overflow:visible;'
  wrapper.appendChild(el)
  document.body.appendChild(wrapper)
  try {
    const imgs = Array.from(el.querySelectorAll('img')) as HTMLImageElement[]
    await Promise.all(imgs.map(img => img.complete && img.naturalWidth > 0 ? Promise.resolve() : new Promise<void>(res => {
      const to = setTimeout(() => res(), 2500)
      img.onload = () => { clearTimeout(to); res() }
      img.onerror = () => { clearTimeout(to); res() }
    })))
    if ((document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts?.ready) { try { await (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready } catch {} }
    await new Promise(r => setTimeout(r, 280))
    // NOTE: set() BEFORE from() — reverse order produces blank/corrupt PDFs
    await (html2pdf() as unknown as { set: (o: unknown) => { from: (e: HTMLElement) => { save: () => Promise<void> } } }).set({
      margin: 10,
      filename,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, allowTaint: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0, logging: false, windowWidth: el.scrollWidth },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(el).save()
  } finally {
    if (wrapper.parentNode) document.body.removeChild(wrapper)
  }
}

function exportPdf() {
  if (!result.value) { window.print(); return }
  const html = buildFullReportHTML()
  const title = `${result.value.paper.meta.title || 'paper'} — Result`
  const fname = `result-${(result.value.paper.meta.title || 'paper').replace(/[^a-z0-9]+/gi, '-').slice(0, 48)}.pdf`
  if (printWindow(title, html, fname)) return
  const div = document.createElement('div')
  div.innerHTML = html
  div.style.cssText = 'font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1B1E3C;background:#fff;padding:18px 20px;width:100%;box-sizing:border-box;font-size:13px;line-height:1.55;'
  saveWithHtml2pdf(div, fname).catch(() => alert('PDF failed — please allow popups and use Ctrl+P → Save as PDF.'))
}

/* ── inline 10s feedback (free-tier, no DB) ── */
const inlineHardest = ref('')
const inlineText = ref('')
const inlineSent = ref(false)
const inlineLoading = ref(false)
async function submitInlineFeedback() {
  if (!inlineText.value.trim() && !inlineHardest.value) return
  inlineLoading.value = true
  try {
    await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hardest: inlineHardest.value, text: inlineText.value.trim(), mood: 'inline-results', path: '/results' }) })
    try { const arr = JSON.parse(localStorage.getItem('rpdf2cbt-feedback')||'[]'); arr.push({ hardest: inlineHardest.value, text: inlineText.value.trim(), at: new Date().toISOString(), path: '/results' }); localStorage.setItem('rpdf2cbt-feedback', JSON.stringify(arr.slice(-50))) } catch {}
    inlineSent.value = true
  } catch { inlineSent.value = true } finally { inlineLoading.value = false }
}

function esc(s: string): string { const d = typeof document !== 'undefined' ? document.createElement('div') : null as unknown as HTMLDivElement; if (!d) return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); d.textContent = s; return d.innerHTML }

function buildRevisionHTML(q: import("@/types").UniversalQuestion): string {
  const revision = revisionCache.value[q.id]
  if (!revision) return ''
  const steps = revision.solutionSteps.map((step) =>
    `<li style="margin:3px 0;">${renderLatex(step)}</li>`
  ).join('')
  const takeaways = revision.revisionTakeaways.map((item) =>
    `<li style="margin:3px 0;">${renderLatex(item)}</li>`
  ).join('')
  const optionAnalysis = revision.optionAnalysis.map((item) =>
    `<div style="margin-top:5px;padding:5px 7px;border-radius:6px;background:#fff;"><b style="color:${item.correct ? '#0F9488' : '#E5534B'};">${item.correct ? 'Correct' : 'Incorrect'}:</b> ${renderLatex(item.option)} — ${renderLatex(item.explanation)}</div>`
  ).join('')
  const practice = revision.practiceQuestion.question
    ? `<div style="margin-top:8px;border-top:1px solid #1B1E3C12;padding-top:8px;"><b>Practice question</b><div style="margin-top:3px;">${renderLatex(revision.practiceQuestion.question)}</div>${(revision.practiceQuestion.options || []).map((option) => `<div style="margin-top:3px;">${renderLatex(option)}</div>`).join('')}<div style="margin-top:5px;color:#0F9488;"><b>Answer:</b> ${renderLatex(revision.practiceQuestion.answer)}</div><div style="margin-top:3px;color:#1B1E3C70;">${renderLatex(revision.practiceQuestion.explanation)}</div></div>`
    : ''
  return `
    <div style="margin:8px 0 0 18px;padding:9px 10px;border:1px solid #3D5BD930;border-radius:8px;background:#3D5BD908;">
      <div style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#3D5BD9;">Examnix Mentor · ${esc(revision.mistakeCategory.replace('_', ' '))}</div>
      <div style="margin-top:5px;font-weight:700;">${renderLatex(revision.understanding)}</div>
      <div style="margin-top:4px;color:#1B1E3C99;">${renderLatex(revision.conceptExplanation)}</div>
      ${revision.formula ? `<div style="margin-top:7px;text-align:center;padding:6px;background:#F7F8FC;border-radius:6px;">${renderLatex(revision.formula)}</div>` : ''}
      ${steps ? `<ol style="margin:7px 0 0;padding-left:20px;color:#1B1E3C99;">${steps}</ol>` : ''}
      ${revision.wrongAnswerAnalysis ? `<div style="margin-top:7px;padding:6px 8px;border-radius:6px;background:#E5534B0c;color:#1B1E3C99;">${renderLatex(revision.wrongAnswerAnalysis)}</div>` : ''}
      ${optionAnalysis ? `<div style="margin-top:7px;"><b>Option analysis</b>${optionAnalysis}</div>` : ''}
      ${revision.answerKeyNote ? `<div style="margin-top:7px;color:#8a5b00;"><b>Answer-key note:</b> ${renderLatex(revision.answerKeyNote)}</div>` : ''}
      ${revision.shortcut ? `<div style="margin-top:7px;padding:6px 8px;border-radius:6px;background:#F6A81C40;"><b>Exam shortcut:</b> ${renderLatex(revision.shortcut)}</div>` : ''}
      ${practice}
      ${takeaways ? `<ul style="margin:7px 0 0;padding-left:20px;color:#1B1E3C99;"><b>Revision takeaways</b>${takeaways}</ul>` : ''}
    </div>
  `
}

function buildMistakesHTML(): string {
  if (!result.value) return ''
  const mistakes = result.value.paper.questions.filter(q => verdictOf(q) === 'w')
  if (!mistakes.length) return ''
  const title = esc(result.value.paper.meta.title)
  let html = `
    <div style="font-family: ui-sans-serif, system-ui, -apple-system; color:#1B1E3C; max-width:760px; margin:0 auto; padding:18px 14px;">
      <div style="text-align:center; border-bottom:2.5px solid #1B1E3C; padding-bottom:12px; margin-bottom:16px;">
        <div style="font-size:22px; font-weight:900; letter-spacing:-0.02em;">Examnix <span style="color:#3D5BD9;">PDF2CBT</span> — Mistakes Review</div>
        <div style="font-size:11px; color:#1B1E3C70; margin-top:4px;">${title} · ${mistakes.length} wrong out of ${result.value.paper.questions.length} · ${new Date(result.value.createdAt).toLocaleString()}</div>
        <div style="display:inline-block; margin-top:8px; font-size:10px; font-weight:700; letter-spacing:0.08em; text-transform:uppercase; color:#E5534B; background:#E5534B12; border:1px solid #E5534B30; padding:3px 10px; border-radius:999px;">Only wrong — with options</div>
      </div>
  `
  mistakes.forEach((q, qi) => {
    const your = yourAnswerText(q)
    const correct = correctAnswerText(q)
    const opts = q.options || []
    const yourRaw = result.value!.answers[q.id]
    const isMsq = q.type === 'msq'
    const yourSet: Set<string> = isMsq ? new Set(((yourRaw as string[])||[]).map(String)) : new Set()
    const correctSet: Set<string> = isMsq ? new Set((q.answers||[]).map(String)) : new Set()
    const yourIdx = !isMsq && q.options && /^\d+$/.test(String(yourRaw ?? '')) ? String(Number(yourRaw)-1) : null
    const correctIdx = !isMsq && q.options && /^\d+$/.test(String(q.answer ?? '')) ? String(Number(q.answer)-1) : null
    const optsHTML = opts.length ? opts.map((o, oi) => {
      const letter = String.fromCharCode(65+oi)
      const oiStr = String(oi)
      const isYourWrong = isMsq ? (yourSet.has(oiStr) && !correctSet.has(oiStr)) : (yourIdx === oiStr)
      const isCorrect = isMsq ? correctSet.has(oiStr) : (correctIdx === oiStr)
      const isYourCorrect = isMsq ? (yourSet.has(oiStr) && correctSet.has(oiStr)) : false
      let bg = 'background:#fff;border-color:#1B1E3C12;'
      let badge = ''
      if (isCorrect || isYourCorrect) { bg = 'background:#0F94880f;border-color:#0F948855;'; badge = '<span style="margin-left:6px; font-size:10px; font-weight:800; color:#0F9488;">✓ Correct</span>' }
      if (isYourWrong) { bg = 'background:#E5534B0f;border-color:#E5534B55;'; badge = '<span style="margin-left:6px; font-size:10px; font-weight:800; color:#E5534B;">✗ Your pick</span>' }
      return `<div style="display:flex;gap:8px;align-items:flex-start;padding:7px 10px;margin:4px 0 0 18px;border:1px solid #1B1E3C12;border-radius:8px;${bg}"><span style="font-family:ui-monospace,monospace;font-size:11px;font-weight:700;min-width:18px;color:${isCorrect || isYourCorrect ? '#0F9488' : isYourWrong ? '#E5534B' : '#1B1E3C55'}">${letter}.</span><span style="flex:1;min-width:0;word-break:break-word;font-size:13px;">${renderLatex(o || '')}${badge}</span></div>`
    }).join('') : ''
    const diagHTML = ((q as unknown as { diagrams?: string[] }).diagrams || []).map(d =>
      `<div style="margin:8px 0 0 18px;"><img src="${d}" style="max-height:150px;max-width:100%;border:1px solid #1B1E3C14;border-radius:8px;display:block;" /></div>`
    ).join('')
    const yourLine = `<div style="margin:7px 0 0 18px; padding:7px 10px; border-radius:8px; background:#E5534B0c; border:1px solid #E5534B22; font-size:12px;"><span style="font-weight:700; color:#E5534B;">You:</span> ${renderLatex(your)} <span style="color:#E5534B;">✗</span></div>`
    const correctLine = `<div style="margin:4px 0 0 18px; padding:7px 10px; border-radius:8px; background:#0F94880c; border:1px solid #0F948822; font-size:12px;"><span style="font-weight:700; color:#0F9488;">Correct:</span> ${renderLatex(correct)} <span style="color:#0F9488;">✓</span></div>`
    const revisionHTML = buildRevisionHTML(q)
    html += `
      <div style="page-break-inside:avoid; margin-bottom:12px; padding:12px 12px 10px; border:1px solid #1B1E3C10; border-radius:10px; background:${qi%2===0 ? '#F7F8FC' : '#fff'};">
        <div style="display:flex;gap:8px;align-items:flex-start;">
          <span style="font-family:ui-monospace,monospace;font-size:11px;font-weight:800;background:#1B1E3C;color:#fff;padding:2px 7px;border-radius:999px;white-space:nowrap;">Q${q.number}</span>
          <span style="flex:1;min-width:0;font-size:13px;line-height:1.5;word-break:break-word;">${renderLatex(q.text)}</span>
          <span style="font-size:10px;color:#1B1E3C55;white-space:nowrap;margin-left:6px;">[${q.type.toUpperCase()}]</span>
        </div>
        ${diagHTML}
        ${optsHTML}
        ${yourLine}
        ${correctLine}
        ${revisionHTML}
        <div style="font-size:10px;color:#1B1E3C55;margin-top:6px;padding-left:18px;">${esc(q.subject || 'General')}${q.topic ? ' · '+esc(q.topic):''} · ${q.marks} marks${q.negativeMarks ? ' · −'+q.negativeMarks:''}</div>
      </div>
    `
    if ((qi+1)%6===0 && qi!==mistakes.length-1) {
      html += `<div style="text-align:center; margin:8px 0 14px; padding:8px; font-size:10px; font-weight:700; letter-spacing:0.07em; text-transform:uppercase; color:#3D5BD9; background:#3D5BD90d; border:1px dashed #3D5BD930; border-radius:8px;">Examnix PDF2CBT · Assessment Report</div>`
    }
  })
  html += `
      <div style="text-align:center; margin-top:22px; padding:10px; font-size:11px; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; color:#3D5BD9; background:#3D5BD90d; border:1px solid #3D5BD930; border-radius:10px;">Examnix PDF2CBT · Assessment Report</div>
      <div style="page-break-before:always; min-height:88vh; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center; padding:36px 28px; margin-top:12px; border:3px solid #3D5BD9; border-radius:18px; background:#F7F8FC;">
        <div style="font-size:13px; font-weight:700; letter-spacing:0.12em; text-transform:uppercase; color:#1B1E3C60;">This PDF was made using</div>
        <div style="font-size:13px; font-weight:800; letter-spacing:0.06em; text-transform:uppercase; color:#E5534B; background:#E5534B12; border:1px solid #E5534B30; padding:4px 12px; border-radius:999px; margin-top:8px;">Mistakes Review</div>
        <div style="font-size:13px; font-weight:800; color:#1B1E3C; margin-top:6px;">of</div>
        <div style="font-size:32px; font-weight:900; letter-spacing:-0.02em; color:#3D5BD9; margin-top:4px; line-height:1.1;">Examnix PDF2CBT</div>
        <div style="width:48px; height:3px; background:#3D5BD9; border-radius:999px; margin:18px auto;"></div>
        <p style="font-size:13px; line-height:1.65; color:#1B1E3C; max-width:560px; margin:0 auto;">Examnix helps educators turn question papers into interactive assessments and gives learners clear performance insights to guide their next steps.</p>
      </div>
    </div>
  `
  return html
}

function buildFullReportHTML(): string {
  if (!result.value || !stats.value) return ''
  const s = stats.value
  const title = esc(result.value.paper.meta.title)
  const when = new Date(result.value.createdAt).toLocaleString()
  let html = `
    <div style="font-family: ui-sans-serif, system-ui, -apple-system; color:#1B1E3C; max-width:760px; margin:0 auto; padding:18px 14px;">
      <div style="text-align:center; border-bottom:2.5px solid #1B1E3C; padding-bottom:12px; margin-bottom:16px;">
        <div style="font-size:22px; font-weight:900; letter-spacing:-0.02em;">Examnix <span style="color:#3D5BD9;">PDF2CBT</span> — Result Report</div>
        <div style="font-size:13px; font-weight:700; margin-top:6px;">${title}</div>
        <div style="font-size:11px; color:#1B1E3C70; margin-top:4px;">${when} · Score ${s.score} · ${s.correct}/${s.total} correct · ${s.wrong} wrong · ${s.unattempted} skipped</div>
      </div>
  `
  result.value.paper.questions.forEach((q, qi) => {
    const v = verdictOf(q)
    const your = yourAnswerText(q)
    const correct = correctAnswerText(q)
    const opts = q.options || []
    const yourRaw = result.value!.answers[q.id]
    const isMsq = q.type === 'msq'
    const yourSet: Set<string> = isMsq ? new Set(((yourRaw as string[]) || []).map(String)) : new Set()
    const correctSet: Set<string> = isMsq ? new Set((q.answers || []).map(String)) : new Set()
    const yourIdx = !isMsq && q.options && /^\d+$/.test(String(yourRaw ?? '')) ? String(Number(yourRaw) - 1) : null
    const correctIdx = !isMsq && q.options && /^\d+$/.test(String(q.answer ?? '')) ? String(Number(q.answer) - 1) : null
    const border = v === 'c' ? '#0F948845' : v === 'w' ? '#E5534B55' : '#1B1E3C12'
    const badge = v === 'c'
      ? '<span style="font-size:10px;font-weight:800;color:#fff;background:#0F9488;padding:2px 8px;border-radius:999px;white-space:nowrap;">✓ CORRECT</span>'
      : v === 'w'
        ? '<span style="font-size:10px;font-weight:800;color:#fff;background:#E5534B;padding:2px 8px;border-radius:999px;white-space:nowrap;">✗ WRONG</span>'
        : '<span style="font-size:10px;font-weight:800;color:#1B1E3C70;background:#1B1E3C12;padding:2px 8px;border-radius:999px;white-space:nowrap;">— SKIPPED</span>'
    const optsHTML = opts.length ? opts.map((o, oi) => {
      const letter = String.fromCharCode(65 + oi)
      const oiStr = String(oi)
      const isYour = isMsq ? yourSet.has(oiStr) : yourIdx === oiStr
      const isCorr = isMsq ? correctSet.has(oiStr) : correctIdx === oiStr
      let bg = 'background:#fff;border-color:#1B1E3C12;'
      let tag = ''
      if (isCorr) { bg = 'background:#0F94880f;border-color:#0F948855;'; tag = '<span style="margin-left:6px;font-size:10px;font-weight:800;color:#0F9488;">✓ Correct</span>' }
      if (isYour && !isCorr) { bg = 'background:#E5534B0f;border-color:#E5534B55;'; tag = '<span style="margin-left:6px;font-size:10px;font-weight:800;color:#E5534B;">✗ Your pick</span>' }
      if (isYour && isCorr) { tag = '<span style="margin-left:6px;font-size:10px;font-weight:800;color:#0F9488;">✓ Your pick · Correct</span>' }
      const lc = isCorr ? '#0F9488' : (isYour ? '#E5534B' : '#1B1E3C55')
      return `<div style="display:flex;gap:8px;align-items:flex-start;padding:7px 10px;margin:4px 0 0 18px;border:1px solid #1B1E3C12;border-radius:8px;${bg}"><span style="font-family:ui-monospace,monospace;font-size:11px;font-weight:700;min-width:18px;color:${lc}">${letter}.</span><span style="flex:1;min-width:0;word-break:break-word;font-size:13px;">${renderLatex(o || '')}${tag}</span></div>`
    }).join('') : ''
    const diagHTML = ((q as unknown as { diagrams?: string[] }).diagrams || []).map(d =>
      `<div style="margin:8px 0 0 18px;"><img src="${d}" style="max-height:150px;max-width:100%;border:1px solid #1B1E3C14;border-radius:8px;display:block;" /></div>`
    ).join('')
    const youBg = v === 'c' ? 'background:#0F94880c;border:1px solid #0F948822;' : v === 'w' ? 'background:#E5534B0c;border:1px solid #E5534B22;' : 'background:#1B1E3C08;border:1px solid #1B1E3C12;'
    const youColor = v === 'c' ? '#0F9488' : v === 'w' ? '#E5534B' : '#1B1E3C60'
    const youIcon = v === 'c' ? '✓' : v === 'w' ? '✗' : '–'
    const revisionHTML = buildRevisionHTML(q)
    html += `
      <div style="page-break-inside:avoid; margin-bottom:12px; padding:12px 12px 10px; border:1px solid ${border}; border-radius:10px; background:${qi % 2 === 0 ? '#F7F8FC' : '#fff'};">
        <div style="display:flex;gap:8px;align-items:flex-start;">
          <span style="font-family:ui-monospace,monospace;font-size:11px;font-weight:800;background:#1B1E3C;color:#fff;padding:2px 7px;border-radius:999px;white-space:nowrap;">Q${q.number}</span>
          <span style="flex:1;min-width:0;font-size:13px;line-height:1.5;word-break:break-word;">${renderLatex(q.text)}</span>
          ${badge}
        </div>
        ${diagHTML}
        ${optsHTML}
        <div style="margin:7px 0 0 18px; padding:7px 10px; border-radius:8px; ${youBg} font-size:12px;"><span style="font-weight:700; color:${youColor};">You:</span> ${renderLatex(your)} <span style="color:${youColor};">${youIcon}</span></div>
        <div style="margin:4px 0 0 18px; padding:7px 10px; border-radius:8px; background:#0F94880c; border:1px solid #0F948822; font-size:12px;"><span style="font-weight:700; color:#0F9488;">Correct:</span> ${renderLatex(correct)} <span style="color:#0F9488;">✓</span></div>
        ${revisionHTML}
        <div style="font-size:10px;color:#1B1E3C55;margin-top:6px;padding-left:18px;">${esc(q.subject || 'General')}${q.topic ? ' · ' + esc(q.topic) : ''} · ${q.marks} marks${q.negativeMarks ? ' · −' + q.negativeMarks : ''}</div>
      </div>
    `
    if ((qi + 1) % 6 === 0 && qi !== result.value!.paper.questions.length - 1) {
      html += `<div style="text-align:center; margin:8px 0 14px; padding:8px; font-size:10px; font-weight:700; letter-spacing:0.07em; text-transform:uppercase; color:#3D5BD9; background:#3D5BD90d; border:1px dashed #3D5BD930; border-radius:8px;">Examnix PDF2CBT · Assessment Report</div>`
    }
  })
  html += `
      <div style="text-align:center; margin-top:22px; padding:10px; font-size:11px; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; color:#3D5BD9; background:#3D5BD90d; border:1px solid #3D5BD930; border-radius:10px;">Examnix PDF2CBT · Assessment Report</div>
      <div style="page-break-before:always; min-height:88vh; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center; padding:36px 28px; margin-top:12px; border:3px solid #3D5BD9; border-radius:18px; background:#F7F8FC;">
        <div style="font-size:13px; font-weight:700; letter-spacing:0.12em; text-transform:uppercase; color:#1B1E3C60;">This PDF was made using</div>
        <div style="font-size:13px; font-weight:800; letter-spacing:0.06em; text-transform:uppercase; color:#3D5BD9; background:#3D5BD912; border:1px solid #3D5BD930; padding:4px 12px; border-radius:999px; margin-top:8px;">Result Report</div>
        <div style="font-size:13px; font-weight:800; color:#1B1E3C; margin-top:6px;">of</div>
        <div style="font-size:32px; font-weight:900; letter-spacing:-0.02em; color:#3D5BD9; margin-top:4px; line-height:1.1;">Examnix PDF2CBT</div>
        <div style="width:48px; height:3px; background:#3D5BD9; border-radius:999px; margin:18px auto;"></div>
        <p style="font-size:13px; line-height:1.65; color:#1B1E3C; max-width:560px; margin:0 auto;">Examnix helps educators turn question papers into interactive assessments and gives learners clear performance insights to guide their next steps.</p>
      </div>
    </div>
  `
  return html
}

async function exportMistakes() {
  if (!result.value) return
  const mistakes = result.value.paper.questions.filter(q => verdictOf(q) === 'w')
  if (!mistakes.length) { alert('No mistakes to export — all correct! 🎉'); return }
  const html = buildMistakesHTML()
  const title = `Mistakes — ${result.value.paper.meta.title || 'paper'}`
  const fname = `mistakes-${(result.value.paper.meta.title || 'paper').replace(/[^a-z0-9]+/gi, '-').slice(0, 48)}.pdf`
  if (printWindow(title, html, fname)) return
  const div = document.createElement('div')
  div.innerHTML = html
  div.style.cssText = 'font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1B1E3C;background:#fff;padding:18px 20px;width:100%;box-sizing:border-box;font-size:13px;line-height:1.55;'
  try { await saveWithHtml2pdf(div, fname) } catch { alert('PDF failed — please allow popups and use Ctrl+P → Save as PDF.') }
}

const grade = computed(() => {
  const s = stats.value
  if (!s || s.total === 0) return '—'
  const p = s.correct / s.total
  if (p >= 0.9) return 'A+'
  if (p >= 0.75) return 'A'
  if (p >= 0.6) return 'B'
  if (p >= 0.4) return 'C'
  return 'D'
})
</script>

<template>
  <div class="paper-page min-h-screen overflow-x-hidden text-ink font-sans pb-16" :class="isSharedExamResult ? 'pt-8' : 'pt-24 sm:pt-28'">
    <AppNav v-if="!isSharedExamResult" />
    <div class="mx-auto max-w-4xl px-4 sm:px-5">
      <button v-if="!isSharedExamResult" class="no-print text-sm font-medium text-ink/50 hover:text-ink transition-colors" @click="router.push('/')">{{ t('common.backHome') }}</button>

      <div v-if="result?.security?.autoSubmitted" class="mt-4 rounded-xl border border-redmargin/25 bg-redmargin/[0.06] px-4 py-3 text-sm font-semibold text-redmargin" role="status">
        {{ t(result.security.reason === 'time_expired' ? 'results.security.timeout' : 'results.security.autoSubmitted') }}
      </div>

      <div class="res-hero mt-3 flex flex-wrap items-end justify-between gap-4">
        <div class="min-w-0">
          <div class="font-mono text-[11px] uppercase tracking-[0.3em] text-ink/45 mb-2">{{ t('results.eyebrow') }}</div>
          <h1 class="text-3xl font-display font-extrabold tracking-tight sm:text-4xl md:text-6xl">{{ t('results.h1a') }}<span class="relative inline-block">{{ t('results.h1b') }}<span class="absolute inset-x-[-4px] inset-y-[16%] -z-10 rounded-sm bg-hlgreen"></span></span><span class="paper-sticker ml-2 inline-block text-2xl align-top" aria-hidden="true">✨</span></h1>
        </div>
        <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-3">
          <button v-if="isSharedExamResult" class="no-print px-4 py-2.5 rounded-xl border-2 border-ink/12 text-sm font-bold text-ink/70 hover:border-pen hover:text-pen transition-colors" @click="exportPdf">Download PDF</button>
          <button v-if="!isSharedExamResult" class="no-print min-h-11 flex-1 rounded-xl border-2 border-ink/12 px-3 py-2.5 text-xs font-bold text-ink/70 transition-colors hover:border-pen hover:text-pen sm:flex-none sm:px-4 sm:text-sm" @click="exportPdf">⤓ {{ t('results.exportPdf') }}</button>
          <button v-if="!isSharedExamResult && stats && stats.wrong>0" class="no-print min-h-11 flex-1 rounded-xl bg-redmargin px-3 py-2.5 text-xs font-bold text-white transition-colors hover:brightness-110 sm:flex-none sm:px-4 sm:text-sm" @click="exportMistakes">⤓ Mistakes ({{ stats.wrong }}) — with options</button>
          <div v-if="stats" class="grade ml-auto grid h-14 w-14 shrink-0 rotate-6 place-items-center rounded-full border-[2.5px] border-redmargin bg-redmargin/[0.04] font-hand text-3xl font-bold text-redmargin sm:ml-0 sm:h-20 sm:w-20 sm:border-[3px] sm:text-4xl">{{ grade }}</div>
        </div>
      </div>
      <div v-if="result?.candidate" class="mt-4 inline-flex flex-wrap gap-x-3 gap-y-1 rounded-xl border border-ink/10 bg-white px-4 py-2.5 text-sm text-ink/70">
        <span class="font-bold">{{ result.candidate.name }}</span>
        <span>{{ result.candidate.standard }}</span>
        <span>{{ result.candidate.rollNumber }}</span>
      </div>

      <!-- print-only report header -->
      <div class="hidden print:block border-b-2 border-ink pb-3 mb-4">
        <div class="flex items-baseline justify-between">
          <div>
            <div class="font-display font-extrabold text-xl">Examnix <span class="text-pen">PDF2CBT</span></div>
            <div class="font-mono text-[10px] text-ink/60">{{ result ? result.paper.meta.title : '' }} — {{ t('results.print.official') }}</div>
          </div>
          <div class="font-mono text-[10px] text-ink/60 text-right">
            <div>{{ t('results.print.taken') }} {{ takenMeta.when }}</div>
            <div>{{ t('results.print.platform') }} {{ takenMeta.platform }}</div>
            <div>{{ t('results.print.duration') }} {{ takenMeta.duration }} · {{ result?.paper.questions.length }} {{ t('results.print.questions') }}</div>
          </div>
        </div>
      </div>

      <div v-if="!result" class="mt-8 relative rounded-lg bg-white p-10 text-center shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06]">
        <div class="tape" aria-hidden="true"></div>
        <img src="/images/notebook/empty-result.webp" alt="" class="w-40 mx-auto mb-4" loading="lazy" />
        <p class="font-display font-bold text-xl">{{ t('results.empty.title') }}</p>
        <p class="text-ink/55 mt-1.5 text-[15px]">{{ t('results.empty.sub') }}</p>
        <button class="mt-5 px-6 py-3 rounded-xl bg-pen text-white text-sm font-bold" @click="router.push('/extract')">{{ t('results.empty.cta') }}</button>
      </div>

      <template v-else-if="stats">
        <!-- stat cards -->
        <div class="mt-6 grid grid-cols-2 gap-3 sm:mt-8 lg:gap-4 md:grid-cols-4">
          <div class="stat-card rounded-2xl bg-white p-4 lg:p-6 text-center ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
            <div class="text-3xl lg:text-4xl font-extrabold font-display tabular-nums break-words">{{ scoreDisplay }}</div>
            <div class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45 mt-1.5 break-words">{{ t('results.score') }}</div>
          </div>
          <div class="stat-card rounded-2xl bg-white p-4 lg:p-6 text-center ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
            <div class="text-3xl lg:text-4xl font-extrabold font-display tabular-nums text-correct break-words">{{ stats.correct }}</div>
            <div class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45 mt-1.5 break-words">{{ t('results.correct') }} / {{ stats.total }}</div>
          </div>
          <div class="stat-card rounded-2xl bg-white p-4 lg:p-6 text-center ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
            <div class="text-3xl lg:text-4xl font-extrabold font-display tabular-nums text-redmargin break-words">{{ stats.wrong }}</div>
            <div class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45 mt-1.5 break-words">{{ t('results.wrong') }}</div>
          </div>
          <div class="stat-card rounded-2xl bg-white p-4 lg:p-6 text-center ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
            <div class="text-3xl lg:text-4xl font-extrabold font-display tabular-nums text-ink/40 break-words">{{ stats.unattempted }}</div>
            <div class="font-mono text-[10px] uppercase tracking-[0.2em] text-ink/45 mt-1.5 break-words">{{ t('results.skipped') }}</div>
          </div>
        </div>

        <!-- analytics row: donut + marks -->
        <div v-if="analytics" class="mt-6 grid grid-cols-1 gap-4 md:grid-cols-[auto_1fr]">
          <div class="stat-card rounded-2xl bg-white p-4 lg:p-5 flex flex-col sm:flex-row items-center gap-4 lg:gap-5 ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
            <svg viewBox="0 0 128 128" class="w-32 h-32 lg:w-36 lg:h-36 -rotate-0 shrink-0">
              <circle cx="64" cy="64" r="54" fill="none" stroke="#EFEDE6" stroke-width="16" />
              <circle v-for="(a, ai) in analytics.arcs" :key="ai" cx="64" cy="64" r="54" fill="none" :stroke="a.color" stroke-width="16" stroke-linecap="butt" :stroke-dasharray="a.dasharray" :stroke-dashoffset="a.offset" class="donut-seg" />
              <text x="64" y="60" text-anchor="middle" class="fill-ink font-display font-extrabold" style="font-size: 22px">{{ analytics.pct }}%</text>
              <text x="64" y="78" text-anchor="middle" class="fill-ink/50 font-mono" style="font-size: 9px">{{ t('results.ofMax') }}</text>
            </svg>
            <div class="space-y-1.5 text-xs font-semibold text-ink/60 w-full sm:w-auto">
              <div class="flex items-center gap-2"><span class="w-3 h-3 rounded bg-correct shrink-0"></span> {{ t('results.correct') }} · {{ stats.correct }}</div>
              <div class="flex items-center gap-2"><span class="w-3 h-3 rounded bg-redmargin shrink-0"></span> {{ t('results.wrong') }} · {{ stats.wrong }}</div>
              <div class="flex items-center gap-2"><span class="w-3 h-3 rounded bg-ink/20 shrink-0"></span> {{ t('results.skipped') }} · {{ stats.unattempted }}</div>
            </div>
          </div>
          <div class="stat-card rounded-2xl bg-white p-4 lg:p-5 ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] grid grid-cols-3 gap-2 lg:gap-3 content-center overflow-hidden">
            <div class="min-w-0"><div class="font-mono text-[10px] uppercase tracking-wider text-ink/45 break-words">{{ t('results.score') }}</div><div class="text-lg lg:text-xl font-extrabold font-display tabular-nums break-words">{{ stats.score }}<span class="text-ink/40 text-sm">/{{ analytics.maxMarks }}</span></div></div>
            <div class="min-w-0"><div class="font-mono text-[10px] uppercase tracking-wider text-ink/45 break-words">{{ t('results.acc') }}</div><div class="text-lg lg:text-xl font-extrabold font-display tabular-nums text-correct break-words">{{ analytics.accuracy }}%</div></div>
            <div class="min-w-0"><div class="font-mono text-[10px] uppercase tracking-wider text-ink/45 break-words">{{ t('results.attemptedLbl') }}</div><div class="text-lg lg:text-xl font-extrabold font-display tabular-nums break-words">{{ analytics.attempted }}<span class="text-ink/40 text-sm">/{{ stats.total }}</span></div></div>
            <!-- verdict strip -->
            <div class="col-span-3 mt-1 min-w-0">
              <div class="flex flex-wrap gap-1">
                <span v-for="s in analytics.strip" :key="s.id" :title="'Q' + s.num" :class="['w-5 h-5 rounded grid place-items-center font-mono text-[8px] font-bold shrink-0', s.st === 'c' ? 'bg-correct/85 text-white' : s.st === 'w' ? 'bg-redmargin/85 text-white' : 'bg-ink/[0.12] text-ink/50']">{{ s.num }}</span>
              </div>
              <div class="font-mono text-[9px] uppercase tracking-wider text-ink/35 mt-1.5 break-words">{{ t('results.qmap') }}</div>
            </div>
          </div>
        </div>

        <!-- subject bars -->
        <div class="mt-6 relative rounded-lg bg-white p-4 lg:p-6 shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06] overflow-hidden">
          <div class="pointer-events-none absolute inset-y-0 left-9 w-px bg-redmargin/25 hidden sm:block"></div>
          <div class="pl-0 sm:pl-6">
            <div class="font-display font-bold tracking-tight break-words">{{ t('results.breakdown') }}</div>
            <div class="mt-4 grid gap-3">
              <div v-for="(v,k) in stats.bySubject" :key="k" class="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 min-w-0">
                <div class="w-full sm:w-28 text-sm font-semibold text-ink/70 truncate break-words min-w-0">{{ k }}</div>
                <div class="flex items-center gap-2 flex-1 min-w-0">
                  <div class="flex-1 h-3.5 bg-paper rounded-full overflow-hidden border border-ink/[0.07] min-w-0">
                    <div class="bar-fill h-full rounded-full bg-gradient-to-r from-pen to-correct" :data-w="(100*v.correct/v.total)+'%'" :style="{width: (100*v.correct/v.total)+'%'}"></div>
                  </div>
                  <div class="font-mono text-xs text-ink/55 w-14 text-right tabular-nums shrink-0">{{ v.correct }}/{{ v.total }}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- per-type performance -->
        <div v-if="analytics && Object.keys(analytics.byType).length > 1" class="stat-card mt-6 rounded-2xl bg-white p-4 lg:p-5 ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
          <div class="font-display font-bold tracking-tight text-sm break-words">{{ t('results.byType') }}</div>
          <div class="mt-3 grid gap-2.5">
            <div v-for="(v, k) in analytics.byType" :key="k" class="flex items-center gap-2 lg:gap-3 min-w-0">
              <span class="w-14 lg:w-16 font-mono text-[10px] font-bold uppercase tracking-wider text-ink/55 shrink-0 break-words">{{ k }}</span>
              <div class="flex-1 h-3 bg-paper rounded-full overflow-hidden border border-ink/[0.07] min-w-0">
                <div class="bar-fill h-full rounded-full bg-pen" :data-w="(100 * v.correct / v.total) + '%'" :style="{ width: (100 * v.correct / v.total) + '%' }"></div>
              </div>
              <span class="font-mono text-[10px] text-ink/50 w-10 lg:w-12 text-right tabular-nums shrink-0">{{ v.correct }}/{{ v.total }}</span>
            </div>
          </div>
        </div>

        <!-- 12. time analytics -->
        <div v-if="!isSharedExamResult && timeAnalytics" class="mt-6 rounded-2xl bg-white p-4 lg:p-5 ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.25)] overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="font-display font-bold tracking-tight text-sm">Time analytics</div>
            <div class="font-mono text-[11px] text-ink/45">avg {{ timeAnalytics.fmt(timeAnalytics.avg) }} · total {{ timeAnalytics.fmt(timeAnalytics.totalSec) }}</div>
          </div>
          <div class="mt-3 grid gap-2">
            <div class="font-mono text-[10px] font-bold tracking-wider text-ink/45 uppercase">Slowest 5 — revise time management</div>
            <div v-for="e in timeAnalytics.slowest" :key="e.id" class="flex items-center gap-3 px-3 py-2 rounded-xl border" :class="e.verdict==='c' ? 'bg-correct/[0.05] border-correct/20' : e.verdict==='w' ? 'bg-redmargin/[0.05] border-redmargin/20' : 'bg-paper border-ink/10'">
              <span class="font-mono text-xs font-bold w-10 shrink-0">Q{{ e.num }}</span>
              <span class="flex-1 min-w-0 text-xs text-ink/70 truncate">{{ e.text }}</span>
              <span :class="['font-mono text-xs font-bold px-2 py-0.5 rounded-full shrink-0', e.secs > 180 ? 'bg-redmargin text-white' : e.secs > 90 ? 'bg-hlyellow text-ink' : 'bg-ink/10 text-ink/60']">{{ timeAnalytics.fmt(e.secs) }}</span>
            </div>
          </div>
          <div v-if="streakInfo" class="mt-3 flex items-center gap-2 px-3 py-2 rounded-xl bg-hlyellow/20 border border-hlyellow text-xs font-semibold text-ink">
            <span class="text-base">🔥</span> Streak: <b>{{ streakInfo.count }} day{{ streakInfo.count>1?'s':'' }}</b> · Best {{ streakInfo.best }} · keep going!
          </div>
        </div>

        <!-- inline 10s feedback — free-tier: posts to /api/feedback, or saves locally -->
        <div v-if="!isSharedExamResult" class="no-print mt-6 rounded-2xl bg-white p-4 lg:p-5 ring-1 ring-ink/[0.06] shadow-[0_14px_40px_-18px_rgba(27,30,60,0.15)]">
          <div v-if="inlineSent" class="text-center py-2">
            <div class="text-xl">🙏</div><div class="font-bold text-sm mt-1">Thanks — we read every reply!</div><div class="text-xs text-ink/50">Open-source, no data sold. Your note is saved locally + forwarded if webhook set.</div>
          </div>
          <template v-else>
            <div class="font-display font-bold text-sm">Help us — what should we fix next? <span class="font-hand font-normal text-ink/50">10s</span></div>
            <p class="text-xs text-ink/55 mt-1">Pick hardest + one line — goes straight to maker. Also try 💬 bottom-right anytime.</p>
            <div class="mt-3 grid gap-2 sm:grid-cols-[180px_1fr] items-start">
              <select v-model="inlineHardest" class="rounded-xl border border-ink/12 bg-paper px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-pen/30">
                <option value="">What was hardest?</option><option>PDF upload</option><option>Extraction / AI</option><option>Diagram crop</option><option>Timer / CBT</option><option>Results / mistakes PDF</option><option>Language</option><option>Other</option>
              </select>
              <div class="flex gap-2">
                <input v-model="inlineText" placeholder="What do you wish it did? One line is enough…" class="flex-1 min-w-0 rounded-xl border border-ink/12 bg-paper px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-pen/30" @keydown.enter="submitInlineFeedback" />
                <button @click="submitInlineFeedback" :disabled="inlineLoading" class="shrink-0 px-5 py-2.5 rounded-xl bg-pen text-white text-sm font-bold hover:bg-pen/90 disabled:opacity-50">{{ inlineLoading ? '…' : 'Send' }}</button>
              </div>
            </div>
            <p class="text-[10px] text-ink/35 mt-2">Free-tier open-source: set <code class="bg-paper px-1 rounded border border-ink/10">FEEDBACK_WEBHOOK_URL</code> or <code class="bg-paper px-1 rounded border border-ink/10">FEEDBACK_TELEGRAM_BOT_TOKEN</code> on Vercel to get DMs; otherwise saved in your browser + GitHub fallback.</p>
          </template>
        </div>

        <!-- detailed -->
        <div class="mt-6 rounded-lg bg-white p-4 lg:p-6 shadow-[0_14px_40px_-18px_rgba(27,30,60,0.28)] ring-1 ring-ink/[0.06] overflow-hidden">
          <div class="font-display font-bold tracking-tight break-words">{{ t('results.detail') }}</div>
          <div class="mt-4 grid gap-2.5">
            <div v-for="q in result.paper.questions" :key="q.id" class="verdict-row rounded-xl border px-3 py-2.5 lg:px-3.5 min-w-0 overflow-hidden" :class="verdictOf(q) === 'c' ? 'bg-correct/[0.05] border-correct/30' : verdictOf(q) === 'w' ? 'bg-redmargin/[0.04] border-redmargin/30' : 'bg-paper border-ink/10'">
              <div class="flex gap-2 lg:gap-3 items-start text-sm min-w-0">
                <div class="w-9 font-mono text-xs text-ink/50 shrink-0">Q{{ q.number }}</div>
                <div class="flex-1 min-w-0 text-ink/80 break-words line-clamp-2 print:line-clamp-none"><MathText :text="q.text" /></div>
                <span :class="['shrink-0 w-6 h-6 grid place-items-center rounded-full text-[11px] font-bold text-white', verdictOf(q) === 'c' ? 'bg-correct' : verdictOf(q) === 'w' ? 'bg-redmargin' : 'bg-ink/30']">{{ verdictOf(q) === 'c' ? '✓' : verdictOf(q) === 'w' ? '✗' : '–' }}</span>
              </div>
              <div class="mt-1.5 pl-0 lg:pl-12 grid grid-cols-1 sm:grid-cols-2 gap-1 text-[12px] min-w-0">
                <div :class="verdictOf(q) === 'w' ? 'text-redmargin' : 'text-ink/60'" class="min-w-0 break-words"><span class="font-mono text-[9px] uppercase tracking-wider opacity-70 mr-1">{{ t('results.you') }}</span><b class="font-semibold break-words break-all"><MathText :text="yourAnswerText(q)" /></b></div>
                <div class="text-green-700 min-w-0 break-words"><span class="font-mono text-[9px] uppercase tracking-wider opacity-70 mr-1">{{ t('results.ans') }}</span><b class="font-semibold break-words break-all"><MathText :text="correctAnswerText(q)" /></b></div>
              </div>
              <div v-if="verdictOf(q) !== 'c'" class="mt-3 pl-0 lg:pl-12 no-print">
                <p class="mb-2 text-[11px] leading-relaxed text-ink/50">Examnix Mentor uses this question, your answer, and the answer key to prepare a guided solution.</p>
                <button class="rounded-xl border-2 border-pen/20 px-4 py-2 text-xs font-bold text-pen hover:border-pen/50 disabled:opacity-50" :disabled="revisionLoading[q.id]" @click="generateRevision(q, !!revisionCache[q.id])">
                  {{ revisionLoading[q.id] ? 'Preparing your solution…' : revisionErrors[q.id] ? 'Try again' : revisionCache[q.id] ? 'Refresh guided solution' : 'Explain this question with Examnix Mentor' }}
                </button>
                <a :href="prizaLink(q)" class="ml-2 inline-flex items-center gap-1.5 rounded-xl border-2 border-brand/20 px-4 py-2 text-xs font-bold text-brand hover:border-brand/50" title="Priza explains it out loud on a whiteboard; you can download the lesson as a video">
                  <img src="/images/priza-avatar.svg" alt="" aria-hidden="true" class="h-4 w-4 rounded-full" /> Explain with Priza (video)
                </a>
                <p v-if="revisionErrors[q.id]" class="mt-2 text-xs font-semibold text-redmargin">{{ revisionErrors[q.id] }}</p>
                <div v-if="revisionCache[q.id]" class="mt-3 rounded-xl border border-pen/15 bg-white p-4 text-sm leading-relaxed">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="rounded-full bg-pen/10 px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider text-pen">Examnix Mentor</span>
                    <span class="text-xs text-ink/50">{{ revisionCache[q.id].mistakeCategory.replace('_', ' ') }}</span>
                  </div>
                  <p class="mt-3 font-bold text-ink" v-html="renderLatex(revisionCache[q.id].understanding)"></p>
                  <p class="mt-2 text-ink/75" v-html="renderLatex(revisionCache[q.id].conceptExplanation)"></p>
                  <div v-if="revisionCache[q.id].formula" class="mt-3 rounded-lg bg-paper px-3 py-2 text-center text-ink" v-html="renderLatex(revisionCache[q.id].formula || '')"></div>
                  <ol v-if="revisionCache[q.id].solutionSteps.length" class="mt-3 list-decimal space-y-1.5 pl-5 text-ink/75">
                    <li v-for="(step, index) in revisionCache[q.id].solutionSteps" :key="index" v-html="renderLatex(step)"></li>
                  </ol>
                  <p v-if="revisionCache[q.id].wrongAnswerAnalysis" class="mt-3 rounded-lg bg-redmargin/[0.06] px-3 py-2 text-ink/75" v-html="renderLatex(revisionCache[q.id].wrongAnswerAnalysis || '')"></p>
                  <div v-if="revisionCache[q.id].optionAnalysis.length" class="mt-3">
                    <b>Option analysis</b>
                    <div v-for="(option, index) in revisionCache[q.id].optionAnalysis" :key="index" class="mt-1 rounded-lg bg-paper px-3 py-2 text-xs">
                      <b :class="option.correct ? 'text-correct' : 'text-redmargin'">{{ option.correct ? 'Correct' : 'Incorrect' }}:</b>
                      <span v-html="renderLatex(option.option)"></span>
                      <span class="text-ink/65"> — <span v-html="renderLatex(option.explanation)"></span></span>
                    </div>
                  </div>
                  <p v-if="revisionCache[q.id].answerKeyNote" class="mt-3 text-xs font-semibold text-amber-700">Answer-key note: <span v-html="renderLatex(revisionCache[q.id].answerKeyNote || '')"></span></p>
                  <div v-if="revisionCache[q.id].shortcut" class="mt-3 rounded-lg bg-hlyellow/30 px-3 py-2"><b>Exam shortcut:</b> <span v-html="renderLatex(revisionCache[q.id].shortcut || '')"></span></div>
                  <div v-if="revisionCache[q.id].practiceQuestion.question" class="mt-3 border-t border-ink/10 pt-3">
                    <b>Practice question</b>
                    <p class="mt-1" v-html="renderLatex(revisionCache[q.id].practiceQuestion.question)"></p>
                    <ul v-if="revisionCache[q.id].practiceQuestion.options?.length" class="mt-2 list-disc space-y-1 pl-5 text-ink/75">
                      <li v-for="(option, index) in revisionCache[q.id].practiceQuestion.options" :key="index" v-html="renderLatex(option)"></li>
                    </ul>
                    <p class="mt-2 text-correct"><b>Answer:</b> <span v-html="renderLatex(revisionCache[q.id].practiceQuestion.answer)"></span></p>
                    <p class="mt-1 text-ink/65" v-html="renderLatex(revisionCache[q.id].practiceQuestion.explanation)"></p>
                  </div>
                  <ul v-if="revisionCache[q.id].revisionTakeaways.length" class="mt-3 list-disc space-y-1 pl-5 text-ink/75">
                    <li v-for="(item, index) in revisionCache[q.id].revisionTakeaways" :key="index" v-html="renderLatex(item)"></li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p v-if="!isSharedExamResult" class="mt-6 font-hand text-2xl text-ink/50 -rotate-1">{{ stats.correct / stats.total >= 0.6 ? t('results.good') : t('results.bad') }}</p>

        <div v-if="!isSharedExamResult" class="no-print mt-4 flex flex-wrap gap-3">
          <button class="px-5 py-2.5 rounded-xl border-2 border-ink/12 text-sm font-bold text-ink/70 hover:border-ink/30 transition-colors" @click="router.push('/review')">{{ t('results.backReview') }}</button>
          <button class="px-5 py-2.5 rounded-xl bg-pen text-white text-sm font-bold" @click="router.push('/extract')">{{ t('results.newTest') }}</button>
        </div>
        <div v-if="result?.isSharedExam && result.serverScore" class="no-print mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hlyellow/60 bg-hlyellow/15 p-4">
          <div>
            <p class="font-display font-bold">Keep your momentum going</p>
            <p class="mt-1 text-sm text-ink/55">Check your XP and class rank with the private access code from your institute.</p>
          </div>
          <button class="min-h-10 rounded-lg bg-pen px-4 py-2 text-sm font-bold text-white" @click="router.push('/student/history')">🏆 View XP leaderboard</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
@media print {
  .no-print, header, nav, canvas { display: none !important; }
  /* FAB lives outside <nav> — kill any fixed feedback button in print */
  div.fixed.bottom-4.right-4 { display: none !important; }
  body, .min-h-screen { background: white !important; }
  .res-hero h1 { font-size: 2rem; }
  .stat-card, .verdict-row { box-shadow: none !important; break-inside: avoid !important; overflow: visible !important; }
  /* detailed rows were line-clamp-2 + slice(0,90) on screen — show full in print */
  .line-clamp-2 { display: block !important; -webkit-line-clamp: unset !important; -webkit-box-orient: unset !important; overflow: visible !important; }
  .tape { display: none !important; }
  .grade { box-shadow: none !important; }
}
.tape {
  position: absolute;
  top: -26px;
  left: 50%;
  width: 260px;
  height: 66px;
  transform: translateX(-50%) rotate(-1.8deg);
  background: url('/images/notebook/tape-washi.webp') center/contain no-repeat;
  filter: drop-shadow(0 4px 10px rgba(27,30,60,0.12));
}
.grade {
  box-shadow: 0 8px 24px -10px rgba(229,83,75, 0.5);
}
</style>
