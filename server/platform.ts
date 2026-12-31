import { randomBytes } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"
import { MembershipRole, Prisma } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"
import { dispatchExamRequest } from "./centralExams.js"
import { buildInstituteReport } from "./reports.js"
import { prisma } from "./db.js"
import { dispatchStudentPortalRequest } from "./studentPortal.js"
import { dispatchBoardDeckRequest } from "./boarddeck.js"
import { dispatchTeacherMaterialBinaryUpload, dispatchTeacherMaterialsRequest } from "./teacherMaterials.js"
import { isEmailConfigured, sendTransactionalEmail } from "./email.js"
import { dispatchBillingRequest } from "./billing.js"
import { newInstituteTrialFields } from "./plans.js"
import { dispatchPeopleRequest } from "./people.js"
import { dispatchAttendanceRequest } from "./attendance.js"
import { dispatchPaperTestsRequest } from "./paperTests.js"
import { dispatchFeesRequest } from "./fees.js"
import { dispatchTimetableRequest } from "./timetable.js"
import { dispatchNoticesRequest } from "./notices.js"
import { dispatchCalendarNotesRequest } from "./calendarNotes.js"
import { dispatchExpensesRequest } from "./expenses.js"
import { dispatchEnquiriesRequest } from "./enquiries.js"
import { dispatchPushRequest } from "./push.js"
import { dispatchParentReportRequest } from "./parentReports.js"
import { dispatchQuestionBankRequest } from "./questionBank.js"
import { BRAND_SELECT, dispatchInstituteProfileRequest, publicBrand } from "./instituteProfile.js"
import { dispatchInstituteAppRequest } from "./instituteApp.js"
import { dispatchAdminRequest, isAdminEmail, signupOpen } from "./admin.js"
import { dispatchAppInvitesRequest } from "./appInvites.js"
import { acceptInvitation, invitationOrigin, invitationUrl, saveInvitation, useOwnerCode, waitingOwnerCodes } from "./invitations.js"
import { enforceRateLimit } from "./studentPortal.js"
import { staffTools } from "./toolAccess.js"
import { noStudentWhenStopped, staffMemberships, stoppedMessage } from "./platformAuth.js"
import {
  consumeChallenge,
  createChallenge,
  createSession,
  currentStudent,
  currentUser,
  hashOpaqueToken,
  invalidateOlderChallenges,
  normalizeEmail,
  requireMembership,
  requireUser,
  revokeSession,
  sendVerificationCode,
  sessionCookie,
  testGuestHeaders,
  unconsumedChallengeFilter,
  validateRequestOrigin,
  WITH_USER,
} from "./platformAuth.js"

export type PlatformRequest = {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
  rawBody?: Buffer
}

export type PlatformResponse = {
  status: number
  headers?: Record<string, string>
  json?: unknown
  body?: Buffer
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "A JSON object is required.")
  return value as Record<string, unknown>
}

function text(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") fail(400, `${label} is required.`)
  const result = value.trim()
  if (!result || result.length > maxLength) fail(400, `${label} must be between 1 and ${maxLength} characters.`)
  return result
}

function slugBase(name: string): string {
  return name.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "institute"
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugBase(name)
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = `${base}-${randomBytes(3).toString("hex")}`
    if (!(await prisma.institute.findUnique({ where: { slug }, select: { id: true } }))) return slug
  }
  fail(503, "Could not reserve an institute URL. Please try again.")
}

const SIGNUP_CLOSED = "New institutes are added by the Examnix team. Please contact Examnix."

async function sendInvitation(email: string, instituteId: string, role: MembershipRole, token: string, headers: IncomingHttpHeaders) {
  const institute = await prisma.institute.findUnique({ where: { id: instituteId }, select: BRAND_SELECT })
  if (!institute) fail(404, "Institute not found.")
  const { name: instituteName, path } = publicBrand(institute)
  await sendTransactionalEmail({
    to: email,
    fromName: instituteName,
    subject: `Join ${instituteName}`,
    text: `You have been invited to join ${instituteName} as a ${role.toLowerCase()}. Open this secure link to verify your email and accept the invitation: ${invitationUrl(headers, path, token)}\n\nThis invitation expires in 7 days.`,
  })
}

async function requestCode(body: Record<string, unknown>, headers: IncomingHttpHeaders) {
  const email = normalizeEmail(text(body.email, "Email", 254))
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : ""
  const instituteName = typeof body.instituteName === "string" ? body.instituteName.trim().slice(0, 120) : ""
  const invitationToken = typeof body.invitationToken === "string" ? body.invitationToken.trim() : ""
  if (!getEnv("DATABASE_URL")) fail(503, "Institute database is not configured. Set DATABASE_URL.")
  if (getEnv("AUTH_SECRET").length < 32) fail(503, "AUTH_SECRET must contain at least 32 characters.")
  if (!isEmailConfigured()) {
    fail(503, "Email verification is not configured. Set BREVO_API_KEY and AUTH_FROM_EMAIL.")
  }
  let purpose: "SIGN_IN" | "SIGN_UP" | "ACCEPT_INVITATION" = "SIGN_IN"
  let payload: Prisma.InputJsonObject = {}

  if (invitationToken) {
    if (invitationToken.length < 32 || invitationToken.length > 200) fail(400, "This invitation link is invalid or expired.")
    const invitation = await prisma.invitation.findUnique({ where: { tokenHash: hashOpaqueToken(invitationToken) } })
    if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date() || invitation.email !== email) {
      fail(400, "This invitation link is invalid or expired.")
    }
    purpose = "ACCEPT_INVITATION"
    payload = { invitationId: invitation.id }
  } else if (name && instituteName) {
    if (!signupOpen()) fail(403, SIGNUP_CLOSED)
    purpose = "SIGN_UP"
    payload = { name, instituteName }
  }

  // createChallenge limits one email; this stops one computer from sending codes to many emails.
  await enforceRateLimit(headers, "sign-in-code", 40, "Too many verification requests. Try again in 15 minutes.")
  const { id, code, createdAt } = await createChallenge({ email, purpose, payload })
  try {
    // Asked from an institute's own app: the email carries its name.
    const app = typeof body.app === "string" && body.app.length <= 80 ? await prisma.institute.findUnique({ where: { slug: body.app }, select: { name: true } }) : null
    await sendVerificationCode(email, code, app?.name)
  } catch (error) {
    await prisma.authChallenge.updateMany({
      where: { id, ...unconsumedChallengeFilter() },
      data: { consumedAt: new Date() },
    })
    throw error
  }
  await invalidateOlderChallenges({ email, purpose, createdAt })
  return { challengeId: id, message: "If the address can sign in or register, a verification code has been sent." }
}

async function verifyCode(body: Record<string, unknown>) {
  const challengeId = text(body.challengeId, "Challenge ID", 24)
  const code = text(body.code, "Verification code", 6)
  const challenge = await consumeChallenge(challengeId, code)
  let user = await prisma.user.findUnique({ where: { email: challenge.email } })
  const waiting = await waitingOwnerCodes(challenge.email)

  if (challenge.purpose === "SIGN_UP") {
    if (!signupOpen()) fail(403, SIGNUP_CLOSED)
    if (user) fail(409, "An account already exists for this email. Sign in instead.")
    const payload = challenge.payload as { name?: unknown; instituteName?: unknown } | null
    const name = text(payload?.name, "Name", 100)
    const instituteName = text(payload?.instituteName, "Institute name", 120)
    const slug = await uniqueSlug(instituteName)
    user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: { email: challenge.email, name, emailVerifiedAt: new Date() },
      })
      const institute = await tx.institute.create({ data: { name: instituteName, slug, ...newInstituteTrialFields() } })
      await tx.membership.create({
        data: { instituteId: institute.id, userId: createdUser.id, role: MembershipRole.OWNER },
      })
      return createdUser
    })
  } else if (challenge.purpose === "ACCEPT_INVITATION") {
    const payload = challenge.payload as { invitationId?: unknown } | null
    if (typeof payload?.invitationId !== "string") fail(400, "This invitation is invalid or expired.")
    const invitation = await prisma.invitation.findUnique({ where: { id: payload.invitationId } })
    if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date() || invitation.email !== challenge.email) {
      fail(400, "This invitation is invalid or expired.")
    }
    if (!user) {
      const name = text(body.name, "Name", 100)
      user = await prisma.user.create({ data: { email: challenge.email, name, emailVerifiedAt: new Date() } })
    }
    await acceptInvitation(invitation, user.id)
  } else if (!user && isAdminEmail(challenge.email)) {
    user = await prisma.user.create({ data: { email: challenge.email, name: "Examnix admin", emailVerifiedAt: new Date() } })
  } else if (!user && waiting.length) {
    // A new owner: the access code Examnix gave them comes next.
    user = await prisma.user.create({ data: { email: challenge.email, name: waiting[0].institute.ownerName || "Owner", emailVerifiedAt: new Date() } })
  } else if (!user) {
    fail(401, "No account exists for this email. Create an institute account first or use an invitation.")
  }

  if (!user) fail(500, "Could not complete sign in.")
  const session = await createSession(user.id)
  const { memberships } = await staffMemberships(user.id)
  return {
    user: { id: user.id, email: user.email, name: user.name },
    memberships,
    admin: isAdminEmail(user.email),
    needsCode: challenge.purpose === "SIGN_IN" && waiting.length > 0,
    cookie: sessionCookie(session.token, session.maxAge),
  }
}

async function createInvitation(input: {
  instituteId: string
  userId: string
  body: Record<string, unknown>
  headers: IncomingHttpHeaders
}) {
  const membership = await requireMembership(input.userId, input.instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
  const email = normalizeEmail(text(input.body.email, "Email", 254))
  const roleValue = text(input.body.role, "Role", 20).toUpperCase()
  if (!Object.values(MembershipRole).includes(roleValue as MembershipRole) || roleValue === "OWNER") {
    fail(400, "Choose a valid non-owner role.")
  }
  const role = roleValue as MembershipRole
  if (membership.role === "ADMIN" && role !== "CONDUCTOR" && role !== "VIEWER") {
    fail(403, "Admins can invite conductors and viewers. Only an owner can grant admin access.")
  }
  const existingUser = await prisma.user.findUnique({ where: { email }, select: { id: true } })
  if (existingUser) {
    const existingMembership = await prisma.membership.findUnique({
      where: { instituteId_userId: { instituteId: input.instituteId, userId: existingUser.id } },
    })
    if (existingMembership?.status === "ACTIVE") fail(409, "This user is already a member of the institute.")
  }

  const { token, invitation } = await saveInvitation({ instituteId: input.instituteId, email, role, createdById: input.userId })
  try {
    await sendInvitation(email, input.instituteId, role, token, input.headers)
  } catch (error) {
    await prisma.invitation.delete({ where: { id: invitation.id } })
    throw error
  }
  return { id: invitation.id, email, role, expiresAt: invitation.expiresAt }
}

export async function dispatchPlatformRequest(request: PlatformRequest): Promise<PlatformResponse> {
  try {
    const method = request.method.toUpperCase()
    const url = new URL(request.url, "http://localhost")
    const path = url.pathname.replace(/\/+$/, "").replace(/^\/api\/platform/, "") || "/"
    if (method !== "GET") validateRequestOrigin(request.headers)
    if (path === "/teacher/notes/upload-file" && method === "POST") {
      if (!request.rawBody) fail(400, "The PDF upload body is missing.")
      return await dispatchTeacherMaterialBinaryUpload(request, request.rawBody)
    }
    // Vercel gives undefined for a request without a body (sign out, for example); the dev server gives {}.
    const body = method === "GET" ? {} : objectBody(request.body === undefined || request.body === null || request.body === "" ? {} : request.body)

    if (path === "/auth/request-code" && method === "POST") {
      return { status: 202, headers: { "Cache-Control": "no-store" }, json: await requestCode(body, request.headers) }
    }
    if (path === "/auth/verify-code" && method === "POST") {
      const verified = await verifyCode(body)
      return {
        status: 200,
        headers: { "Cache-Control": "no-store", "Set-Cookie": verified.cookie },
        json: { user: verified.user, memberships: verified.memberships, admin: verified.admin, needsCode: verified.needsCode },
      }
    }
    if (path === "/auth/access-code" && method === "POST") {
      const user = await requireUser(request.headers)
      await useOwnerCode(user, body.code)
      return { status: 200, headers: { "Cache-Control": "no-store" }, json: { memberships: (await staffMemberships(user.id)).memberships } }
    }
    if (path === "/auth/logout" && method === "POST") {
      await revokeSession(request.headers)
      return {
        status: 200,
        headers: { "Cache-Control": "no-store", "Set-Cookie": sessionCookie("", 0) },
        json: { ok: true },
      }
    }
    if (path === "/me" && method === "GET") {
      const user = await currentUser(request.headers)
      if (!user) fail(401, "Sign in is required.")
      const { memberships, stoppedRole } = await staffMemberships(user.id)
      if (!memberships.length && stoppedRole && !isAdminEmail(user.email)) fail(403, stoppedMessage(stoppedRole))
      return { status: 200, headers: { "Cache-Control": "no-store" }, json: { user, memberships, needsCode: !memberships.length && (await waitingOwnerCodes(user.email)).length > 0 } }
    }
    if (path === "/session" && method === "GET") {
      // Who is signed in on this browser (staff and/or access-code student). Always 200 so pages can probe it quietly.
      const [user, student] = await Promise.all([currentUser(request.headers), currentStudent(request.headers).catch(noStudentWhenStopped)])
      const memberships = user ? (await staffMemberships(user.id)).memberships : []
      return {
        status: 200,
        headers: { "Cache-Control": "no-store" },
        json: {
          staff: user ? { user, memberships, admin: isAdminEmail(user.email), tools: await staffTools(user) } : null,
          student: student ? { id: student.id, name: student.name, institute: student.institute } : null,
        },
      }
    }
    if (path === "/institutes" && method === "GET") {
      const user = await requireUser(request.headers)
      const memberships = await prisma.membership.findMany({
        where: { userId: user.id, status: "ACTIVE" },
        select: { id: true, role: true, institute: { select: { id: true, name: true, slug: true, createdAt: true, stoppedAt: true } } },
        orderBy: { institute: { name: "asc" } },
      })
      return { status: 200, headers: { "Cache-Control": "no-store" }, json: { institutes: memberships.filter((item) => !item.institute.stoppedAt) } }
    }

    const invitationMatch = /^\/institutes\/([a-f\d]{24})\/invitations$/.exec(path)
    if (invitationMatch && method === "POST") {
      const user = await requireUser(request.headers)
      const result = await createInvitation({
        instituteId: invitationMatch[1],
        userId: user.id,
        body,
        headers: request.headers,
      })
      return { status: 201, headers: { "Cache-Control": "no-store" }, json: result }
    }

    const membersMatch = /^\/institutes\/([a-f\d]{24})\/members$/.exec(path)
    if (membersMatch && method === "GET") {
      const user = await requireUser(request.headers)
      await requireMembership(user.id, membersMatch[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
      const members = await prisma.membership.findMany({
        where: { instituteId: membersMatch[1], ...WITH_USER },
        select: {
          id: true, role: true, status: true, createdAt: true,
          user: { select: { id: true, email: true, name: true, emailVerifiedAt: true } },
        },
        orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      })
      return { status: 200, headers: { "Cache-Control": "no-store" }, json: { members } }
    }

    const memberMatch = /^\/institutes\/([a-f\d]{24})\/members\/([a-f\d]{24})$/.exec(path)
    if (memberMatch && method === "PATCH") {
      const user = await requireUser(request.headers)
      const actor = await requireMembership(user.id, memberMatch[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
      const target = await prisma.membership.findFirst({
        where: { id: memberMatch[2], instituteId: memberMatch[1] },
      })
      if (!target) fail(404, "Institute member not found.")
      const roleValue = body.role == null ? target.role : text(body.role, "Role", 20).toUpperCase()
      if (!Object.values(MembershipRole).includes(roleValue as MembershipRole)) fail(400, "Choose a valid role.")
      const role = roleValue as MembershipRole
      const status = body.status == null ? target.status : text(body.status, "Membership status", 10).toUpperCase()
      if (status !== "ACTIVE" && status !== "REVOKED") fail(400, "Choose ACTIVE or REVOKED.")
      if (actor.role === "ADMIN" && (role === "OWNER" || role === "ADMIN" || target.role === "OWNER" || target.role === "ADMIN")) {
        fail(403, "Only an owner can manage owner or admin memberships.")
      }
      if (target.role === "OWNER" && (role !== "OWNER" || status !== "ACTIVE")) {
        const ownerCount = await prisma.membership.count({
          where: { instituteId: memberMatch[1], role: "OWNER", status: "ACTIVE" },
        })
        if (ownerCount <= 1) fail(409, "An institute must retain at least one active owner.")
      }
      const updated = await prisma.membership.update({
        where: { id: target.id },
        data: { role, status },
        select: {
          id: true, role: true, status: true,
          user: { select: { id: true, email: true, name: true } },
        },
      })
      return { status: 200, headers: { "Cache-Control": "no-store" }, json: updated }
    }

    const exportMatch = /^\/institutes\/([a-f\d]{24})\/exports$/.exec(path)
    if (exportMatch && method === "GET") {
      const report = await buildInstituteReport(request, exportMatch[1])
      return {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${report.filename}"`,
        },
        body: report.file,
      }
    }

    const adminResult = await dispatchAdminRequest(request, path, body, uniqueSlug)
    if (adminResult) return adminResult

    const billingResult = await dispatchBillingRequest(request, path, body)
    if (billingResult) return billingResult

    const peopleResult = await dispatchPeopleRequest(request, path, body, createInvitation)
    if (peopleResult) return peopleResult

    const attendanceResult = await dispatchAttendanceRequest(request, path, body)
    if (attendanceResult) return attendanceResult

    const feesResult = await dispatchFeesRequest(request, path, body)
    if (feesResult) return feesResult

    const timetableResult = await dispatchTimetableRequest(request, path, body)
    if (timetableResult) return timetableResult

    const calendarNotesResult = await dispatchCalendarNotesRequest(request, path, body)
    if (calendarNotesResult) return calendarNotesResult

    const noticesResult = await dispatchNoticesRequest(request, path, body)
    if (noticesResult) return noticesResult

    const expensesResult = await dispatchExpensesRequest(request, path, body)
    if (expensesResult) return expensesResult

    const enquiriesResult = await dispatchEnquiriesRequest(request, path, body)
    if (enquiriesResult) return enquiriesResult

    const pushResult = await dispatchPushRequest(request, path, body)
    if (pushResult) return pushResult

    const parentReportResult = await dispatchParentReportRequest(request, path, body, invitationOrigin)
    if (parentReportResult) return parentReportResult

    const appInvitesResult = await dispatchAppInvitesRequest(request, path, body)
    if (appInvitesResult) return appInvitesResult

    const questionBankResult = await dispatchQuestionBankRequest(request, path, body)
    if (questionBankResult) return questionBankResult

    const instituteAppResult = await dispatchInstituteAppRequest(request, path, body)
    if (instituteAppResult) return instituteAppResult

    const instituteProfileResult = await dispatchInstituteProfileRequest(request, path, body)
    if (instituteProfileResult) return instituteProfileResult

    const boardDeckResult = await dispatchBoardDeckRequest(request, path, body)
    if (boardDeckResult) return boardDeckResult

    const studentPortalResult = await dispatchStudentPortalRequest(request, path, body)
    if (studentPortalResult) return studentPortalResult

    const teacherMaterialsResult = await dispatchTeacherMaterialsRequest(request, path, body)
    if (teacherMaterialsResult) return teacherMaterialsResult

    const paperTestsResult = await dispatchPaperTestsRequest(request, path, body)
    if (paperTestsResult) return paperTestsResult

    const result = await dispatchExamRequest(request, path, body)
    return {
      status: method === "POST" && path.match(/^\/institutes\/[a-f\d]{24}\/(?:exams|students)$/) ? 201 : 200,
      headers: { "Cache-Control": "no-store", ...(method === "GET" && /^\/public\/exams\/[^/]+$/.test(path) ? testGuestHeaders() : {}) },
      json: result,
    }
  } catch (error) {
    const databaseUnavailable = error instanceof Error && error.name === "PrismaClientInitializationError"
    const providerMessage = error instanceof Prisma.PrismaClientKnownRequestError &&
      error.meta && typeof error.meta === "object" && "message" in error.meta
      ? String(error.meta.message)
      : ""
    const databaseNameMissing = /empty database name/i.test(
      `${providerMessage} ${error instanceof Error ? error.message : ""}`,
    )
    const status = error && typeof error === "object" && "status" in error && typeof error.status === "number"
      ? error.status
      : databaseNameMissing || databaseUnavailable ? 503
        : error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code === "P2002" ? 409 : error.code === "P2025" ? 404 : error.code === "P2003" ? 400 : 500
          : 500
    if (status === 500 || databaseUnavailable) console.error("Platform API request failed.", error)
    const message = error instanceof Prisma.PrismaClientKnownRequestError
      ? status === 409 ? "A record with these details already exists."
        : status === 404 ? "The requested record was not found."
          : status === 400 ? "The request conflicts with stored data."
            : "The platform request could not be completed."
      : databaseNameMissing ? "DATABASE_URL must include a MongoDB database name after the host."
        : databaseUnavailable ? "The institute database is unavailable. Check DATABASE_URL and MongoDB connectivity."
      : status === 500 ? "The platform request could not be completed."
        : error instanceof Error ? error.message : "Request failed."
    return {
      status,
      headers: { "Cache-Control": "no-store" },
      json: { error: message },
    }
  }
}
