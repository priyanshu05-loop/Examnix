import { randomBytes, randomInt } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"
import type { MembershipRole } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"
import { prisma } from "./db.js"
import { linkTeacherProfileOnJoin } from "./people.js"
import { hashOpaqueToken, type PlatformUser } from "./platformAuth.js"

// Personal join links for owners and staff. A link works once, for 7 days, and only together with a code sent to its email.

const INVITE_DAYS = 7
const MAX_CODE_TRIES = 10
// No 0/O, 1/I/L: the code is read out and typed by hand.
const CODE_LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

/** The public address of this site, for links in messages. */
export function invitationOrigin(headers: IncomingHttpHeaders): URL {
  const configuredOrigin = getEnv("PUBLIC_APP_URL").trim()
  if (configuredOrigin) {
    try {
      const url = new URL(configuredOrigin)
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        fail(503, "PUBLIC_APP_URL must be an HTTP(S) URL without credentials.")
      }
      return url
    } catch (error) {
      if (error instanceof Error && "status" in error) throw error
      fail(503, "PUBLIC_APP_URL must be a valid HTTP(S) URL.")
    }
  }

  const requestOrigin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin
  if (requestOrigin) {
    try {
      const url = new URL(requestOrigin)
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url
    } catch {
      // The request origin is validated before invitation routes are dispatched.
    }
  }

  const forwardedHost = headers["x-forwarded-host"] || headers.host || "localhost:5173"
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost).split(",")[0].trim()
  const forwardedProto = headers["x-forwarded-proto"]
  const protocol = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)?.split(",")[0].trim()
  const localHost = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(host)
  const scheme = protocol === "http" || protocol === "https" ? protocol : localHost ? "http" : "https"
  try {
    return new URL(`${scheme}://${host}`)
  } catch {
    fail(503, "Could not determine the public application URL for this invitation.")
  }
}

export function newInvitation(input: { instituteId: string; email: string; role: MembershipRole; createdById: string }) {
  const token = randomBytes(32).toString("base64url")
  return { token, data: { ...input, tokenHash: hashOpaqueToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000) } }
}

/** The same invitation for a new owner, opened with a code such as EXN-7K4P-2M9Q. Only its hash is saved. */
export function newOwnerInvitation(input: { instituteId: string; email: string; createdById: string }) {
  const part = () => Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("")
  const code = `EXN-${part()}-${part()}`
  const { data } = newInvitation({ ...input, role: "OWNER" })
  return { code, data: { ...data, codeHash: codeHash(code), codeAttempts: 0 } }
}
/** Typed with or without EXN, dashes, spaces and capitals. */
function codeHash(typed: string): string {
  const plain = typed.toUpperCase().replace(/[^A-Z0-9]/g, "")
  return hashOpaqueToken(`owner-code:${plain.length === 11 && plain.startsWith("EXN") ? plain.slice(3) : plain}`)
}

/** Access codes waiting for this email. */
export async function waitingOwnerCodes(email: string) {
  const rows = await prisma.invitation.findMany({
    where: { email, role: "OWNER", expiresAt: { gt: new Date() } },
    select: { id: true, instituteId: true, email: true, role: true, codeHash: true, acceptedAt: true, institute: { select: { ownerName: true, stoppedAt: true } } },
  })
  return rows.filter((row) => row.codeHash && !row.acceptedAt)
}

/** Joins the invited person to the institute. Used by invitation links and by access codes. */
export async function acceptInvitation(invitation: { id: string; instituteId: string; email: string; role: MembershipRole }, userId: string): Promise<void> {
  const { instituteId, role, email } = invitation
  await prisma.$transaction(async (tx) => {
    await tx.membership.upsert({
      where: { instituteId_userId: { instituteId, userId } },
      create: { instituteId, userId, role },
      update: { role, status: "ACTIVE" },
    })
    // Links sent again earlier must not let someone back in after they are removed.
    await tx.invitation.updateMany({ where: { instituteId, email, id: { not: invitation.id }, expiresAt: { gt: new Date() } }, data: { expiresAt: new Date() } })
    await tx.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } })
  })
  await linkTeacherProfileOnJoin(instituteId, userId, email, role)
}

export async function useOwnerCode(user: PlatformUser, typed: unknown): Promise<void> {
  if (typeof typed !== "string" || !typed.trim() || typed.length > 40) fail(400, "Enter the access code you got from Examnix.")
  const waiting = await waitingOwnerCodes(user.email)
  if (!waiting.length) fail(400, `No access code is waiting for ${user.email}. Sign in with the email you gave to Examnix, or ask Examnix for a new code.`)
  // Counted before checking, so many tries at once can't get past the limit.
  const counted = await prisma.invitation.updateMany({ where: { id: { in: waiting.map((row) => row.id) }, codeAttempts: { lt: MAX_CODE_TRIES } }, data: { codeAttempts: { increment: 1 } } })
  if (!counted.count) fail(429, "Too many wrong tries. Please ask Examnix for a new code.")
  const hash = codeHash(typed)
  const match = waiting.find((row) => row.codeHash === hash)
  if (!match) fail(400, "This access code is not correct. Please check it and try again.")
  if (match.institute.stoppedAt) fail(403, "This app is paused right now. Please contact Examnix.")
  await acceptInvitation(match, user.id)
}

export async function saveInvitation(input: Parameters<typeof newInvitation>[0]) {
  const { token, data } = newInvitation(input)
  return { token, invitation: await prisma.invitation.create({ data }) }
}

export function invitationUrl(headers: IncomingHttpHeaders, appPath: string | null, token: string): string {
  const url = new URL(`${appPath ?? ""}/platform/sign-in`, invitationOrigin(headers))
  url.searchParams.set("invite", token)
  return url.href
}
