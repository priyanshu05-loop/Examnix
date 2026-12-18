import { connection } from "next/server"
import { TTS_MODEL, clientIp, isLive, primaryLessonModel, voiceLive } from "@/lib/server/config"
import { FREE_PER_IP_DAY, GLOBAL_DAILY_PROMPTS, FREE_PROMPTS, promptsUsed, readUsage } from "@/lib/server/quota"
import { examnixMember } from "@/lib/server/examnix-auth"
import { hashIp, peek, sharedStoreConfigured, today } from "@/lib/server/store"

/** Tells the UI whether lessons are live or sample, and how much free allowance is left. */
export async function GET(req: Request) {
  await connection() // evaluate per request: depends on runtime env vars and cookies
  const live = isLive()
  const member = await examnixMember(req)
  let quota = null
  if (live && !member) {
    // What is left is whichever limit is tightest: this browser, this network (IP), or the whole demo.
    const ip = clientIp(req)
    const [ipUsed, globalUsed] = await Promise.all([peek(`priza:ip:${hashIp(ip)}:${today()}`), peek(`priza:global:${today()}`)])
    const browser = promptsUsed(readUsage(req))
    const left = Math.max(0, Math.min(FREE_PROMPTS - browser, FREE_PER_IP_DAY - ipUsed, GLOBAL_DAILY_PROMPTS - globalUsed))
    quota = { prompts: { used: FREE_PROMPTS - left, limit: FREE_PROMPTS }, network: ipUsed > browser }
  }
  return Response.json({
    mode: live ? "live" : "sample",
    model: live ? primaryLessonModel() : null,
    voice: voiceLive() ? TTS_MODEL : null,
    quota,
    // Signed into Examnix: lifetime, unlimited access (no quota applies).
    unlimited: !!member,
    member: member ? { kind: member.kind, name: member.name } : null,
    // true when per-IP / global limits are counted in shared Redis (not just per server instance)
    sharedLimits: sharedStoreConfigured,
  })
}
