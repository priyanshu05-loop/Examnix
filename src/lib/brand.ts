import { computed, ref, shallowReactive, watch } from "vue"
import { platformApiUrl } from "@/lib/platformApi"
import { DEFAULT_COLOR } from "@/config/brand"

// Whose brand the pages carry. Inside an institute's own app (/app/<slug>) that is known from the start;
// in the portals and on parent reports it is the institute the person belongs to.

export type Brand = {
  id: string; slug: string; name: string; appName: string; color: string
  logoUrl: string | null; iconUrl: string | null
  /** /app/<slug>, or null until the owner has set the app up. */
  path: string | null
  /** Paused by Examnix: nobody can open it for now. */
  stopped: boolean
}
type InstallPrompt = Event & { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: string }> }
declare global {
  interface Window { __INSTITUTE_APP__?: Brand; __installPrompt?: InstallPrompt | null }
}

const slug = /^\/app\/([a-z0-9-]+)(?:\/|$)/.exec(window.location.pathname)?.[1]
/** Every page of an institute's app lives under this path. */
export const appBase = slug ? `/app/${slug}` : "/"
export const appBrand: Brand | null = (slug && window.__INSTITUTE_APP__) || null

const known = shallowReactive(new Map<string, Brand>())
const shownId = ref("")
export const brand = computed<Brand | null>(() => known.get(shownId.value) ?? appBrand)

const imageUrl = (url: string | null | undefined) => url ? platformApiUrl(url) : null
export const brandLogo = computed(() => imageUrl(brand.value?.logoUrl ?? brand.value?.iconUrl))

watch(() => brand.value?.color, (color) => {
  const style = document.documentElement.style
  if (color && color !== DEFAULT_COLOR) {
    style.setProperty("--pen", color)
    style.setProperty("--pen-tint", `color-mix(in srgb, ${color} 16%, white)`)
    style.setProperty("--primary", color)
  } else for (const name of ["--pen", "--pen-tint", "--primary"]) style.removeProperty(name)
}, { immediate: true, flush: "sync" })

export function rememberBrand(value: Brand) {
  known.set(value.id, value)
}

/** Shows this institute's brand until clearBrand. The page works without it if it can't be loaded. */
export async function showBrand(instituteId: string) {
  shownId.value = instituteId
  if (!instituteId || known.has(instituteId)) return
  if (appBrand?.id === instituteId) return rememberBrand(appBrand)
  try {
    const response = await fetch(platformApiUrl(`/api/platform/public/app/${instituteId}`))
    if (response.ok) rememberBrand((await response.json() as { brand: Brand }).brand)
  } catch { /* offline: keep the plain look */ }
}
export function clearBrand() {
  shownId.value = ""
}

/** Inside an institute's app only that institute's accounts count. */
export const belongsHere = (instituteId: string | undefined) => !appBrand || appBrand.id === instituteId

/** Where signing out leads. "choose" stops the app from opening a remembered parent report again. */
export const signedOutPage = appBrand ? { path: "/", query: { choose: "1" } } : { path: "/platform/sign-in" }

// A parent has no login: the app remembers the report link opened on this phone.
const PARENT = `examnix-parent-report-${appBrand?.id}`
export function rememberParentReport(token: string) {
  if (appBrand) try { localStorage.setItem(PARENT, token) } catch { /* private mode */ }
}
export function rememberedParentReport(): string {
  try { return (appBrand && localStorage.getItem(PARENT)) || "" } catch { return "" }
}
export function forgetParentReport(token: string) {
  try { if (rememberedParentReport() === token) localStorage.removeItem(PARENT) } catch { /* private mode */ }
}
