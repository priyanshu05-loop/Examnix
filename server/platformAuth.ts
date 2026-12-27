import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { MembershipRole, Prisma } from "../generated/prisma/index.js"
import type { IncomingHttpHeaders } from "node:http"
import { prisma } from "./db.js"
import { getEnv } from "./core.js"
import { sendTransactionalEmail } from "./email.js"

const SESSION_COOKIE = "examnix_session"
const SESSION_DAYS = 14
const STUDENT_SESSION_COOKIE = "examnix_student"
const STUDENT_SESSION_DAYS = 30
const CHALLENGE_MINUTES = 10
const MAX_CHALLENGE_ATTEMPTS = 5

export type PlatformUser = {
  id: string
  email: string
  name: string
}

export type MembershipContext = {
  id: string
  instituteId: string
  role: MembershipRole
  institute: { id: string; name: string; slug: string }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function authSecret(): string {
  const secret = getEnv("AUTH_SECRET")
  if (secret.length < 32) throw new Error("AUTH_SECRET must contain at least 32 characters.")
  return secret
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

export function hashOpaqueToken(value: string): string {
  return digest(value)
}

function challengeDigest(email: string, id: string, code: string): string {
  return createHmac("sha256", authSecret()).update(`${email}:${id}:${code}`).digest("hex")
}

function equalHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex")
  const b = Buffer.from(right, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

function cookieValue(headers: IncomingHttpHeaders, cookieName = SESSION_COOKIE): string | null {
  const cookies = headers.cookie?.split(";") ?? []
  for (const cookie of cookies) {
    const [name, ...value] = cookie.trim().split("=")
    if (name === cookieName) return decodeURIComponent(value.join("="))
  }
  return null
}

function cookie(token: string, name: string, maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" || process.env.VERCEL === "1"
  return `${name}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`
}

export function validateRequestOrigin(headers: IncomingHttpHeaders): void {
  const refuse = (message: string): never => { throw Object.assign(new Error(message), { status: 403 }) }
  const origin = headers.origin
  if (!origin) return
  const host = String(headers["x-forwarded-host"] || headers.host || "").split(",")[0].trim()
  let originHost = ""
  try { originHost = new URL(origin).host } catch { refuse("Invalid request origin.") }
  if (originHost !== host) refuse("Cross-origin requests are not allowed.")
}

// Someone who opened a test link has no login. This lets them use the AI tutor on their result for a while, nothing else.
const TEST_GUEST_COOKIE = "examnix_test_guest"
const TEST_GUEST_SECONDS = 12 * 60 * 60
const guestDigest = (until: string) => createHmac("sha256", authSecret()).update(`test-guest:${until}`).digest("hex")
/** Empty when sign-in is not set up on this server: the test must open anyway. */
export function testGuestHeaders(): Record<string, string> {
  if (getEnv("AUTH_SECRET").length < 32) return {}
  const until = String(Date.now() + TEST_GUEST_SECONDS * 1000)
  return { "Set-Cookie": cookie(`${until}.${guestDigest(until)}`, TEST_GUEST_COOKIE, TEST_GUEST_SECONDS) }
}
export function isTestGuest(headers: IncomingHttpHeaders): boolean {
  const [until = "", signature = ""] = (cookieValue(headers, TEST_GUEST_COOKIE) ?? "").split(".")
  return /^\d{13}$/.test(until) && /^[a-f\d]{64}$/.test(signature) && Number(until) > Date.now() && equalHex(signature, guestDigest(until))
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return cookie(token, SESSION_COOKIE, maxAgeSeconds)
}

export function studentSessionCookie(token: string, maxAgeSeconds: number): string {
  return cookie(token, STUDENT_SESSION_COOKIE, maxAgeSeconds)
}

export async function createStudentPortalSession(studentProfileId: string): Promise<{ token: string; maxAge: number }> {
  const token = randomToken()
  const maxAge = STUDENT_SESSION_DAYS * 24 * 60 * 60
  await prisma.studentPortalSession.create({
    data: {
      tokenHash: digest(token),
      studentProfileId,
      expiresAt: new Date(Date.now() + maxAge * 1000),
    },
  })
  return { token, maxAge }
}

/** Examnix can pause an institute (Institute.stoppedAt, set in admin.ts): its people keep their data but can't open it. */
export function stoppedMessage(role?: MembershipRole): string {
  return role === "OWNER" ? "This app is paused right now. Please contact Examnix." : "This app is paused right now. Please contact your institute."
}
function stopped(role?: MembershipRole): never {
  throw Object.assign(new Error(stoppedMessage(role)), { status: 403, stopped: true })
}
/** For places that only ask who is signed in: a paused institute's student counts as signed out. */
export function noStudentWhenStopped(error: unknown): null {
  if (error instanceof Error && "stopped" in error) return null
  throw error
}
export async function requireRunning(instituteId: string): Promise<void> {
  if ((await prisma.institute.findUnique({ where: { id: instituteId }, select: { stoppedAt: true } }))?.stoppedAt) stopped()
}

/** Leaves out memberships whose user was deleted from the database: selecting `user` on one of those fails the whole list. */
export const WITH_USER = { user: { is: { email: { contains: "@" } } } } as const

/** Where this person works. Paused institutes are left out; stoppedRole tells that there was one. */
export async function staffMemberships(userId: string) {
  const all = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    select: { id: true, role: true, institute: { select: { id: true, name: true, slug: true, stoppedAt: true } } },
    orderBy: { createdAt: "asc" },
  })
  return {
    memberships: all.filter((item) => !item.institute.stoppedAt).map(({ institute: { stoppedAt: _stoppedAt, ...institute }, ...item }) => ({ ...item, institute })),
    stoppedRole: all.find((item) => item.institute.stoppedAt)?.role ?? null,
  }
}

export async function currentStudent(headers: IncomingHttpHeaders) {
  const token = cookieValue(headers, STUDENT_SESSION_COOKIE)
  if (!token) return null
  const tokenHash = digest(token)
  const session = await prisma.studentPortalSession.findUnique({
    where: { tokenHash },
    select: {
      expiresAt: true,
      studentProfile: {
        select: {
          id: true,
          instituteId: true,
          name: true,
          standard: true,
          batch: true,
          academicYear: true,
          subjects: true,
          rollNumber: true,
          accessCodeLastFour: true,
          accessCodeHash: true,
          accessCodeExpiresAt: true,
          accessCodeRevokedAt: true,
          isActive: true,
          institute: { select: { id: true, name: true, slug: true, logoUpdatedAt: true, stoppedAt: true, showFeesToStudents: true } },
        },
      },
    },
  })
  const now = new Date()
  const profile = session?.studentProfile
  if (!session || session.expiresAt <= now || !profile || !profile.isActive ||
      !profile.accessCodeHash || profile.accessCodeRevokedAt ||
      (profile.accessCodeExpiresAt && profile.accessCodeExpiresAt <= now)) {
    if (session) await prisma.studentPortalSession.deleteMany({ where: { tokenHash } })
    return null
  }
  const { stoppedAt, ...institute } = profile.institute
  if (stoppedAt) stopped()
  await prisma.studentProfile.update({
    where: { id: profile.id },
    data: { lastAccessedAt: now },
  })
  const { accessCodeHash: _accessCodeHash, accessCodeRevokedAt: _accessCodeRevokedAt, ...student } = profile
  return { ...student, institute }
}

export async function revokeStudentPortalSession(headers: IncomingHttpHeaders): Promise<void> {
  const token = cookieValue(headers, STUDENT_SESSION_COOKIE)
  if (token) await prisma.studentPortalSession.deleteMany({ where: { tokenHash: digest(token) } })
}

export async function currentUser(headers: IncomingHttpHeaders): Promise<PlatformUser | null> {
  const token = cookieValue(headers)
  if (!token) return null
  const session = await prisma.session.findUnique({
    where: { tokenHash: digest(token) },
    select: { expiresAt: true, user: { select: { id: true, email: true, name: true } } },
  })
  if (!session) return null
  if (session.expiresAt <= new Date()) {
    await prisma.session.deleteMany({ where: { tokenHash: digest(token) } })
    return null
  }
  return session.user
}

export async function requireUser(headers: IncomingHttpHeaders): Promise<PlatformUser> {
  const user = await currentUser(headers)
  if (!user) throw Object.assign(new Error("Sign in is required."), { status: 401 })
  return user
}

export async function requireMembership(
  userId: string,
  instituteId: string,
  roles: MembershipRole[],
): Promise<MembershipContext> {
  if (!/^[a-f\d]{24}$/i.test(instituteId)) {
    throw Object.assign(new Error("Invalid institute ID."), { status: 400 })
  }
  const membership = await prisma.membership.findFirst({
    where: { userId, instituteId, status: "ACTIVE", role: { in: roles } },
    select: {
      id: true,
      instituteId: true,
      role: true,
      institute: { select: { id: true, name: true, slug: true, stoppedAt: true } },
    },
  })
  if (!membership) throw Object.assign(new Error("You do not have permission to access this institute."), { status: 403 })
  if (membership.institute.stoppedAt) stopped(membership.role)
  return membership
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url")
}

export async function createChallenge(input: {
  email: string
  purpose: "SIGN_IN" | "SIGN_UP" | "ACCEPT_INVITATION"
  payload?: Prisma.InputJsonObject
}): Promise<{ id: string; code: string; createdAt: Date }> {
  const email = normalizeEmail(input.email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw Object.assign(new Error("Enter a valid email address."), { status: 400 })
  }
  const since = new Date(Date.now() - 15 * 60 * 1000)
  const recent = await prisma.authChallenge.count({ where: { email, createdAt: { gte: since } } })
  if (recent >= 5) throw Object.assign(new Error("Too many verification requests. Try again in 15 minutes."), { status: 429 })

  const code = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0")
  const requestedId = randomBytes(12).toString("hex")
  const challenge = await prisma.authChallenge.create({
    data: {
      id: requestedId,
      email,
      purpose: input.purpose,
      codeHash: challengeDigest(email, requestedId, code),
      payload: input.payload,
      expiresAt: new Date(Date.now() + CHALLENGE_MINUTES * 60 * 1000),
    },
    select: { id: true, createdAt: true },
  })
  if (challenge.id !== requestedId) {
    await prisma.authChallenge.update({
      where: { id: challenge.id },
      data: { codeHash: challengeDigest(email, challenge.id, code) },
    })
  }
  return { id: challenge.id, code, createdAt: challenge.createdAt }
}

export async function invalidateOlderChallenges(input: {
  email: string
  purpose: "SIGN_IN" | "SIGN_UP" | "ACCEPT_INVITATION"
  createdAt: Date
}): Promise<void> {
  const now = new Date()
  await prisma.authChallenge.updateMany({
    where: {
      email: normalizeEmail(input.email),
      purpose: input.purpose,
      createdAt: { lt: input.createdAt },
      ...unconsumedChallengeFilter(),
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  })
}

export function unconsumedChallengeFilter(): Prisma.AuthChallengeWhereInput {
  return {
    OR: [
      { consumedAt: null },
      { consumedAt: { isSet: false } },
    ],
  }
}

export async function sendVerificationCode(email: string, code: string, instituteName = "Examnix"): Promise<void> {
  await sendTransactionalEmail({
    to: email,
    fromName: instituteName,
    subject: `Your ${instituteName} verification code`,
    text: `Your ${instituteName} verification code is ${code}. It expires in ${CHALLENGE_MINUTES} minutes.`,
  })
}

export async function consumeChallenge(id: string, code: string) {
  if (!/^[a-f\d]{24}$/i.test(id) || !/^\d{6}$/.test(code)) {
    console.warn("Verification challenge rejected: malformed challenge ID or code.")
    throw Object.assign(new Error("The verification code is invalid or expired."), { status: 400 })
  }
  const challenge = await prisma.authChallenge.findUnique({ where: { id } })
  if (!challenge) {
    console.warn("Verification challenge rejected: challenge record not found.")
    throw Object.assign(new Error("The verification code is invalid or expired."), { status: 400 })
  }
  if (challenge.consumedAt) {
    console.warn("Verification challenge rejected: challenge already consumed.")
    throw Object.assign(new Error("The verification code is invalid or expired."), { status: 400 })
  }
  if (challenge.expiresAt <= new Date()) {
    console.warn("Verification challenge rejected: challenge expired.")
    throw Object.assign(new Error("The verification code is invalid or expired."), { status: 400 })
  }
  if (challenge.attempts >= MAX_CHALLENGE_ATTEMPTS) {
    console.warn("Verification challenge rejected: attempt limit reached.")
    throw Object.assign(new Error("The verification code is invalid or expired."), { status: 400 })
  }

  const updated = await prisma.authChallenge.updateMany({
    where: {
      id,
      ...unconsumedChallengeFilter(),
      expiresAt: { gt: new Date() },
      attempts: { lt: MAX_CHALLENGE_ATTEMPTS },
    },
    data: { attempts: { increment: 1 } },
  })
  if (updated.count !== 1) {
    console.warn("Verification challenge rejected: challenge became inactive during verification.")
    throw Object.assign(new Error("The verification code is invalid or expired."), { status: 400 })
  }
  if (!equalHex(challenge.codeHash, challengeDigest(challenge.email, id, code))) {
    throw Object.assign(new Error("The verification code is incorrect."), { status: 400 })
  }

  const consumed = await prisma.authChallenge.updateMany({
    where: { id, ...unconsumedChallengeFilter(), expiresAt: { gt: new Date() } },
    data: { consumedAt: new Date() },
  })
  if (consumed.count !== 1) throw Object.assign(new Error("The verification code has already been used."), { status: 409 })
  return challenge
}

export async function createSession(userId: string): Promise<{ token: string; maxAge: number }> {
  const token = randomToken()
  const maxAge = SESSION_DAYS * 24 * 60 * 60
  await prisma.session.create({
    data: { tokenHash: digest(token), userId, expiresAt: new Date(Date.now() + maxAge * 1000) },
  })
  return { token, maxAge }
}

export async function revokeSession(headers: IncomingHttpHeaders): Promise<void> {
  const token = cookieValue(headers)
  if (token) await prisma.session.deleteMany({ where: { tokenHash: digest(token) } })
}
