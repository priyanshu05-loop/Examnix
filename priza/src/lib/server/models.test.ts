import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("lessonModelChain (fastest model first)", () => {
  beforeEach(() => vi.resetModules())
  afterEach(() => vi.unstubAllEnvs())
  const load = async () => (await import("./models")).lessonModelChain

  it("uses Groq first, then Gemini, for text lessons when both keys are set", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk_test")
    vi.stubEnv("GEMINI_API_KEY", "g_test")
    const chain = (await load())()
    expect(chain.map((l) => l.id)).toEqual(["openai/gpt-oss-120b", "gemini-3.8-flash", "gemini-3.5-flash"])
    expect(chain[0].providerOptions?.groq).toMatchObject({ reasoningFormat: "hidden" })
    expect(chain[0].jsonMode).toBe("prompt")
    expect(chain[0].reasoning).toBeUndefined() // gpt-oss reasons via providerOptions, not the Gemini setting
  })

  it("sends photos and PDFs to Gemini only (gpt-oss can't read images)", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk_test")
    vi.stubEnv("GEMINI_API_KEY", "g_test")
    const chain = (await load())({ hasMedia: true })
    expect(chain.map((l) => l.id)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash"])
  })

  it("falls back to Gemini only when there is no Groq key", async () => {
    vi.stubEnv("GROQ_API_KEY", "")
    vi.stubEnv("GEMINI_API_KEY", "g_test")
    expect((await load())().map((l) => l.id)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash"])
  })

  it("can run on Groq alone", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk_test")
    vi.stubEnv("GEMINI_API_KEY", "")
    expect((await load())().map((l) => l.id)).toEqual(["openai/gpt-oss-120b"])
  })
})
