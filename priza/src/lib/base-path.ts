/** Priza is served inside Examnix at /priza (see next.config.ts). */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "/priza"

/** Prefix an absolute app path ("/api/lesson") with the base path. next/link does this itself; fetch and <a> do not. */
export const withBase = (path: string) => `${BASE_PATH}${path}`

/** Where to send visitors to sign in for lifetime access (Examnix lives at the site root). */
export const EXAMNIX_SIGN_IN = "/platform/sign-in"
export const EXAMNIX_STUDENT = "/student/portal"
