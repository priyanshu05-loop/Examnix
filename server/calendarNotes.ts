import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { dayString, parseDay } from "./attendance.js"

// The owner's and admins' own notes on calendar dates. Teachers, students and parents never get them.

const MAX_NOTE = 1000

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

export async function dispatchCalendarNotesRequest(request: PlatformRequest, path: string, body: Record<string, unknown>): Promise<PlatformResponse | null> {
  const route = /^\/institutes\/([a-f\d]{24})\/calendar-notes$/.exec(path)
  if (!route) return null
  const instituteId = route[1]
  const user = await requireUser(request.headers)
  await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
  const method = request.method.toUpperCase()

  if (method === "GET") {
    // All of them (at most one short note per date), so the add-lecture form can show a note at once.
    const notes = await prisma.calendarNote.findMany({ where: { instituteId }, select: { date: true, text: true }, orderBy: { date: "asc" } })
    return ok({ notes: notes.map((note) => ({ date: dayString(note.date), text: note.text })) })
  }
  if (method !== "PUT") fail(405, "Method not allowed.")

  const date = parseDay(body.date)
  if (typeof body.text !== "string") fail(400, "Write a note.")
  const text = body.text.trim()
  if (text.length > MAX_NOTE) fail(400, `The note must be at most ${MAX_NOTE} characters.`)
  if (text) {
    await prisma.calendarNote.upsert({
      where: { instituteId_date: { instituteId, date } },
      create: { instituteId, date, text, updatedByUserId: user.id },
      update: { text, updatedByUserId: user.id },
    })
  } else {
    await prisma.calendarNote.deleteMany({ where: { instituteId, date } })
  }
  return ok({ note: { date: dayString(date), text } })
}
