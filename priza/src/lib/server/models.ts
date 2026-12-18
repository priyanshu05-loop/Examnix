import "server-only"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { LESSON_FALLBACK_MODEL, LESSON_MODEL, TTS_MODEL } from "./config"

/** Priza talks to Gemini directly with the same GEMINI_API_KEY Examnix already uses. */
let google: ReturnType<typeof createGoogleGenerativeAI> | null = null
function provider() {
  google ??= createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY })
  return google
}

export const lessonModel = () => provider()(LESSON_MODEL)
export const fallbackLessonModel = () => provider()(LESSON_FALLBACK_MODEL)
export const speechModel = () => provider().speech(TTS_MODEL)
