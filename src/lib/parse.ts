// Paste JSON handler — PRIMARY flow (GEM chat → paste here)
// User gets JSON from their Gemini GEM and pastes here

import type { Difficulty, QuestionType, UniversalPaper, UniversalQuestion } from "@/types"
import { jsonrepair } from "jsonrepair"
import { validatePaper } from "./validate"
import { normalizeText, normalizeOptions } from "./normalize"
import { JSON_ESCAPE_LATEX_COMMANDS, restoreMangledLatex } from "./latexCommands"

export interface ParseResult {
  ok: boolean
  paper?: UniversalPaper
  issues?: ReturnType<typeof validatePaper>
  error?: string
}

function stripFences(s: string): string {
  let t = s.replace(/^﻿/, "").trim()
  // ```json ... ``` or ``` ... ```
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim()
  // if LLM added prose, extract first {...} or [...]
  if (!t.startsWith("{") && !t.startsWith("[")) {
    const m = t.match(/(\{[\s\S]*\}|\[[\s\S]*\])/)
    if (m) t = m[1]
  }
  return t
}

/**
 * Split a paste that holds several JSON batches (e.g. Gem output "part 1", "continue" → "part 2")
 * into separate JSON texts. Returns [] when the paste is a single block.
 */
function splitBatches(raw: string): string[] {
  const text = raw.replace(/^﻿/, "")
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1].trim()).filter(Boolean)
  if (fenced.length >= 2) return fenced

  // Unfenced: collect top-level {...} objects, skipping braces inside strings.
  const objects: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === "\\") i++
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"' && depth > 0) inString = true
    else if (ch === "{" || ch === "[") {
      // only a top-level "{" starts a batch; a top-level "[" (raw question array) is one block
      if (depth === 0) start = ch === "{" ? i : -1
      depth++
    } else if ((ch === "}" || ch === "]") && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        objects.push(text.slice(start, i + 1))
        start = -1
      }
    }
  }
  return objects.length >= 2 ? objects : []
}

function escapeUnescapedBackslashesInJsonStrings(input: string): string {
  const jsonControlEscapes = new Set(["b", "f", "n", "r", "t"])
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
    const isLatex =
      JSON_ESCAPE_LATEX_COMMANDS.has(command) ||
      // a real backspace / form-feed never appears in question text: "\b..." / "\f..." is LaTeX
      ((next === "b" || next === "f") && command.length > 1)
    if (next && jsonControlEscapes.has(next) && !isLatex) {
      output += `\\${next}`
      i++
      continue
    }

    // LaTeX command or an invalid JSON escape (\alpha, \sqrt, \( ...) — keep the backslash literally
    output += "\\\\"
  }

  return output
}

function parseJsonText(text: string): { json?: unknown; error?: string } {
  const escaped = escapeUnescapedBackslashesInJsonStrings(stripFences(text))
  try {
    return { json: JSON.parse(escaped) }
  } catch {
    // LLM output often has trailing commas / single quotes / smart quotes / truncation — repair then retry
    try {
      return { json: JSON.parse(jsonrepair(escaped)) }
    } catch (e: unknown) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }
}

function toPaper(json: unknown): UniversalPaper | null {
  // Support Examnix papers, Gemini PDF JSON, {questions:[]}, and raw question arrays.
  if (isUniversalPaper(json)) return json
  if (isGeminiPaper(json)) return normalizeGeminiPaper(json)
  if (isQuestionArray(json)) return createPastedPaper(json)
  if (isQuestionsArray(json)) return createPastedPaper(json.questions)
  return null
}

function mergeBatches(papers: UniversalPaper[]): UniversalPaper {
  const [first] = papers
  const questions = papers.flatMap((p) => p.questions)
  const numbers = questions.map((q) => q.number)
  const clash = numbers.some((n) => !n) || new Set(numbers).size !== numbers.length
  return {
    ...first,
    sections: papers.flatMap((p) => p.sections ?? []).filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i),
    questions: clash
      ? questions.map((q, i) => ({ ...q, number: i + 1, id: `q-${i + 1}` }))
      : questions,
  }
}

export function parsePastedJSON(raw: string): ParseResult {
  let paper: UniversalPaper
  const batches = splitBatches(raw)
  if (batches.length >= 2) {
    const papers: UniversalPaper[] = []
    for (const [index, batch] of batches.entries()) {
      const { json, error } = parseJsonText(batch)
      if (error) return { ok: false, error: `Invalid JSON in part ${index + 1}: ${error}` }
      const part = toPaper(json)
      if (!part) return { ok: false, error: `Part ${index + 1} is not a paper or a {questions:[]} object` }
      papers.push(part)
    }
    paper = mergeBatches(papers)
  } else {
    const { json, error } = parseJsonText(raw)
    if (error) return { ok: false, error: `Invalid JSON: ${error}` }
    const single = toPaper(json)
    if (!single) {
      return { ok: false, error: "JSON must be an Examnix paper, Gemini PDF JSON, {questions:[]}, or an array of question objects" }
    }
    paper = single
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
    ...(q.textAlt ? { textAlt: normalizeText(q.textAlt) } : {}),
    ...(q.explanation ? { explanation: restoreMangledLatex(q.explanation) } : {}),
    options: normalizeOptions(q.options ?? null),
  }))

  const cleanupIssues = cleanUpExtraction(paper)
  paper.meta.totalQuestions = paper.questions.length

  const issues = [...cleanupIssues, ...validatePaper(paper)]
  const hasError = issues.some((x) => x.severity === "error")
  if (hasError) {
    return { ok: false, paper, issues, error: "Validation errors — fix JSON or edit in Review" }
  }
  // warnings allowed — still ok to go to Review
  return { ok: true, paper, issues }
}

const UNREADABLE = /\[\s*unclear\s*\]|\[\s*illegible\s*\]|\[\s*unreadable\s*\]/i

/** Strip the option label, unreadable markers and punctuation to see if anything real is left. */
function hasRealContent(value: string | null | undefined): boolean {
  if (!value) return false
  const rest = value
    .replace(/^\s*(?:\([A-Za-z0-9]\)|\[[A-Za-z0-9]\]|[A-Za-z0-9][.)])\s*/, "")
    .replace(new RegExp(UNREADABLE.source, "gi"), "")
    .replace(/[\s.?…_-]+/g, "")
  return rest.length > 0
}

/** True if the question needs a human look: unreadable markers or the Gem's "check" tag. */
export function questionNeedsCheck(q: UniversalQuestion): boolean {
  if (q.tags?.some((tag) => tag.toLowerCase() === "check")) return true
  return [q.text, ...(q.options ?? [])].some((part) => typeof part === "string" && UNREADABLE.test(part))
}

/**
 * Repair common AI-extraction damage so the paper can still be opened in Review:
 * - drop placeholder questions the model invented to "fill" a count (no text, no options)
 * - tag questions containing [unclear] with "check" so Review can highlight them
 */
function cleanUpExtraction(paper: UniversalPaper): ReturnType<typeof validatePaper> {
  const issues: ReturnType<typeof validatePaper> = []
  const removed: number[] = []
  paper.questions = paper.questions.filter((q) => {
    const realOptions = (q.options ?? []).filter((o) => hasRealContent(o))
    const placeholder = !hasRealContent(q.text) && realOptions.length === 0 && !(q.diagrams?.length)
    if (placeholder) removed.push(q.number)
    return !placeholder
  })
  if (removed.length) {
    issues.push({
      field: "questions",
      severity: "warning",
      message: `removed ${removed.length} empty placeholder question(s) the AI invented: Q${removed.join(", Q")}`,
    })
  }
  for (const q of paper.questions) {
    if (!questionNeedsCheck(q)) continue
    if (!q.tags?.some((tag) => tag.toLowerCase() === "check")) q.tags = [...(q.tags ?? []), "check"]
    issues.push({ qId: q.id, field: "text", severity: "warning", message: `Q${q.number} has unreadable parts — fix it in Review` })
  }
  return issues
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
function isGeminiPaper(v: unknown): v is Record<string, unknown> & { questions: unknown[] } {
  if (!isRecord(v) || !Array.isArray(v.questions)) return false
  return v.questions.some((question) =>
    isRecord(question) &&
    ("question_text" in question || "question_number" in question || "has_diagram" in question || isRecord(question.options)),
  )
}
function normalizeGeminiPaper(source: Record<string, unknown> & { questions: unknown[] }): UniversalPaper {
  const globalSubject = optionalString(source.subject)
  const questions = source.questions.map((question, index) => normalizeGeminiQuestion(question, index, globalSubject))
  const title = optionalString(source.document_title) ?? optionalString(source.title)

  return {
    meta: {
      title: title?.trim() || "Pasted Test",
      exam: optionalString(source.exam),
      language: optionalString(source.language),
      durationMinutes: positiveNumber(source.durationMinutes) ?? positiveNumber(source.duration_minutes) ?? 180,
      totalQuestions: questions.length,
      createdAt: optionalString(source.createdAt) ?? new Date().toISOString(),
      createdBy: optionalString(source.source) ?? optionalString(source.createdBy),
    },
    sections: [],
    questions,
  }
}
function normalizeGeminiQuestion(value: unknown, index: number, globalSubject: string | null): UniversalQuestion {
  const question = isRecord(value) ? value : {}
  const number = positiveNumber(question.question_number) ?? positiveNumber(question.number) ?? index + 1
  const rawOptions = question.options
  const optionEntries = isRecord(rawOptions) ? Object.entries(rawOptions) : []
  const options = normalizeGeminiOptions(rawOptions)
  const type = normalizeQuestionType(question.type) ?? (options && options.length >= 2 ? "mcq" : "essay")
  const rawText = optionalString(question.question_text) ?? optionalString(question.text) ?? ""
  const diagramValue = question.has_diagram ?? question.hasDiagram
  const rawAnswer = question.answer ?? question.correct_answer ?? question.correctAnswer
  const chapter = optionalString(question.chapter)
  const textAlt = optionalString(question.text_alt ?? question.textAlt)
  const tags = stringArray(question.tags)
  const imageRefs = stringArray(question._imageRefs ?? question.image_refs)

  return {
    id: optionalString(question.id) || `q-${number}`,
    number,
    subject: optionalString(question.subject) ?? globalSubject,
    section: optionalString(question.section),
    topic: optionalString(question.topic),
    ...(chapter ? { chapter } : {}),
    type,
    text: decodeHtmlEntities(rawText),
    ...(textAlt ? { textAlt: decodeHtmlEntities(textAlt) } : {}),
    options,
    answer: type === "msq" ? "" : normalizeGeminiAnswer(rawAnswer, optionEntries),
    answers: normalizeGeminiAnswers(question.answers ?? question.correct_answers, optionEntries),
    marks: finiteNumber(question.marks) ?? 4,
    negativeMarks: finiteNumber(question.negativeMarks ?? question.negative_marks) ?? (type === "nat" ? 0 : 1),
    hasDiagram: typeof diagramValue === "boolean" ? diagramValue : false,
    diagrams: stringArray(question.diagrams),
    difficulty: normalizeDifficulty(question.difficulty),
    pageNo: positiveNumber(question.pageNo ?? question.page_no) ?? null,
    ...(tags ? { tags } : {}),
    explanation: optionalString(question.explanation),
    passageId: optionalString(question.passageId ?? question.passage_id),
    ...(imageRefs ? { _imageRefs: imageRefs } : {}),
  }
}
function normalizeGeminiOptions(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    return value.every((option) => typeof option === "string")
      ? value.map((option) => decodeHtmlEntities(option))
      : null
  }
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (!entries.length || entries.some(([, option]) => typeof option !== "string")) return null
  return entries.map(([label, option]) => {
    const text = typeof option === "string" ? decodeHtmlEntities(option).trim() : ""
    const escapedLabel = label.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const alreadyLabeled = new RegExp(`^\\s*(?:${escapedLabel}|\\(${escapedLabel}\\)|\\[${escapedLabel}\\])(?:\\s|[.)\\]:-]|$)`, "i").test(text)
    const displayLabel = /^[[(].*[)\]]$/.test(label.trim()) ? label.trim() : `(${label.trim()})`
    return alreadyLabeled ? text : `${displayLabel} ${text}`
  })
}
function normalizeGeminiAnswer(value: unknown, optionEntries: [string, unknown][]): string {
  if (typeof value !== "string" && typeof value !== "number") return ""
  const answer = String(value).trim()
  if (!answer) return ""
  const normalizedLabel = answer.replace(/^[([]|[)\]]$/g, "").toUpperCase()
  const optionIndex = optionEntries.findIndex(([label]) => label.replace(/^[([]|[)\]]$/g, "").toUpperCase() === normalizedLabel)
  if (optionIndex >= 0) return String(optionIndex + 1)
  if (/^[A-Z]$/.test(normalizedLabel)) return String(normalizedLabel.charCodeAt(0) - 64)
  return answer
}
function normalizeGeminiAnswers(value: unknown, optionEntries: [string, unknown][]): string[] | null {
  if (!Array.isArray(value) || !value.every((answer) => typeof answer === "string" || typeof answer === "number")) return null
  return value.map((answer) => {
    const raw = String(answer).trim()
    const normalizedLabel = raw.replace(/^[([]|[)\]]$/g, "").toUpperCase()
    const optionIndex = optionEntries.findIndex(([label]) => label.replace(/^[([]|[)\]]$/g, "").toUpperCase() === normalizedLabel)
    if (optionIndex >= 0) return String(optionIndex)
    return raw
  })
}
function normalizeQuestionType(value: unknown): QuestionType | null {
  if (typeof value !== "string") return null
  const type = value.toLowerCase()
  const questionTypes: QuestionType[] = ["mcq", "msq", "nat", "true-false", "fill-blank", "match", "assertion-reason", "passage", "essay"]
  return questionTypes.find((questionType) => questionType === type) ?? null
}
function normalizeDifficulty(value: unknown): Difficulty {
  return value === "easy" || value === "medium" || value === "hard" ? value : null
}
function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null
}
function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}
function positiveNumber(value: unknown): number | null {
  const number = typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN
  return Number.isInteger(number) && number > 0 ? number : null
}
function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
function decodeHtmlEntities(value: string): string {
  const namedEntities: Record<string, string> = {
    "&amp;": "&",
    "&apos;": "'",
    "&gt;": ">",
    "&lt;": "<",
    "&nbsp;": " ",
    "&quot;": "\"",
    "&#39;": "'",
  }
  return value.replace(/&(?:amp|apos|gt|lt|nbsp|quot);|&#(?:x[\da-f]+|\d+);/gi, (entity) => {
    const named = namedEntities[entity.toLowerCase()]
    if (named) return named
    const code = entity.slice(2, -1)
    const number = code[0]?.toLowerCase() === "x" ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10)
    return Number.isInteger(number) && number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity
  })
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
