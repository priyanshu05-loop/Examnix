import { reactive } from "vue"
import { platformApiUrl } from "@/lib/platformApi"
import type { Brand } from "@/lib/brand"
import { instituteApi } from "./api"

// The institute's own details (logo, address, phone) and the brand of its app, for prints and links. Cached per institute so print buttons can use them instantly.

export type InstituteBrand = {
  name: string
  logoUrl: string | null
  address: string | null
  phone: string | null
  email: string | null
  gstin: string | null
  upiId: string | null
  showFeesToStudents: boolean
  app: Brand
}

const cache = reactive(new Map<string, InstituteBrand>())
const pending = new Map<string, Promise<InstituteBrand | null>>()

/** Absolute, same-origin URL for an image the server gave as /api/platform/... (works in print windows). */
export function absoluteApiUrl(path: string | null): string | null {
  if (!path) return null
  return new URL(platformApiUrl(path), window.location.origin).toString()
}

/** Address of a page for students and parents: inside the institute's app once it has one. */
export function appPageUrl(brand: InstituteBrand | null, page: string): string {
  return `${window.location.origin}${brand?.app.path ?? ""}${page}`
}

export function cachedBrand(instituteId: string): InstituteBrand | null {
  return cache.get(instituteId) ?? null
}

export function setBrand(instituteId: string, brand: InstituteBrand) {
  cache.set(instituteId, brand)
}

export function loadBrand(instituteId: string, force = false): Promise<InstituteBrand | null> {
  if (!instituteId) return Promise.resolve(null)
  if (!force && cache.has(instituteId)) return Promise.resolve(cache.get(instituteId)!)
  if (!force && pending.has(instituteId)) return pending.get(instituteId)!
  const request = instituteApi<{ profile: InstituteBrand }>(instituteId, "/profile")
    .then((result) => {
      cache.set(instituteId, result.profile)
      return result.profile
    })
    .catch(() => null)
    .finally(() => pending.delete(instituteId))
  pending.set(instituteId, request)
  return request
}
