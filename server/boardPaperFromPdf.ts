import { getEnv } from "./core.js"

// SEPARATE module — board-style scrollable question papers.
// This file is intentionally independent from paperFromPdf.ts so the existing
// CBT extraction endpoint/flow stays completely untouched.
const MAX_BOARD_PDF_BYTES = 4.5 * 1024 * 1024
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]

export async function extractBoardPaperFromPdf(pdf: Buffer, fileName: string) {
  if (!pdf.length) return { status: 400, json: { error: "Choose a PDF to upload." } }
  if (pdf.length > MAX_BOARD_PDF_BYTES) return { status: 413, json: { error: "This board-paper endpoint accepts PDFs up to 4.5 MB." } }
  const key = getEnv("GEMINI_API_KEY")
  if (!key) return { status: 401, json: { error: "Gemini is not configured. Set GEMINI_API_KEY on the server." } }
  const safeFileName = fileName.replace(/[\\/\u0000-\u001f]/g, " ").slice(0, 140)

  const prompt = `Read this complete BOARD / school question paper PDF (source filename: ${safeFileName}) and return exactly one valid JSON object matching this shape:
{"meta":{"title":string,"exam":string|null,"language":string|null,"durationMinutes":number,"totalQuestions":number,"totalMarks":number|null,"instructions":string|null,"createdAt":string},"sections":[{"id":string,"name":string,"subject":string|null,"description":string|null}],"questions":[{"id":string,"number":number,"subject":string|null,"section":string|null,"topic":string|null,"type":"mcq"|"msq"|"nat"|"true-false"|"fill-blank"|"match"|"assertion-reason"|"passage"|"essay","text":string,"options":string[]|null,"answer":string,"answers":string[]|null,"marks":number,"negativeMarks":number,"hasDiagram":boolean,"diagrams":null,"difficulty":null,"pageNo":number|null}]}
Board-paper rules (this output is rendered as a SCROLLABLE printed question paper, NOT as an MCQ/CBT form):
- Preserve the paper exactly as printed for boards/schools: board name, year, subject, subject code if printed, printed title, maximum marks, allowed time, and ALL general instructions (put the header details + instructions in meta.title / meta.exam / meta.instructions). Do not rewrite or omit printed wording.
- Keep ONE printed numbered question as ONE question item. Do NOT split its subparts (i), (ii), (iii), (a), (b) into separate items — keep subparts inside the same item's "text" separated by line breaks, preserving their printed labels and per-subpart marks (keep subpart marks in the text; set the item's "marks" to the total marks of that numbered question). Internal-choice alternatives ("OR") stay inside the same item's text.
- Preserve section headings (Section A/B/C, Part-I/II, etc.), section instructions and attempt rules (e.g. “Attempt any three”) only in sections[].description. Set each question's "section" to its printed section name. Preserve reading order.
- Use type "essay" for descriptive/written questions (including maths proof/working), "mcq" only when printed options are given (keep options in order), "fill-blank", "match", "true-false" etc. only when that is what is printed. Do not invent answer keys: set "answer" to "" unless an answer is explicitly printed.
- MATHEMATICS AND PHYSICS ACCURACY: inspect every symbol, exponent, subscript, sign, integral limit, fraction, root, vector, Greek letter, unit, and relation directly from the PDF. Do not solve, simplify, or silently correct the question. Transcribe formulas as valid KaTeX LaTeX, wrapped in $...$ (inline) or $$...$$ (display). Use forms such as $\\int_{0}^{2} e^x\\,\\mathrm{d}x$, $\\sqrt{1+\\sin 2x}$, $\\frac{a}{b}$, $x^{2}$, $a_{n}$, $\\begin{bmatrix}1&2\\\\3&4\\end{bmatrix}$, $\\vec{F}=m\\vec{a}$. If a symbol is genuinely unreadable, use [unclear symbol] instead of guessing.
- Preserve tables faithfully in the question text (Markdown table is acceptable). If a question includes or refers to a diagram, chart, map, graph, or figure, set hasDiagram true, diagrams null, and the correct 1-based pageNo; the teacher will crop it in Review.
- Extract all pages. Do not summarize question text. Set totalQuestions to the number of items returned, durationMinutes to the printed allowed time in minutes (or 180 only if absent), and totalMarks to the printed maximum marks if available. Use the filename as title only if no title is printed. Return JSON only, no markdown.`

  try {
    const body = JSON.stringify({
      contents: [{ role: "user", parts: [
        { text: prompt },
        { inlineData: { mimeType: "application/pdf", data: pdf.toString("base64") } },
      ] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 24576, responseMimeType: "application/json" },
    })
    let lastStatus = 502
    let lastDetail = "Gemini could not process this PDF."
    let sawCapacityError = false
    const deadline = Date.now() + 52_000
    for (const model of MODELS) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const remaining = deadline - Date.now()
        if (remaining < 1_000) break
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), Math.min(18_000, remaining - 500))
        let response: Response
        try {
          response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body,
          })
        } catch (error) {
          clearTimeout(timeout)
          lastStatus = 502
          lastDetail = error instanceof Error && /abort/i.test(error.message)
            ? "Gemini request timed out."
            : error instanceof Error ? error.message.slice(0, 350) : String(error).slice(0, 350)
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 900))
            continue
          }
          break
        }
        clearTimeout(timeout)
        if (response.ok) {
          const result = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
          const content = result.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim()
          if (content) return { status: 200, json: { content, model } }
          lastStatus = 502
          lastDetail = "Gemini returned no paper data. Try a smaller or clearer PDF."
          break
        }
        const detail = (await response.text()).slice(0, 450)
        if (response.status === 503) sawCapacityError = true
        lastStatus = response.status
        lastDetail = detail || `Gemini returned HTTP ${response.status}.`
        const retryable = [429, 500, 502, 503, 504].includes(response.status)
        const modelUnavailable = response.status === 404
        if (retryable && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, response.status === 429 ? 1500 : 900))
          continue
        }
        if (!retryable && !modelUnavailable) {
          return { status: response.status >= 400 && response.status < 500 ? response.status : 502, json: { error: `Gemini extraction failed: ${detail}` } }
        }
        break
      }
    }
    if (Date.now() >= deadline) lastDetail = "Gemini fallback attempts exceeded the processing time limit."
    const message = sawCapacityError
      ? "Gemini is busy right now. Its fallback models are also unavailable; please try again shortly."
      : lastStatus === 429
        ? "Gemini is rate-limiting requests. Please wait a little and try again."
        : lastStatus === 404
          ? "The configured Gemini models are unavailable for this API key. Check that Gemini 3.5 Flash-Lite is enabled for this key."
          : `Gemini extraction failed: ${lastDetail}`
    return { status: lastStatus === 429 ? 429 : 502, json: { error: message } }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { status: 502, json: { error: message.slice(0, 400) } }
  }
}

export { MAX_BOARD_PDF_BYTES }
