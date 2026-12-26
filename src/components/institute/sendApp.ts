import { instituteApi, whatsappLink } from "./api"

export type SendKind = "teachers" | "parents" | "students"
export type AppInvite = { id: string; name: string; to: string; phone: string | null; standard: string | null; batch: string | null; message: string }

export const appInvites = async (instituteId: string, kind: SendKind, ids: string[]) =>
  (await instituteApi<{ invites: AppInvite[] }>(instituteId, "/app-invites", { method: "POST", body: { kind, ids } })).invites

export const markAppSent = (instituteId: string, kind: SendKind, ids: string[]) =>
  instituteApi(instituteId, "/app-invites/sent", { method: "POST", body: { kind, ids } })

/** Sends the app to one person. Call it inside the tap: the tab opens first so pop-up blockers allow it. */
export async function sendAppNow(instituteId: string, kind: SendKind, id: string): Promise<void> {
  const tab = window.open("", "_blank")
  if (tab) tab.opener = null
  try {
    const [invite] = await appInvites(instituteId, kind, [id])
    if (!invite?.phone) throw new Error("No phone number saved.")
    await markAppSent(instituteId, kind, [id])
    const url = whatsappLink(invite.phone, invite.message)
    if (tab) tab.location.href = url
    else window.location.href = url
  } catch (reason) {
    tab?.close()
    throw reason
  }
}
