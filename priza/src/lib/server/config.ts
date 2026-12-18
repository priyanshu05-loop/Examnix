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
/** Gemini speech model used for Priza's narration. */
export const TTS_MODEL = process.env.TTS_MODEL || "gemini-3.8-flash-lite-tts"
/** Priza's voice: "Kore" is a warm female Gemini voice. */
export const TTS_VOICE: string = process.env.TTS_VOICE || "Kore"

/** Live AI is on when a Gemini key is configured. MOCK_AI=1 forces the sample mode. */
export function isLive() {
  if (process.env.MOCK_AI === "1") return false
  return Boolean(process.env.GEMINI_API_KEY)
}

export function clientIp(req: Request) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local"
  )
}
