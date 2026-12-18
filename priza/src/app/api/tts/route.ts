import { generateSpeech } from "ai"
import { z } from "zod"
import { TTS_VOICE, clientIp, voiceLive } from "@/lib/server/config"
import { examnixMember } from "@/lib/server/examnix-auth"
import { speechModel } from "@/lib/server/models"
import { GLOBAL_DAILY_TTS, TTS_PER_IP_DAY, isSecure, readUsage, ttsAllowance, usageCookie } from "@/lib/server/quota"
import { DAY, hashIp, incr, today } from "@/lib/server/store"
import { rateLimit } from "@/lib/server/rate-limit"

export const maxDuration = 60

const bodySchema = z.object({ text: z.string().trim().min(1).max(1200) })

/** Narration audio for one lesson segment (mp3). */
export async function POST(req: Request) {
  if (!voiceLive()) {
    // The client falls back to the browser's built-in speech voice.
    return Response.json({ error: "Voice generation is unavailable in sample mode." }, { status: 503 })
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: "Invalid narration text." }, { status: 400 })

  // Burst protection for everyone; signed-in Examnix members skip the daily voice allowance.
  const limit = rateLimit(`tts:${clientIp(req)}`, 250, 10 * 60_000)
  if (!limit.ok) return Response.json({ error: "Too many voice requests." }, { status: 429 })
  let setCookie: string | null = null
  if (!(await examnixMember(req))) {
    // Narration is only free for lessons the visitor actually started.
    const usage = readUsage(req)
    if (usage.tts >= ttsAllowance(usage)) {
      return Response.json({ error: "Free voice allowance used.", code: "quota_exceeded" }, { status: 402 })
    }
    if ((await incr(`priza:ttsip:${hashIp(clientIp(req))}:${today()}`, DAY)) > TTS_PER_IP_DAY || (await incr(`priza:ttsglobal:${today()}`, DAY)) > GLOBAL_DAILY_TTS) {
      return Response.json({ error: "Free voice allowance used for today.", code: "quota_exceeded" }, { status: 402 })
    }
    usage.tts += 1
    setCookie = usageCookie(usage, isSecure(req))
  }

  try {
    const { audio } = await generateSpeech({
      model: speechModel(),
      text: parsed.data.text,
      voice: TTS_VOICE,
      abortSignal: req.signal,
    })
    return new Response(audio.uint8Array as Uint8Array<ArrayBuffer>, {
      headers: {
        "content-type": audio.mediaType || "audio/mpeg",
        "cache-control": "private, max-age=3600",
        ...(setCookie ? { "set-cookie": setCookie } : {}),
      },
    })
  } catch (err) {
    console.error("[tts] failed", err)
    return Response.json({ error: "Voice generation failed." }, { status: 502 })
  }
}
