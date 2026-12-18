import "server-only"

/** Text model used for lessons and follow-ups (any Gemini model id). */
export const LESSON_MODEL = process.env.LESSON_MODEL || "gemini-3.8-flash"
/** Used when LESSON_MODEL is overloaded (Gemini 503 "high demand") before a lesson starts streaming. */
export const LESSON_FALLBACK_MODEL = process.env.LESSON_FALLBACK_MODEL || "gemini-3.5-flash"
/**
 * Reasoning effort for the lesson model. "medium" gives steadier, fuller lessons; "none" turns thinking off
 * so they start streaming sooner.
 */
const EFFORTS = ["none", "minimal", "low", "medium", "high"] as const
const effort = process.env.LESSON_REASONING as (typeof EFFORTS)[number] | undefined
export const LESSON_REASONING: (typeof EFFORTS)[number] = effort && EFFORTS.includes(effort) ? effort : "none"
/**
 * Groq (free tier, very fast) writes text-only lessons first; Gemini is the backup and handles
 * photo/PDF attachments (gpt-oss has no image input). Set GROQ_API_KEY to enable.
 */
export const GROQ_LESSON_MODEL = process.env.GROQ_LESSON_MODEL || "openai/gpt-oss-120b"
/** "medium": full-length lessons in ~20 s. "low" is ~5 s but writes lessons shorter than the prompt asks for. */
const GROQ_EFFORTS = ["none", "default", "low", "medium", "high"] as const
const groqEffort = process.env.GROQ_REASONING as (typeof GROQ_EFFORTS)[number] | undefined
export const GROQ_REASONING: (typeof GROQ_EFFORTS)[number] = groqEffort && GROQ_EFFORTS.includes(groqEffort) ? groqEffort : "medium"
export const hasGroq = () => Boolean(process.env.GROQ_API_KEY)
export const hasGemini = () => Boolean(process.env.GEMINI_API_KEY)

/** Gemini speech model used for Priza's narration. */
export const TTS_MODEL = process.env.TTS_MODEL || "gemini-3.8-flash-lite-tts"
/** Priza's voice: "Kore" is a warm female Gemini voice. */
export const TTS_VOICE: string = process.env.TTS_VOICE || "Kore"

/** Live AI is on when Gemini or Groq is configured. MOCK_AI=1 forces the sample mode. */
export function isLive() {
  if (process.env.MOCK_AI === "1") return false
  return hasGemini() || hasGroq()
}

/** Voice needs Gemini (Groq has no matching voice); without it the browser voice is used. */
export const voiceLive = () => process.env.MOCK_AI !== "1" && hasGemini()

/** The model that normally writes text lessons, for status / headers. */
export const primaryLessonModel = () => (hasGroq() ? GROQ_LESSON_MODEL : LESSON_MODEL)

export function clientIp(req: Request) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local"
  )
}
