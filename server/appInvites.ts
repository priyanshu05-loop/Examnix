import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { invitationOrigin, invitationUrl, saveInvitation } from "./invitations.js"
import { ensureLinks, idList, managerContext, markSent, type Context } from "./parentReports.js"
import { teacherDirectory } from "./people.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

// The owner sends the institute's app to each teacher, parent and student on WhatsApp, with that person's own link.

type JsonRecord = Record<string, unknown>
type Kind = "teachers" | "parents" | "students"
type Person = {
  id: string; name: string; to: string; phone: string | null; standard: string | null; batch: string | null
  status: "NEW" | "SENT" | "OPENED"; sentAt: Date | null
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

function kindOf(value: unknown): Kind {
  if (value === "teachers" || value === "parents" || value === "students") return value
  fail(400, "Choose teachers, parents or students.")
}

const activeTeachers = async (instituteId: string) => (await teacherDirectory(instituteId)).filter((teacher) => teacher.status !== "INACTIVE")

async function people(instituteId: string, kind: Kind): Promise<Person[]> {
  if (kind === "teachers") {
    return (await activeTeachers(instituteId)).map((teacher) => ({
      id: teacher.id, name: teacher.name, to: teacher.name, phone: teacher.phone, standard: null, batch: null,
      status: teacher.status === "JOINED" ? "OPENED" : teacher.appSentAt ? "SENT" : "NEW", sentAt: teacher.appSentAt,
    }))
  }
  const students = await prisma.studentProfile.findMany({
    where: { instituteId, isActive: true },
    select: { id: true, name: true, standard: true, batch: true, rollNumber: true, phone: true, parentName: true, parentPhone: true, lastAccessedAt: true, appSentAt: true },
  })
  students.sort((a, b) => a.standard.localeCompare(b.standard, undefined, { numeric: true }) || (a.batch || "").localeCompare(b.batch || "") ||
    (a.rollNumber || "").localeCompare(b.rollNumber || "", undefined, { numeric: true }) || a.name.localeCompare(b.name))
  const links = kind === "parents" ? await prisma.parentReportLink.findMany({ where: { instituteId }, select: { studentProfileId: true, lastViewedAt: true, lastSentAt: true, expiresAt: true } }) : []
  return students.map((student) => {
    const link = links.find((item) => item.studentProfileId === student.id && item.expiresAt > new Date())
    const [opened, sentAt] = kind === "parents" ? [link?.lastViewedAt, link?.lastSentAt ?? null] : [student.lastAccessedAt, student.appSentAt]
    return {
      id: student.id, name: student.name, standard: student.standard, batch: student.batch,
      to: kind === "parents" ? student.parentName || "Parent" : student.name,
      phone: kind === "parents" ? student.parentPhone : student.phone,
      status: opened ? "OPENED" : sentAt ? "SENT" : "NEW", sentAt,
    }
  })
}

const INSTALL = "Open the link and tap Install app. On iPhone, open it in Safari, tap Share, then Add to Home Screen."

async function invites(request: PlatformRequest, context: Context, kind: Kind, ids: string[]) {
  const { instituteId, instituteName, appPath } = context
  if (!appPath) fail(400, "Add your logo in Our app first. Then you can send the app.")
  if (!ids.length) fail(400, "Choose at least one person.")
  const origin = invitationOrigin(request.headers)
  const appUrl = `${origin.origin}${appPath}`
  const chosen = (await people(instituteId, kind)).filter((person) => ids.includes(person.id))
  if (!chosen.length) fail(404, "No active people found.")
  const row = (person: Person, message: string) => ({ id: person.id, name: person.name, to: person.to, phone: person.phone, standard: person.standard, batch: person.batch, message })

  if (kind === "students") return chosen.map((person) => row(person, `Hello ${person.name}! Get the ${instituteName} app for your timetable, notes, tests and results:\n${appUrl}\n\n${INSTALL} Then choose Student and enter your student code.`))
  if (kind === "parents") {
    const { links } = await ensureLinks(context, { studentIds: chosen.map((person) => person.id) }, origin)
    return chosen.map((person) => row(person, `Dear ${person.to}, get the ${instituteName} app to see ${person.name}'s attendance, tests, fees and notices:\n${links.find((link) => link.studentId === person.id)!.url}\n\n${INSTALL} No password needed. This link is only for your family, please don't forward it.`))
  }
  const teachers = await activeTeachers(instituteId)
  return Promise.all(chosen.map(async (person) => {
    const teacher = teachers.find((item) => item.id === person.id)!
    if (teacher.status === "JOINED") return row(person, `Hello ${person.name}! Get the ${instituteName} app for attendance, timetable, notes and tests:\n${appUrl}\n\n${INSTALL} Then choose Teacher and sign in with ${teacher.email}.`)
    const { token } = await saveInvitation({ instituteId, email: teacher.email, role: MembershipRole.CONDUCTOR, createdById: context.user.id })
    return row(person, `Hello ${person.name}! Join the ${instituteName} app as a teacher. This is your own link, it works for 7 days with ${teacher.email}:\n${invitationUrl(request.headers, appPath, token)}\n\nAfter joining, install the app: ${appUrl}`)
  }))
}

async function saveSent(context: Context, kind: Kind, body: JsonRecord) {
  const ids = idList(body.ids)
  if (kind === "parents") return markSent(context, { studentIds: ids })
  const change = { where: { id: { in: ids }, instituteId: context.instituteId }, data: { appSentAt: new Date() } }
  await (kind === "teachers" ? prisma.teacherProfile.updateMany(change) : prisma.studentProfile.updateMany(change))
  return { ok: true }
}

export async function dispatchAppInvitesRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const route = /^\/institutes\/([a-f\d]{24})\/(app-people|app-invites|app-invites\/sent)$/.exec(path)
  if (!route) return null
  const method = request.method.toUpperCase()
  const context = await managerContext(request, route[1])
  if (route[2] === "app-people" && method === "GET") {
    return ok({ people: await people(context.instituteId, kindOf(new URL(request.url, "http://localhost").searchParams.get("kind"))) })
  }
  if (route[2] === "app-invites" && method === "POST") return ok({ invites: await invites(request, context, kindOf(body.kind), idList(body.ids)) })
  if (route[2] === "app-invites/sent" && method === "POST") return ok(await saveSent(context, kindOf(body.kind), body))
  fail(405, "Method not allowed.")
}
