import "server-only"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createGroq } from "@ai-sdk/groq"
import type { LanguageModel } from "ai"
import { GROQ_LESSON_MODEL, GROQ_REASONING, LESSON_FALLBACK_MODEL, LESSON_MODEL, LESSON_REASONING, TTS_MODEL, hasGemini, hasGroq } from "./config"

/** Priza talks to Gemini with the same GEMINI_API_KEY Examnix uses, and to Groq with GROQ_API_KEY. */
let google: ReturnType<typeof createGoogleGenerativeAI> | null = null
function gemini() {
  google ??= createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY })
  return google
}
let groqClient: ReturnType<typeof createGroq> | null = null
function groq() {
  groqClient ??= createGroq({ apiKey: process.env.GROQ_API_KEY })
  return groqClient
}

export const speechModel = () => gemini().speech(TTS_MODEL)

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- provider options differ per provider
type ProviderOptions = Record<string, Record<string, any>>
type Reasoning = "none" | "minimal" | "low" | "medium" | "high"
/** "schema": provider JSON mode. "prompt": JSON asked for in the prompt, because Groq does not stream with a response_format. */
export type ChainLink = { id: string; model: LanguageModel; providerOptions?: ProviderOptions; reasoning?: Reasoning; jsonMode: "schema" | "prompt" }

/**
 * Models to try for a lesson or chat reply, fastest first. Each is tried in turn when the previous
 * one fails before producing any output (rate limit, overload, bad key...).
 *  - text only: Groq gpt-oss (fast, free) -> Gemini -> Gemini fallback
 *  - with photos/PDFs: Gemini only (gpt-oss cannot read images)
 */
export function lessonModelChain({ hasMedia = false, reasoning = LESSON_REASONING }: { hasMedia?: boolean; reasoning?: Reasoning } = {}): ChainLink[] {
  const chain: ChainLink[] = []
  if (hasGroq() && !hasMedia) {
    chain.push({
      id: GROQ_LESSON_MODEL,
      model: groq()(GROQ_LESSON_MODEL),
      // clipSchema has optional fields, which strict JSON-schema mode rejects; keep the reasoning text out of the stream.
      providerOptions: { groq: { reasoningEffort: GROQ_REASONING, reasoningFormat: "hidden" } },
      jsonMode: "prompt",
    })
  }
  if (hasGemini()) {
    chain.push({ id: LESSON_MODEL, model: gemini()(LESSON_MODEL), reasoning, jsonMode: "schema" })
    if (LESSON_FALLBACK_MODEL !== LESSON_MODEL) chain.push({ id: LESSON_FALLBACK_MODEL, model: gemini()(LESSON_FALLBACK_MODEL), reasoning, jsonMode: "schema" })
  }
  return chain
}
