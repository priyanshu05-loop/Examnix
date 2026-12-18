import { describe, expect, it } from "vitest"
import { pickVoice } from "./voice"

const v = (name: string, lang: string, isDefault = false) => ({ name, lang, default: isDefault }) as SpeechSynthesisVoice

describe("pickVoice (free Indian voice)", () => {
  it("prefers Edge's natural Indian voice", () => {
    const list = [v("Google US English", "en-US"), v("Microsoft Heera - English (India)", "en-IN"), v("Microsoft Neerja Online (Natural) - English (India)", "en-IN")]
    expect(pickVoice(list)?.name).toMatch(/Neerja/)
  })
  it("falls back to any Indian English, then Hindi, then English", () => {
    expect(pickVoice([v("Google US English", "en-US"), v("Microsoft Heera - English (India)", "en-IN")])?.name).toMatch(/Heera/)
    expect(pickVoice([v("Google US English", "en-US"), v("Google हिन्दी", "hi-IN")])?.name).toBe("Google हिन्दी")
    expect(pickVoice([v("Alex", "en-US", true)])?.name).toBe("Alex")
    expect(pickVoice([])).toBeNull()
  })
})
