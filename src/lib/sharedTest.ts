import type { UniversalPaper } from "@/types"

const MAX_PAYLOAD_LENGTH = 1_000_000

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

export async function encodeSharedPaper(paper: UniversalPaper): Promise<string> {
  const json = JSON.stringify(paper)
  if (typeof CompressionStream !== "undefined") {
    const compressed = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))
    const bytes = new Uint8Array(await new Response(compressed).arrayBuffer())
    const payload = `g1.${toBase64Url(bytes)}`
    if (payload.length > MAX_PAYLOAD_LENGTH) throw new Error("This paper is too large for a student link. Try removing large diagram images.")
    return payload
  }

  const payload = `j1.${toBase64Url(new TextEncoder().encode(json))}`
  if (payload.length > MAX_PAYLOAD_LENGTH) throw new Error("This paper is too large for a student link. Try removing large diagram images.")
  return payload
}

function isUniversalPaper(value: unknown): value is UniversalPaper {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<UniversalPaper>
  return Boolean(
    candidate.meta &&
    typeof candidate.meta.title === "string" &&
    Number.isFinite(candidate.meta.durationMinutes) &&
    candidate.meta.durationMinutes > 0 &&
    Array.isArray(candidate.questions) &&
    candidate.questions.length > 0 &&
    candidate.questions.every((question) =>
      question &&
      typeof question.id === "string" &&
      typeof question.text === "string" &&
      typeof question.answer === "string",
    ),
  )
}

export function parseSharedPaper(value: unknown): UniversalPaper {
  if (!isUniversalPaper(value)) throw new Error("This student link does not contain a valid question paper.")
  return value
}

export async function decodeSharedPaper(payload: string): Promise<UniversalPaper> {
  if (payload.length > MAX_PAYLOAD_LENGTH) {
    throw new Error("This student link is too large to open in a browser.")
  }

  const separator = payload.indexOf(".")
  if (separator < 0) throw new Error("This student link is invalid.")

  const format = payload.slice(0, separator)
  const bytes = fromBase64Url(payload.slice(separator + 1))
  let json: string

  if (format === "g1") {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("This browser cannot open the compressed student link. Try an up-to-date browser.")
    }
    const compressedBuffer = new ArrayBuffer(bytes.length)
    new Uint8Array(compressedBuffer).set(bytes)
    const decompressed = new Blob([compressedBuffer]).stream().pipeThrough(new DecompressionStream("gzip"))
    json = await new Response(decompressed).text()
  } else if (format === "j1") {
    json = new TextDecoder().decode(bytes)
  } else {
    throw new Error("This student link uses an unsupported format.")
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error("This student link is damaged or incomplete.")
  }
  return parseSharedPaper(parsed)
}
