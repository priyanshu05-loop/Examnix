import { del, list } from "@vercel/blob"
import { Prisma } from "../generated/prisma/index.js"
import { endSubscriptionNow } from "./billing.js"
import { getEnv } from "./core.js"
import { prisma } from "./db.js"
import { familyKeys, forgetPushOwners } from "./push.js"

/* Deletes an institute for good (the founder page only). There is no undo.
   Every step can be repeated and the institute itself goes last, so if something fails halfway
   it is still on the page and deleting it again finishes the job. */

type AnyTable = { deleteMany(args: { where: { instituteId: string } }): Promise<unknown> }

// Read from the schema, so a table added later is cleared too.
export const instituteTables = () => Prisma.dmmf.datamodel.models
  .filter((model) => model.fields.some((field) => field.name === "instituteId"))
  .map((model) => model.name)

async function deleteFiles(instituteId: string) {
  const token = getEnv("BLOB_READ_WRITE_TOKEN").trim()
  if (!token) {
    const [notes, papers] = await Promise.all([
      prisma.studyMaterial.count({ where: { instituteId } }),
      prisma.exam.count({ where: { instituteId, paperBlobPath: { not: null } } }),
    ])
    if (notes || papers) throw Object.assign(new Error("File storage is not connected, so this institute's files can't be deleted."), { status: 503 })
    return
  }
  for (const prefix of [`study-materials/${instituteId}/`, `central-exams/${instituteId}/`]) {
    let cursor: string | undefined
    do {
      const page = await list({ prefix, cursor, token })
      if (page.blobs.length) await del(page.blobs.map((blob) => blob.url), { token })
      cursor = page.hasMore ? page.cursor : undefined
    } while (cursor)
  }
}

export async function deleteInstitute(institute: { id: string; razorpaySubscriptionId: string | null }) {
  const instituteId = institute.id
  // First the money: nobody may be charged for an institute that is gone.
  if (institute.razorpaySubscriptionId) await endSubscriptionNow(institute.razorpaySubscriptionId)
  await deleteFiles(instituteId)

  // Rows that point to a student or a test instead of the institute.
  const [students, exams] = await Promise.all([
    prisma.studentProfile.findMany({ where: { instituteId }, select: { id: true } }),
    prisma.exam.findMany({ where: { instituteId }, select: { id: true } }),
  ])
  await prisma.examAttempt.deleteMany({ where: { examId: { in: exams.map((exam) => exam.id) } } })
  await prisma.studentPortalSession.deleteMany({ where: { studentProfileId: { in: students.map((student) => student.id) } } })
  await forgetPushOwners(familyKeys(students))
  await prisma.boardDeckProgress.deleteMany({ where: { ownerKey: { in: students.map((student) => `student:${student.id}`) } } })
  await prisma.bankQuestion.deleteMany({ where: { scope: instituteId } })

  for (const name of instituteTables()) {
    const table = (prisma as unknown as Record<string, AnyTable>)[name[0].toLowerCase() + name.slice(1)]
    await table.deleteMany({ where: { instituteId } })
  }
  await prisma.institute.deleteMany({ where: { id: instituteId } })
}
