import { Output, streamText } from "ai"
import { z } from "zod"
import { clipSchema, lessonRequestSchema } from "@/lib/schema"
import {
  followupSystemPrompt,
  followupUserPrompt,
  lessonSystemPrompt,
  lessonUserPrompt,
} from "@/lib/prompts"
import { clientIp, isLive, primaryLessonModel } from "@/lib/server/config"
import { examnixMember } from "@/lib/server/examnix-auth"
import { lessonModelChain, type ChainLink } from "@/lib/server/models"
import { FREE_PER_IP_DAY, FREE_PROMPTS, GLOBAL_DAILY_PROMPTS, isSecure, promptsUsed, readUsage, usageCookie } from "@/lib/server/quota"
import { DAY, hashIp, incr, today } from "@/lib/server/store"
import { rateLimit } from "@/lib/server/rate-limit"
import { SAMPLE_FOLLOWUP, SAMPLE_LESSON } from "@/lib/server/sample"

export const maxDuration = 120

/** Groq streams only without a response_format, so the lesson JSON shape goes in the prompt instead. */
const JSON_IN_PROMPT = `

OUTPUT FORMAT: reply with ONLY one JSON object (no markdown, no code fences, no text before or after it) that matches this JSON Schema:
${JSON.stringify(z.toJSONSchema(clipSchema))}`

/** Separator the client uses to detect a mid-stream failure. */
const ERROR_MARK = "\u0000ERROR:"

export async function POST(req: Request) {
  const parsed = lessonRequestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: "Please enter a topic between 2 and 300 characters." }, { status: 400 })
  }
  const body = parsed.data

  const live = isLive()
  const isLesson = body.mode === "lesson"

  if (!live) {
    return sampleStream(isLesson ? SAMPLE_LESSON : SAMPLE_FOLLOWUP)
  }

  // Signed-in Examnix members have lifetime (unlimited) access; only a burst limit applies to them.
  // Anonymous visitors share a small free daily allowance.
  const ip = clientIp(req)
  const member = await examnixMember(req)
  const burst = rateLimit(`lesson:${member ? "m" : ""}${ip}`, member ? 60 : 30, 10 * 60_000)
  if (!burst.ok) {
    return Response.json(
      { error: `You've asked a lot in a short time. Please try again in ${Math.ceil(burst.retryAfter / 60)} min.`, code: "rate_limited" },
      { status: 429, headers: { "retry-after": String(burst.retryAfter) } }
    )
  }
  let setCookie: string | null = null
  if (!member) {
    const day = rateLimit(`lesson-day:${ip}`, 48, 24 * 60 * 60_000)
    if (!day.ok) {
      return Response.json(
        { error: `You've asked a lot today. Sign in to Examnix for unlimited Priza lessons.`, code: "rate_limited" },
        { status: 429, headers: { "retry-after": String(day.retryAfter) } }
      )
    }
    const usage = readUsage(req)
    if (promptsUsed(usage) >= FREE_PROMPTS) {
      return Response.json(
        { error: `You've used all ${FREE_PROMPTS} free prompts for today. Sign in to Examnix for lifetime, unlimited Priza lessons.`, code: "quota_exceeded" },
        { status: 402 }
      )
    }

    // Beyond the cookie: a per-IP daily cap (clearing cookies or going incognito doesn't reset it)
    // and a global daily budget so a spike can never run up an unbounded bill.
    const ipCount = await incr(`priza:ip:${hashIp(ip)}:${today()}`, DAY)
    if (ipCount > FREE_PER_IP_DAY) {
      return Response.json(
        { error: "Free prompts for your network are used up for today. Sign in to Examnix for lifetime, unlimited Priza lessons.", code: "quota_exceeded", kind: "ip" },
        { status: 402 }
      )
    }
    const globalCount = await incr(`priza:global:${today()}`, DAY)
    if (globalCount > GLOBAL_DAILY_PROMPTS) {
      return Response.json(
        { error: "Free guest lessons are at capacity today. Sign in to Examnix for lifetime, unlimited Priza lessons.", code: "quota_exceeded", kind: "capacity" },
        { status: 402 }
      )
    }
    usage[isLesson ? "lessons" : "followups"] += 1
    setCookie = usageCookie(usage, isSecure(req))
  }

  const userText = isLesson ? lessonUserPrompt(body) : followupUserPrompt(body)
  const media = (body.attachments ?? []).filter((a) => a.kind !== "text")
  const chain = lessonModelChain({ hasMedia: media.length > 0 })
  const generate = (link: ChainLink) => streamText({
    model: link.model,
    ...(link.reasoning ? { reasoning: link.reasoning } : {}),
    ...(link.providerOptions ? { providerOptions: link.providerOptions } : {}),
    system: (isLesson ? lessonSystemPrompt(body.level) : followupSystemPrompt(body.level)) + (link.jsonMode === "prompt" ? JSON_IN_PROMPT : ""),
    ...(media.length
      ? {
          messages: [
            {
              role: "user" as const,
              content: [
                { type: "text" as const, text: userText },
                ...media.map((a) =>
                  a.kind === "image"
                    ? { type: "image" as const, image: a.data, mediaType: a.mediaType }
                    : { type: "file" as const, data: a.data, mediaType: "application/pdf" }
                ),
              ],
            },
          ],
        }
      : { prompt: userText }),
    ...(link.jsonMode === "schema" ? { output: Output.object({ schema: clipSchema }) } : {}),
    maxOutputTokens: 14000,
    abortSignal: req.signal,
    maxRetries: 1,
  })

  // Pipe the raw JSON text through; the client parses partial JSON as it
  // arrives so playback can start before the whole lesson is written.
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Fastest model first (Groq), then Gemini: move on whenever one fails before sending any text.
      const started = Date.now()
      try {
        if (!chain.length) throw new Error("No AI provider configured")
        for (let i = 0; i < chain.length; i++) {
          let sent = false
          let inJson = chain[i].jsonMode === "schema" // prompt mode: skip any text before the first "{"
          try {
            for await (const part of generate(chain[i]).fullStream) {
              if (part.type === "text-delta") {
                let text = part.text
                if (!inJson) {
                  const at = text.indexOf("{")
                  if (at < 0) continue
                  inJson = true
                  text = text.slice(at)
                }
                if (chain[i].jsonMode === "prompt") text = text.replace(/`/g, "")
                if (!text) continue
                sent = true
                controller.enqueue(encoder.encode(text))
              } else if (part.type === "error") throw part.error
            }
            console.info(`[lesson] written by ${chain[i].id} in ${((Date.now() - started) / 1000).toFixed(1)}s`)
            break
          } catch (err) {
            if (sent || i === chain.length - 1 || req.signal.aborted) throw err
            console.warn(`[lesson] ${chain[i].id} failed (${errorText(err).slice(0, 160).trim()}), trying ${chain[i + 1].id}`)
          }
        }
      } catch (err) {
        console.error("[lesson] generation failed", err)
        controller.enqueue(encoder.encode(`${ERROR_MARK}${friendlyError(err)}`))
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-tutor-mode": "live",
      "x-tutor-access": member ? "lifetime" : "free",
      "x-tutor-model": chain[0]?.id ?? primaryLessonModel(),
      ...(setCookie ? { "set-cookie": setCookie } : {}),
    },
  })
}

/** Message plus the last error of a retry chain, so the real cause is matched. */
function errorText(err: unknown): string {
  const e = err as { message?: string; lastError?: unknown; statusCode?: number } | null
  const last = e?.lastError ? errorText(e.lastError) : ""
  return `${e?.message ?? String(err)} ${e?.statusCode ?? ""} ${last}`
}

function friendlyError(err: unknown) {
  const msg = errorText(err)
  if (/api key|unauthori[sz]ed|401|403|authentication|permission/i.test(msg))
    return "The AI service rejected our credentials. Check GEMINI_API_KEY."
  if (/rate|429|quota|credit|exhausted|high demand|overloaded|503/i.test(msg)) return "Priza's AI is very busy right now. Please try again in a minute."
  return "Priza couldn't finish this lesson. Please try again."
}

/** Streams a pre-written clip in small chunks so the UI exercises the same path. */
function sampleStream(clip: unknown) {
  const json = JSON.stringify(clip)
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let i = 0; i < json.length; i += 60) {
        controller.enqueue(encoder.encode(json.slice(i, i + 60)))
        await new Promise((r) => setTimeout(r, 45))
      }
      controller.close()
    },
  })
  return new Response(stream, {
    headers: { "content-type": "text/plain; charset=utf-8", "x-tutor-mode": "sample" },
  })
}
