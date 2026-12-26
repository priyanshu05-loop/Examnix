import { readFile } from "node:fs/promises"
import path from "node:path"
import { MembershipRole } from "../generated/prisma/index.js"
import { APP_NAME_MAX, isHexColor, whiteTextReads } from "../src/config/brand.js"
import { prisma } from "./db.js"
import { BRAND_SELECT, iconBytes, PROFILE_SELECT, publicApiUrl, publicBrand, publicProfile, type PublicBrand } from "./instituteProfile.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

/* Every institute's own installable app, from one code base. /app/<slug> serves the normal site with the
   institute's name, logo, colour and web app manifest, so phones install it as a separate app. */

type JsonRecord = Record<string, unknown>

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] || char)

/** The app opened by this link, or null when there is none or the owner has not set it up. */
async function liveApp(slug: string): Promise<PublicBrand | null> {
  const row = await prisma.institute.findUnique({ where: { slug }, select: BRAND_SELECT })
  const brand = row && publicBrand(row)
  return brand?.path ? brand : null
}

export function appManifest(brand: PublicBrand, startUrl = brand.path!) {
  const icon = { src: publicApiUrl(brand.iconUrl!), sizes: "512x512", type: "image/png" }
  return {
    id: brand.path, start_url: startUrl, scope: brand.path, display: "standalone",
    name: brand.appName, short_name: brand.appName, description: `${brand.name}: timetable, notices, tests and results.`,
    theme_color: brand.color, background_color: brand.color,
    icons: [{ ...icon, purpose: "any" }, { ...icon, purpose: "maskable" }],
  }
}

/** Puts the institute's brand into the site's index.html. */
export function brandPage(html: string, brand: PublicBrand): string {
  const name = escapeHtml(brand.appName)
  const icon = escapeHtml(publicApiUrl(brand.iconUrl!))
  const about = escapeHtml(`Timetable, notices, tests and results from ${brand.name}.`)
  const data = JSON.stringify(brand).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ")
  const head = `<title>${name}</title>
    <meta name="description" content="${about}" />
    <meta property="og:title" content="${name}" /><meta property="og:description" content="${about}" /><meta property="og:image" content="${icon}" />
    <meta name="robots" content="noindex" />
    <meta name="theme-color" content="${brand.color}" />
    <meta name="mobile-web-app-capable" content="yes" /><meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="${name}" />
    <link rel="icon" type="image/png" href="${icon}" /><link rel="apple-touch-icon" href="${icon}" />
    <link rel="manifest" href="${escapeHtml(publicApiUrl(`/api/platform/public/app/${brand.slug}/manifest`))}" />
    <style>:root{--pen:${brand.color}}
    #app-splash{position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px;text-align:center;color:#fff;background:linear-gradient(160deg,${brand.color},#10132b 190%);font:700 24px/1.25 system-ui,sans-serif;transition:opacity .25s}
    #app-splash img{width:112px;height:112px;border-radius:28px;background:#fff;box-shadow:0 18px 40px -16px rgba(0,0,0,.5)}
    #app-splash p{margin:0;max-width:20rem;overflow-wrap:anywhere}#app-splash [hidden]{display:none}
    #app-splash button{min-height:48px;border:0;border-radius:12px;padding:0 24px;font:700 16px system-ui;color:${brand.color};background:#fff}</style>
    <script>window.__INSTITUTE_APP__=${data};
    addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__installPrompt=e;dispatchEvent(new Event("installprompt-ready"))});
    setTimeout(function(){var s=document.getElementById("app-splash");if(s)s.querySelectorAll("[hidden]").forEach(function(e){e.hidden=false})},12000)</script>`
  const splash = `<div id="app-splash"><img src="${icon}" alt="" /><p>${name}</p><p hidden style="font-size:16px;font-weight:500">Could not open. Check your internet.</p><button hidden onclick="location.reload()">Try again</button></div>`
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/<meta\s+(?:name="(?:description|theme-color|robots|twitter:[^"]*)"|property="og:[^"]*")[^>]*>\s*/gi, "")
    .replace(/<link\s+rel="(?:icon|apple-touch-icon|canonical|manifest)"[^>]*>\s*/gi, "")
    .replace(/<link\s+rel="preload"[^>]*as="image"[^>]*>\s*/gi, "")
    // Functions, so "$" in a name is not read as a replacement pattern.
    .replace("<head>", () => `<head>\n    <meta charset="UTF-8" />\n    ${head}`)
    .replace("<body>", () => `<body>${splash}`)
}

let builtHtml: string | null = null
/** The built index.html: bundled with the function, else read from this same deployment. */
async function indexHtml(): Promise<string> {
  if (builtHtml) return builtHtml
  let html = await readFile(path.join(process.cwd(), "dist", "index.html"), "utf8").catch(() => "")
  // The deployment's own address can be behind Vercel's login; the public one is not.
  for (const host of [process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (html.includes("id=\"app\"") || !host) continue
    const response = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(5000) }).catch(() => null)
    html = response?.ok ? await response.text() : ""
  }
  if (!html.includes("id=\"app\"")) fail(503, "The app page could not be loaded. Please try again.")
  builtHtml = html
  return html
}

function page(status: number, html: string): PlatformResponse {
  return {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" },
    body: Buffer.from(html, "utf8"),
  }
}

/** The page for /app/<slug>/…. In development Vite passes its own index.html. */
export async function appPage(slug: string, html?: string): Promise<PlatformResponse> {
  const message = (title: string, text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="font-family:system-ui;max-width:420px;margin:20vh auto;padding:0 24px;text-align:center;color:#1B1E3C"><h1 style="font-size:24px">${title}</h1><p>${text}</p></body></html>`
  try {
    const brand = await liveApp(slug)
    if (!brand) return page(404, message("App not found", "Please check the link, or ask your institute for a new one."))
    return page(200, brandPage(html ?? await indexHtml(), brand))
  } catch (error) {
    console.error("An institute app page could not be served.", error)
    return page(503, message("Please try again", "The app could not be opened right now. Refresh this page in a minute."))
  }
}

export function appChanges(body: JsonRecord) {
  const data: { appName?: string | null; brandColor?: string; appIconData?: string; appIconUpdatedAt?: Date } = {}
  if ("appName" in body) {
    const name = typeof body.appName === "string" ? body.appName.trim().replace(/\s+/g, " ") : ""
    if (name.length < 2 || name.length > APP_NAME_MAX) fail(400, `The app name must be 2 to ${APP_NAME_MAX} characters.`)
    data.appName = name
  }
  if ("color" in body) {
    if (!isHexColor(body.color)) fail(400, "Choose a colour.")
    if (!whiteTextReads(body.color)) fail(400, "This colour is too light for white text. Choose a darker one.")
    data.brandColor = body.color.toUpperCase()
  }
  if ("iconDataUrl" in body) {
    iconBytes(body.iconDataUrl)
    data.appIconData = body.iconDataUrl as string
    data.appIconUpdatedAt = new Date()
  }
  if (!Object.keys(data).length) fail(400, "Nothing to update.")
  return data
}

const PUBLIC_APP = /^\/public\/app\/([a-z0-9-]{1,80})(?:\/(manifest|page))?$/
const PUBLIC_ICON = /^\/public\/app-icon\/([a-f\d]{24})$/
const OWNER_APP = /^\/institutes\/([a-f\d]{24})\/app$/

export async function dispatchInstituteAppRequest(request: PlatformRequest, route: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()

  const icon = PUBLIC_ICON.exec(route)
  if (icon) {
    if (method !== "GET") fail(405, "Method not allowed.")
    const row = await prisma.institute.findUnique({ where: { id: icon[1] }, select: { appIconData: true } })
    if (!row?.appIconData) fail(404, "No app icon.")
    return { status: 200, headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" }, body: iconBytes(row.appIconData) }
  }

  const app = PUBLIC_APP.exec(route)
  if (app) {
    if (method !== "GET") fail(405, "Method not allowed.")
    const [, key, kind] = app
    if (kind === "page") return appPage(key)
    if (kind === "manifest") {
      const brand = await liveApp(key)
      if (!brand) fail(404, "App not found.")
      return { status: 200, headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" }, body: Buffer.from(JSON.stringify(appManifest(brand))) }
    }
    // The portals ask by ID, also before the owner has set the app up.
    const row = await prisma.institute.findUnique({ where: /^[a-f\d]{24}$/.test(key) ? { id: key } : { slug: key }, select: BRAND_SELECT })
    if (!row) fail(404, "App not found.")
    return { status: 200, headers: { "Cache-Control": "no-cache" }, json: { brand: publicBrand(row) } }
  }

  const owner = OWNER_APP.exec(route)
  if (!owner) return null
  if (method !== "PATCH") fail(405, "Method not allowed.")
  const user = await requireUser(request.headers)
  await requireMembership(user.id, owner[1], [MembershipRole.OWNER, MembershipRole.ADMIN])
  const row = await prisma.institute.update({ where: { id: owner[1] }, data: appChanges(body), select: PROFILE_SELECT })
  return { status: 200, headers: { "Cache-Control": "no-store" }, json: { profile: publicProfile(row) } }
}
