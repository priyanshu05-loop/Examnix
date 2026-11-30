// Paste JSON handler — PRIMARY flow (GEM chat → paste here)
// User gets JSON from their Gemini GEM and pastes here

import type { UniversalPaper } from "@/types"
import { jsonrepair } from "jsonrepair"
import { validatePaper } from "./validate"
import { normalizeText, normalizeOptions } from "./normalize"

export interface ParseResult {
  ok: boolean
  paper?: UniversalPaper
  issues?: ReturnType<typeof validatePaper>
  error?: string
}

function stripFences(s: string): string {
  let t = s.replace(/^\uFEFF/, "").trim()
  // ```json ... ``` or ``` ... ```
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim()
  // if LLM added prose, extract first {...} or [...]
  if (!t.startsWith("{") && !t.startsWith("[")) {
    const m = t.match(/(\{[\s\S]*\}|\[[\s\S]*\])/)
    if (m) t = m[1]
  }
  return t
}

function escapeUnescapedBackslashesInJsonStrings(input: string): string {
  const jsonControlEscapes = new Set(["b", "f", "n", "r", "t"])
  const latexControlEscapeCommands = new Set([
    "bar", "begin", "beta", "big", "boldsymbol", "frac", "flat", "forall",
    "nabla", "neq", "not", "notin", "nu", "rangle", "rceil", "ref", "right",
    "rightarrow", "rho", "rm", "tan", "tanh", "text", "textbf", "textit",
    "textrm", "tfrac", "theta", "therefore", "times", "to", "top",
  ])
  let output = ""
  let insideString = false

  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (!insideString) {
      output += char
      if (char === '"') insideString = true
      continue
    }
    if (char === '"') {
      output += char
      insideString = false
      continue
    }
    if (char !== "\\") {
      output += char
      continue
    }

    const next = input[i + 1]
    const unicodeEscape = next === "u" && /^[\da-f]{4}$/i.test(input.slice(i + 2, i + 6))
    if (next && (next === "\\" || next === '"' || next === "/" || unicodeEscape)) {
      output += input.slice(i, unicodeEscape ? i + 6 : i + 2)
      i += unicodeEscape ? 5 : 1
      continue
    }

    let commandEnd = i + 1
    while (commandEnd < input.length) {
      const code = input.charCodeAt(commandEnd)
      if (!((code >= 65 && code <= 90) || (code >= 97 && code <= 122))) break
      commandEnd++
    }
    const command = input.slice(i + 1, commandEnd)
    if (
      next &&
      jsonControlEscapes.has(next) &&
      (!command || !latexControlEscapeCommands.has(command))
    ) {
      output += `\\${next}`
      i++
      continue
    }

    output += "\\\\"
  }

  return output
}

export function parsePastedJSON(raw: string): ParseResult {
  const stripped = stripFences(raw)
  const escaped = escapeUnescapedBackslashesInJsonStrings(stripped)
  let json: unknown
  try {
    json = JSON.parse(escaped)
  } catch {
    // LLM output often has trailing commas / single quotes / smart quotes / truncation — repair then retry
    try {
      json = JSON.parse(jsonrepair(escaped))
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      return { ok: false, error: `Invalid JSON: ${msg}` }
    }
  }

  // Support UniversalPaper, {questions:[]}, and raw question arrays.
  let paper: UniversalPaper
  if (isUniversalPaper(json)) {
    paper = json
  } else if (isQuestionArray(json)) {
    paper = createPastedPaper(json)
  } else if (isQuestionsArray(json)) {
    paper = createPastedPaper(json.questions)
  } else {
    return { ok: false, error: "JSON must be {meta,sections,questions}, {questions:[]}, or an array of question objects" }
  }

  // Normalize and fill defaults in one pass.
  paper.questions = paper.questions.map((q, i) => ({
    ...q,
    id: q.id || `q-${q.number || i + 1}`,
    number: q.number || i + 1,
    subject: q.subject ?? null,
    section: q.section ?? null,
    topic: q.topic ?? null,
    type: q.type || "mcq",
    marks: q.marks ?? 4,
    negativeMarks: q.negativeMarks ?? (q.type === "nat" ? 0 : 1),
    hasDiagram: q.hasDiagram ?? false,
    diagrams: q.diagrams ?? null,
    difficulty: q.difficulty ?? null,
    pageNo: q.pageNo ?? null,
    text: normalizeText(q.text),
    options: normalizeOptions(q.options ?? null),
  }))

  paper.meta.totalQuestions = paper.questions.length

  const issues = validatePaper(paper)
  const hasError = issues.some((x) => x.severity === "error")
  if (hasError) {
    return { ok: false, paper, issues, error: "Validation errors — fix JSON or edit in Review" }
  }
  // warnings allowed — still ok to go to Review
  return { ok: true, paper, issues }
}

function isUniversalPaper(v: unknown): v is UniversalPaper {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const paper = v as Record<string, unknown>
  return !!paper.meta && typeof paper.meta === "object" && Array.isArray(paper.sections) && isQuestionArray(paper.questions)
}
function isQuestionsArray(v: unknown): v is { questions: UniversalPaper["questions"] } {
  if (!v || typeof v !== "object" || Array.isArray(v) || "meta" in v) return false
  return isQuestionArray((v as Record<string, unknown>).questions)
}
function isQuestionArray(v: unknown): v is UniversalPaper["questions"] {
  return Array.isArray(v) && v.every((q) =>
    !!q && typeof q === "object" && !Array.isArray(q) && typeof (q as Record<string, unknown>).text === "string",
  )
}
function createPastedPaper(questions: UniversalPaper["questions"]): UniversalPaper {
  return {
    meta: {
      title: "Pasted Test",
      durationMinutes: 180,
      totalQuestions: questions.length,
      createdAt: new Date().toISOString(),
    },
    sections: [],
    questions,
  }
}

// For paste URL fetch (GEM share link)
export async function fetchAndParse(url: string): Promise<ParseResult> {
  const res = await fetch(url)
  if (!res.ok) return { ok: false, error: `Fetch failed ${res.status}` }
  const text = await res.text()
  return parsePastedJSON(text)
}
