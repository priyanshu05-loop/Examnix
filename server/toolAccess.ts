import type { IncomingHttpHeaders } from "node:http"
import { isAdminEmail } from "./admin.js"
import { currentStudent, currentUser, isTestGuest, noStudentWhenStopped, staffMemberships, validateRequestOrigin, type PlatformUser } from "./platformAuth.js"
import { enforceRateLimit } from "./studentPortal.js"
import { teacherPermissions } from "./teacherPermissions.js"

/* PDF to CBT belongs to institutes: owners, admins and teachers (and Examnix itself). It also spends paid AI keys,
   so the server checks here and the pages only follow (src/router). */

export type StaffTools = { extract: boolean; review: boolean }

/** extract = make a test from a PDF; review = check, share and publish a paper (also for question bank papers). */
export async function staffTools(user: PlatformUser): Promise<StaffTools> {
  if (isAdminEmail(user.email)) return { extract: true, review: true }
  const tools = { extract: false, review: false }
  for (const { role, institute } of (await staffMemberships(user.id)).memberships) {
    if (role === "OWNER" || role === "ADMIN") return { extract: true, review: true }
    if (role !== "CONDUCTOR") continue
    const allowed = await teacherPermissions(user, institute.id)
    tools.extract ||= allowed.tests
    tools.review ||= allowed.tests || allowed.bank
  }
  return tools
}

// Per internet address, so a whole class on one Wi-Fi still fits.
const limitTutor = (headers: IncomingHttpHeaders) => enforceRateLimit(headers, "ai-tutor", 300, "The AI tutor is getting too many questions from here. Please try again in 15 minutes.")

type Need = "extract" | "review" | "ai"
/** null = allowed. "ai" also lets students and people taking a test use the tutor on their results. */
export async function refuseTool(headers: IncomingHttpHeaders, need: Need): Promise<{ status: number; json: { error: string } } | null> {
  try {
    validateRequestOrigin(headers)
    if (need === "ai" && isTestGuest(headers)) {
      await limitTutor(headers)
      return null
    }
    const user = await currentUser(headers)
    if (user && (await staffTools(user))[need === "ai" ? "review" : need]) return null
    const student = need === "ai" || !user ? await currentStudent(headers).catch(noStudentWhenStopped) : null
    if (need === "ai" && student) {
      await limitTutor(headers)
      return null
    }
    return user || student
      ? { status: 403, json: { error: "Only the institute's owner, admins and teachers can use this." } }
      : { status: 401, json: { error: "Please sign in with your institute account to use this." } }
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : 503
    if (status === 503) console.error("Could not check who is using a tool.", error)
    return { status, json: { error: status === 503 ? "Could not check your sign in. Please try again." : (error as Error).message } }
  }
}
