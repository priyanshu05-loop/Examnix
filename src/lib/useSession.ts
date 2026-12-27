import { computed, ref } from "vue"
import { platformApiUrl } from "@/lib/platformApi"
import { forgetPushOnSignOut } from "@/lib/push"

export type StaffRole = "OWNER" | "ADMIN" | "CONDUCTOR" | "VIEWER"
type Membership = { id: string; role: StaffRole; institute: { id: string; name: string; slug: string } }
type StaffSession = { user: { id: string; email: string; name: string }; memberships: Membership[]; admin?: boolean; tools?: { extract: boolean; review: boolean } }
type StudentSession = { id: string; name: string; institute: { id: string; name: string } }

const staff = ref<StaffSession | null>(null)
const student = ref<StudentSession | null>(null)
const loaded = ref(false)
// The server could not be asked (no internet), which is not the same as being signed out.
const unreachable = ref(false)
let pending: Promise<void> | null = null

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(platformApiUrl(`/api/platform${path}`), { credentials: "same-origin" })
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return null
    return await response.json() as T
  } catch {
    return null
  }
}

/** Where this person's own portal is, or null when nobody is signed in. */
export function portalHome(): { to: string; label: string } | null {
  const roles = new Set(staff.value?.memberships.map((m) => m.role) ?? [])
  if (roles.size) return roles.has("CONDUCTOR") && !roles.has("OWNER") && !roles.has("ADMIN")
    ? { to: "/teacher", label: "Teacher portal" }
    : { to: "/institute", label: "Institute portal" }
  if (staff.value?.admin) return { to: "/admin", label: "Institutes" }
  if (student.value) return { to: "/student/portal", label: "Student portal" }
  return null
}

/** Re-reads who is signed in (staff email session and/or student access-code session). */
export function refreshSession(): Promise<void> {
  pending = (async () => {
    const session = await getJson<{ staff: StaffSession | null; student: StudentSession | null }>("/session")
    unreachable.value = !session
    staff.value = session?.staff?.user ? session.staff : null
    student.value = session?.student ?? null
    loaded.value = true
  })()
  return pending
}

/** Signs staff out on this device. Throws if the server did not end the session, so no page may look signed out then. */
export async function signOutStaff(): Promise<void> {
  await forgetPushOnSignOut("staff")
  const response = await fetch(platformApiUrl("/api/platform/auth/logout"), {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}",
  }).catch(() => null)
  if (!response?.ok) throw new Error(SIGN_OUT_FAILED)
  try { sessionStorage.removeItem("examnix-institute") } catch { /* private mode */ }
  await refreshSession()
}
export const SIGN_OUT_FAILED = "Could not sign out. Check your internet and try again."

/** Who may open PDF to CBT pages. null = yes, otherwise where this person goes instead. The server checks again. */
export async function toolRedirect(tool: "extract" | "review", wanted: string): Promise<string | { path: string; query: { next: string } } | null> {
  await (pending ?? refreshSession())
  if (unreachable.value) await refreshSession()
  if (unreachable.value || staff.value?.tools?.[tool]) return null
  if (staff.value) return staffHome(staff.value.memberships)
  return student.value ? "/student/portal" : { path: "/platform/sign-in", query: { next: wanted } }
}

export function useSession() {
  if (!pending) void refreshSession()
  const roles = computed(() => new Set(staff.value?.memberships.map((m) => m.role) ?? []))
  return {
    loaded,
    staff,
    student,
    roles,
    isInstituteAdmin: computed(() => roles.value.has("OWNER") || roles.value.has("ADMIN")),
    isTeacher: computed(() => roles.value.has("CONDUCTOR")),
    isStaffMember: computed(() => roles.value.size > 0),
    isFounder: computed(() => staff.value?.admin === true),
    /** Visitors see the button too: it leads them to sign in. */
    mayExtract: computed(() => staff.value ? staff.value.tools?.extract === true : !student.value),
    isStudent: computed(() => !!student.value),
    signedIn: computed(() => roles.value.size > 0 || !!student.value),
  }
}

/** Where a staff member lands after sign-in: institute owners/admins → /institute, teachers → /teacher. */
export function staffHome(memberships: { role: string }[] | undefined): string {
  const roles = new Set((memberships ?? []).map((m) => m.role))
  if (roles.has("OWNER") || roles.has("ADMIN")) return "/institute"
  if (roles.has("CONDUCTOR")) return "/teacher"
  return "/institute"
}

/** Only the admin page, PDF to CBT, a test and the sibling apps (Priza, Boarddeck) on this site are accepted as ?next= targets. */
export function safeNextPath(next: unknown): string {
  return typeof next === "string" && /^\/(?:priza|boarddeck|admin|extract|review|give-exam)(?:[/?#]|$)/.test(next) ? next : ""
}
