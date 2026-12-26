import { randomBytes } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"
import type { MembershipRole } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"
import { prisma } from "./db.js"
import { hashOpaqueToken } from "./platformAuth.js"

// Personal join links for owners and staff. A link works once, for 7 days, and only together with a code sent to its email.

const INVITE_DAYS = 7

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

/** The public address of this site, for links in messages. */
export function invitationOrigin(headers: IncomingHttpHeaders): URL {
  const configuredOrigin = getEnv("PUBLIC_APP_URL").trim()
  if (configuredOrigin) {
    try {
      const url = new URL(configuredOrigin)
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        fail(503, "PUBLIC_APP_URL must be an HTTP(S) URL without credentials.")
      }
      return url
    } catch (error) {
      if (error instanceof Error && "status" in error) throw error
      fail(503, "PUBLIC_APP_URL must be a valid HTTP(S) URL.")
    }
  }

  const requestOrigin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin
  if (requestOrigin) {
    try {
      const url = new URL(requestOrigin)
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url
    } catch {
      // The request origin is validated before invitation routes are dispatched.
    }
  }

  const forwardedHost = headers["x-forwarded-host"] || headers.host || "localhost:5173"
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost).split(",")[0].trim()
  const forwardedProto = headers["x-forwarded-proto"]
  const protocol = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)?.split(",")[0].trim()
  const localHost = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(host)
  const scheme = protocol === "http" || protocol === "https" ? protocol : localHost ? "http" : "https"
  try {
    return new URL(`${scheme}://${host}`)
  } catch {
    fail(503, "Could not determine the public application URL for this invitation.")
  }
}

export function newInvitation(input: { instituteId: string; email: string; role: MembershipRole; createdById: string }) {
  const token = randomBytes(32).toString("base64url")
  return { token, data: { ...input, tokenHash: hashOpaqueToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000) } }
}

export async function saveInvitation(input: Parameters<typeof newInvitation>[0]) {
  const { token, data } = newInvitation(input)
  return { token, invitation: await prisma.invitation.create({ data }) }
}

export function invitationUrl(headers: IncomingHttpHeaders, appPath: string | null, token: string): string {
  const url = new URL(`${appPath ?? ""}/platform/sign-in`, invitationOrigin(headers))
  url.searchParams.set("invite", token)
  return url.href
}
