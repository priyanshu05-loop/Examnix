import { platformApiUrl } from "@/lib/platformApi"

// Turns phone/computer notifications on and off for the person looking: staff, a student, or a parent with a report link.
export type PushOwner = { kind: "staff" | "student" } | { kind: "parent"; token: string }
/** hidden = not set up on the server; install = iPhone, needs the Home Screen first. */
export type PushState = "hidden" | "unsupported" | "install" | "blocked" | "off" | "on"

const SCOPE = "/push-notifications/"

export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
export const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true
const isSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window

async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(platformApiUrl(`/api/platform${path}`), {
    method, credentials: "same-origin", referrerPolicy: "no-referrer",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(result.error || "Something went wrong. Please try again.")
  return result
}

const withOwner = (owner: PushOwner, body: Record<string, unknown>) => owner.kind === "parent" ? { ...body, token: owner.token } : body

let keyRequest: Promise<string | null> | null = null
function publicKey(): Promise<string | null> {
  keyRequest ??= call<{ publicKey: string | null }>("/push/key", "GET").then((result) => result.publicKey).catch((reason) => { keyRequest = null; throw reason })
  return keyRequest
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration(SCOPE)
  // getRegistration can answer with the site's offline worker, which has no notifications of ours.
  return registration?.scope.endsWith(SCOPE) ? registration.pushManager.getSubscription() : null
}

export async function pushState(owner: PushOwner): Promise<PushState> {
  if (!(await publicKey())) return "hidden"
  if (isIos() && !isInstalled()) return "install"
  if (!isSupported()) return "unsupported"
  if (Notification.permission === "denied") return "blocked"
  const subscription = Notification.permission === "granted" ? await currentSubscription() : null
  if (!subscription) return "off"
  const { on } = await call<{ on: boolean }>(`/push/${owner.kind}/status`, "POST", withOwner(owner, { endpoint: subscription.endpoint }))
  return on ? "on" : "off"
}

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "="))
  return Uint8Array.from(raw, (char) => char.charCodeAt(0))
}

async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register("/push-sw.js", { scope: SCOPE })
  const worker = registration.installing || registration.waiting
  if (!registration.active && worker) {
    await new Promise<void>((resolve, reject) => {
      worker.addEventListener("statechange", () => {
        if (worker.state === "activated") resolve()
        if (worker.state === "redundant") reject(new Error("Notifications could not start. Refresh the page and try again."))
      })
    })
  }
  return registration
}

/** Call straight from a tap: browsers only show the permission question then. */
export async function turnPushOn(owner: PushOwner): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off"
  const key = await publicKey()
  if (!key) return "hidden"
  const registration = await activeRegistration()
  const wanted = keyBytes(key)
  let subscription = await registration.pushManager.getSubscription()
  const used = subscription?.options.applicationServerKey
  if (subscription && used && String(new Uint8Array(used)) !== String(wanted)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted }).catch((reason: unknown) => {
    console.warn("Push subscribe failed", reason)
    throw new Error("This browser could not turn notifications on. Check your internet, or try Google Chrome.")
  })
  await call(`/push/${owner.kind}`, "POST", withOwner(owner, { subscription: subscription.toJSON() }))
  return "on"
}

/** Only for this person: someone else on the same phone (a brother's report, say) keeps theirs. */
export async function turnPushOff(owner: PushOwner): Promise<void> {
  if (!isSupported()) return
  const subscription = await currentSubscription()
  if (subscription) await call(`/push/${owner.kind}`, "DELETE", withOwner(owner, { endpoint: subscription.endpoint }))
}

/** Before signing out, so this device stops getting that person's notices. Never blocks signing out. */
export async function forgetPushOnSignOut(kind: "staff" | "student"): Promise<void> {
  await Promise.race([turnPushOff({ kind }).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))])
}
