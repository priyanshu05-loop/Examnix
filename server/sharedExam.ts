import { timingSafeEqual, randomUUID } from "node:crypto"
import { BlobNotFoundError, get, put } from "@vercel/blob"
import { getEnv } from "./core.js"

const MAX_PAPER_BYTES = 3 * 1024 * 1024
const PAPER_PATH_PREFIX = "shared-exams/"

type ApiResult = { status: number; json: unknown }

function isPaper(value: unknown): value is {
  meta: { title: string; durationMinutes: number }
  questions: { id: string; text: string; answer: string }[]
} {
  if (!value || typeof value !== "object") return false
  const paper = value as { meta?: unknown; questions?: unknown }
  if (!paper.meta || typeof paper.meta !== "object" || !Array.isArray(paper.questions)) return false
  const meta = paper.meta as { title?: unknown; durationMinutes?: unknown }
  return typeof meta.title === "string" &&
    typeof meta.durationMinutes === "number" &&
    Number.isFinite(meta.durationMinutes) &&
    meta.durationMinutes > 0 &&
    paper.questions.length > 0 &&
    paper.questions.length <= 1000 &&
    paper.questions.every((question) => {
      if (!question || typeof question !== "object") return false
      const item = question as { id?: unknown; text?: unknown; answer?: unknown }
      return typeof item.id === "string" && typeof item.text === "string" && typeof item.answer === "string"
    })
}

function tokenMatches(expected: string, provided: string): boolean {
  const expectedBytes = Buffer.from(expected)
  const providedBytes = Buffer.from(provided)
  return expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes)
}

function blobCredentials(): { token?: string } | null {
  const token = getEnv("BLOB_READ_WRITE_TOKEN").trim()
  if (!token) return null
  if (/^https?:\/\//i.test(token)) return null
  return { token }
}

export async function createSharedExam(body: unknown, authorization: string): Promise<ApiResult> {
  const expectedToken = getEnv("EXAM_SHARE_TOKEN")
  if (!expectedToken) {
    return { status: 503, json: { error: "Short-link sharing is not configured. Set up Vercel Blob and EXAM_SHARE_TOKEN." } }
  }
  const providedToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : ""
  if (!providedToken || !tokenMatches(expectedToken, providedToken)) {
    return { status: 401, json: { error: "The creator share token is missing or incorrect." } }
  }

  const paper = body && typeof body === "object" ? (body as { paper?: unknown }).paper : undefined
  if (!isPaper(paper)) return { status: 400, json: { error: "A valid question paper is required." } }

  const serialized = JSON.stringify(paper)
  if (Buffer.byteLength(serialized, "utf8") > MAX_PAPER_BYTES) {
    return { status: 413, json: { error: "This paper is over the 3 MB share limit. Remove large diagram images and try again." } }
  }

  const id = randomUUID()
  try {
    const credentials = blobCredentials()
    if (!credentials) {
      return {
        status: 503,
        json: {
          error: "Vercel Blob is not configured locally. Pull or add BLOB_READ_WRITE_TOKEN from Vercel Storage, not the Blob URL.",
        },
      }
    }
    await put(`${PAPER_PATH_PREFIX}${id}.json`, serialized, {
      ...credentials,
      access: "private",
      addRandomSuffix: false,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    })
    return { status: 201, json: { id } }
  } catch (error) {
    console.error("Could not save shared exam to Vercel Blob.", error)
    return {
      status: 502,
      json: { error: "Could not save the paper to Vercel Blob. Check the Blob store connection and try again." },
    }
  }
}

export async function readSharedExam(id: string): Promise<ApiResult> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return { status: 400, json: { error: "This student test link is invalid." } }
  }

  try {
    const credentials = blobCredentials()
    if (!credentials) {
      return {
        status: 503,
        json: {
          error: "Vercel Blob is not configured locally. Pull or add BLOB_READ_WRITE_TOKEN from Vercel Storage.",
        },
      }
    }
    const blob = await get(`${PAPER_PATH_PREFIX}${id}.json`, { ...credentials, access: "private" })
    if (!blob || blob.statusCode !== 200) return { status: 404, json: { error: "This student test link was not found." } }
    let paper: unknown
    try {
      paper = await new Response(blob.stream).json()
    } catch {
      return { status: 502, json: { error: "The saved paper could not be read." } }
    }
    if (!isPaper(paper)) return { status: 502, json: { error: "The saved paper is invalid." } }
    return { status: 200, json: paper }
  } catch (error) {
    console.error("Could not load shared exam from Vercel Blob.", error)
    if (error instanceof BlobNotFoundError) {
      return { status: 404, json: { error: "This student test link was not found." } }
    }
    return { status: 502, json: { error: "Could not load the paper from Vercel Blob. Check the Blob store connection." } }
  }
}
