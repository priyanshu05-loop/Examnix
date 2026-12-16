export function platformApiUrl(url: string): string {
  const parsed = new URL(url, window.location.origin)
  const prefix = "/api/platform"
  if (parsed.origin !== window.location.origin || (parsed.pathname !== prefix && !parsed.pathname.startsWith(`${prefix}/`))) {
    throw new Error("Platform API URLs must use the same-origin /api/platform path.")
  }

  const routePath = parsed.pathname.slice(prefix.length) || "/"
  parsed.pathname = prefix
  parsed.searchParams.set("__platformPath", routePath)
  return `${parsed.pathname}${parsed.search}`
}
