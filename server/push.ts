import { sendNotification } from "web-push"
import { prisma } from "./db.js"
import { getEnv } from "./core.js"
import { BRAND_SELECT, publicApiUrl, publicBrand } from "./instituteProfile.js"
import { currentStudent, requireRunning, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

/* Phone/computer notifications through the browser's own push service (free, no daily limit).
   A device belongs to an ownerKey: "staff:<userId>", "student:<profileId>" or "parent:<student profileId>". */

type JsonRecord = Record<string, unknown>
export type PushMessage = {
  title: string
  body: string
  /** Page opened on tap: a full path, or just "?tab=…" for the person's own portal. Parents always open their report link. */
  url?: string
  /** A newer message with the same tag replaces the older one on the phone. */
  tag?: string
}
/** The institute gives the popup its logo and decides which app a tap opens. */
export type PushJob = PushMessage & { to: string[]; instituteId: string }
export type PushResult = { devices: number; reached: Set<string> }

const MAX_DEVICES = 10
const BATCH = 50
const TIMEOUT_MS = 8_000
const BUDGET_MS = 35_000
const TTL_SECONDS = 2 * 24 * 60 * 60

export const staffKey = (userId: string) => `staff:${userId}`
export const studentKey = (studentId: string) => `student:${studentId}`
export const parentKey = (studentId: string) => `parent:${studentId}`
export const familyKeys = (students: { id: string }[]) => students.flatMap(({ id }) => [studentKey(id), parentKey(id)])

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

function vapid() {
  const publicKey = getEnv("VAPID_PUBLIC_KEY")
  const privateKey = getEnv("VAPID_PRIVATE_KEY")
  if (!publicKey || !privateKey) return null
  const site = getEnv("PUBLIC_APP_URL")
  return { subject: site.startsWith("https://") ? site : "https://examnix.vercel.app", publicKey, privateKey }
}

/** Only the browsers' real push services, so nobody can make this server call another address. */
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) return false
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false
  const host = url.hostname
  return host === "fcm.googleapis.com" || host.endsWith(".push.services.mozilla.com") ||
    host.endsWith(".notify.windows.com") || host.endsWith(".push.apple.com")
}

function keyBytes(value: unknown): number {
  return typeof value === "string" && /^[\w-]{1,200}={0,2}$/.test(value) ? Buffer.from(value, "base64url").length : 0
}

// ── Sending ──────────────────────────────────────────────────────────────────

/** Devices of these people. A parent's device counts only while its report link is the current one. */
async function devicesOf(ownerKeys: string[]) {
  const keys = [...new Set(ownerKeys)]
  if (!keys.length) return []
  const rows = await prisma.pushSubscription.findMany({ where: { ownerKey: { in: keys } } })
  const studentIds = rows.filter((row) => row.linkToken).map((row) => row.ownerKey.slice("parent:".length))
  const links = studentIds.length
    ? await prisma.parentReportLink.findMany({ where: { studentProfileId: { in: studentIds }, expiresAt: { gt: new Date() } }, select: { token: true } })
    : []
  const live = new Set(links.map((link) => link.token))
  return rows.filter((row) => row.ownerKey.startsWith("parent:") ? live.has(row.linkToken || "") : true)
}

export async function countDevices(ownerKeys: string[]): Promise<number> {
  if (!vapid()) return 0
  return new Set((await devicesOf(ownerKeys)).map((row) => row.endpoint)).size
}

/** Which of these people have notifications on. */
export async function reachableKeys(ownerKeys: string[]): Promise<Set<string>> {
  if (!vapid()) return new Set()
  return new Set((await devicesOf(ownerKeys)).map((row) => row.ownerKey))
}

/** Sends to every device. Never throws: a failed notification must not undo a saved notice or attendance. */
export async function sendPush(jobs: PushJob[]): Promise<PushResult> {
  const reached = new Set<string>()
  const delivered = new Set<string>()
  const details = vapid()
  if (!details) return { devices: 0, reached }
  try {
    const rows = await devicesOf(jobs.flatMap((job) => job.to))
    const institutes = rows.length ? await prisma.institute.findMany({ where: { id: { in: [...new Set(jobs.map((job) => job.instituteId))] } }, select: BRAND_SELECT }) : []
    const brands = new Map(institutes.map((row) => [row.id, publicBrand(row)]))
    const byOwner = new Map<string, typeof rows>()
    for (const row of rows) byOwner.set(row.ownerKey, [...(byOwner.get(row.ownerKey) || []), row])
    // One phone can be on for a student and a parent, or for two children: the same text goes there once.
    const queue = new Map<string, { row: (typeof rows)[number]; owners: string[]; payload: string }>()
    for (const job of jobs) {
      for (const owner of new Set(job.to)) {
        for (const row of byOwner.get(owner) || []) {
          const key = `${row.endpoint}\n${job.title}\n${job.body}`
          const waiting = queue.get(key)
          if (waiting) { waiting.owners.push(owner); continue }
          const brand = brands.get(job.instituteId)
          if (brand?.stopped) continue
          const page = row.linkToken ? `/parent/report/${row.linkToken}` : job.url?.startsWith("/") ? job.url : owner.startsWith("student:") ? `/student/portal${job.url || ""}` : `/institute${job.url || ""}`
          queue.set(key, { row, owners: [owner], payload: JSON.stringify({ title: job.title.slice(0, 120), body: job.body.slice(0, 240), url: `${brand?.path ?? ""}${page}`, tag: job.tag, icon: brand?.iconUrl ? publicApiUrl(brand.iconUrl) : undefined }) })
        }
      }
    }
    const gone = new Set<string>()
    const items = [...queue.values()]
    const stopAt = Date.now() + BUDGET_MS
    for (let start = 0; start < items.length && Date.now() < stopAt; start += BATCH) {
      await Promise.all(items.slice(start, start + BATCH).map(async ({ row, owners, payload }) => {
        try {
          await sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, {
            vapidDetails: details, TTL: TTL_SECONDS, urgency: "high", timeout: TIMEOUT_MS,
          })
          delivered.add(row.endpoint)
          for (const owner of owners) reached.add(owner)
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode
          if (status === 404 || status === 410) gone.add(row.endpoint)
          else console.error("A push notification could not be sent.", status ?? (error instanceof Error ? error.message : error))
        }
      }))
    }
    if (gone.size) await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [...gone] } } })
  } catch (error) {
    console.error("Push notifications failed.", error)
  }
  return { devices: delivered.size, reached }
}

export async function forgetPushOwners(ownerKeys: string[]): Promise<void> {
  await prisma.pushSubscription.deleteMany({ where: { ownerKey: { in: ownerKeys } } })
}

// ── Turning it on and off ────────────────────────────────────────────────────

async function owner(request: PlatformRequest, kind: string, body: JsonRecord): Promise<{ ownerKey: string; linkToken: string | null }> {
  if (kind === "staff") return { ownerKey: staffKey((await requireUser(request.headers)).id), linkToken: null }
  if (kind === "student") {
    const student = await currentStudent(request.headers)
    if (!student) fail(401, "Enter your student access code to continue.")
    return { ownerKey: studentKey(student.id), linkToken: null }
  }
  const token = typeof body.token === "string" && /^[\w-]{20,64}$/.test(body.token) ? body.token : ""
  const link = token ? await prisma.parentReportLink.findUnique({ where: { token } }) : null
  const active = link && link.expiresAt > new Date()
    ? await prisma.studentProfile.findFirst({ where: { id: link.studentProfileId, instituteId: link.instituteId, isActive: true }, select: { id: true } })
    : null
  if (active) await requireRunning(link!.instituteId)
  if (!active) fail(404, "This report link isn't valid any more. Please ask the institute for a new one.")
  return { ownerKey: parentKey(active.id), linkToken: token }
}

async function turnOn(who: { ownerKey: string; linkToken: string | null }, body: JsonRecord) {
  if (!vapid()) fail(503, "Notifications are not set up on this site yet.")
  const subscription = (body.subscription && typeof body.subscription === "object" ? body.subscription : {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const { endpoint, keys } = subscription
  if (!isPushEndpoint(endpoint) || keyBytes(keys?.p256dh) !== 65 || keyBytes(keys?.auth) !== 16) fail(400, "This browser's notification details are not supported.")
  const data = { p256dh: keys!.p256dh as string, auth: keys!.auth as string, linkToken: who.linkToken }
  await prisma.pushSubscription.upsert({
    where: { endpoint_ownerKey: { endpoint, ownerKey: who.ownerKey } },
    create: { endpoint, ownerKey: who.ownerKey, ...data },
    update: data,
  })
  // Old phones drop off when someone keeps adding new ones.
  const extra = await prisma.pushSubscription.findMany({ where: { ownerKey: who.ownerKey }, orderBy: { createdAt: "desc" }, skip: MAX_DEVICES, select: { id: true } })
  if (extra.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: extra.map((row) => row.id) } } })
  return { on: true }
}

export async function dispatchPushRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  if (path === "/push/key") {
    if (method !== "GET") fail(405, "Method not allowed.")
    return ok({ publicKey: vapid()?.publicKey ?? null })
  }
  const route = /^\/push\/(staff|student|parent)(\/status)?$/.exec(path)
  if (!route) return null
  const who = await owner(request, route[1], body)
  if (route[2] && method === "POST") {
    const row = typeof body.endpoint === "string" ? await prisma.pushSubscription.findFirst({ where: { endpoint: body.endpoint, ownerKey: who.ownerKey } }) : null
    return ok({ on: Boolean(row && row.linkToken === who.linkToken) })
  }
  if (!route[2] && method === "POST") return ok(await turnOn(who, body))
  if (!route[2] && method === "DELETE") {
    if (typeof body.endpoint === "string") await prisma.pushSubscription.deleteMany({ where: { endpoint: body.endpoint, ownerKey: who.ownerKey } })
    return ok({ on: false })
  }
  fail(405, "Method not allowed.")
}
