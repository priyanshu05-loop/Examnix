import { getEnv } from "./core.js"

const MAX_PDF_BYTES = 4.5 * 1024 * 1024
// Keep the configured default first; these Flash-Lite models are fallbacks if
// one model endpoint is temporarily unavailable.
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]

export async function extractPaperFromPdf(pdf: Buffer, fileName: string) {
  if (!pdf.length) return { status: 400, json: { error: "Choose a PDF to upload." } }
  if (pdf.length > MAX_PDF_BYTES) return { status: 413, json: { error: "This upload endpoint accepts PDFs up to 4.5 MB." } }
  const key = getEnv("GEMINI_API_KEY")
  if (!key) return { status: 401, json: { error: "Gemini is not configured. Set GEMINI_API_KEY on the server." } }
  const safeFileName = fileName.replace(/[\\/\u0000-\u001f]/g, " ").slice(0, 140)

  const prompt = `Read this complete exam paper PDF (source filename: ${safeFileName}) and return exactly one valid JSON object matching this shape:
{"meta":{"title":string,"exam":string|null,"language":string|null,"durationMinutes":number,"totalQuestions":number,"totalMarks":number|null,"instructions":string|null,"createdAt":string},"sections":[{"id":string,"name":string,"subject":string|null,"description":string|null}],"questions":[{"id":string,"number":number,"subject":string|null,"section":string|null,"topic":string|null,"type":"mcq"|"msq"|"nat"|"true-false"|"fill-blank"|"match"|"assertion-reason"|"passage"|"essay","text":string,"options":string[]|null,"answer":string,"answers":string[]|null,"marks":number,"negativeMarks":number,"hasDiagram":boolean,"diagrams":null,"difficulty":null,"pageNo":number|null}]}
Extraction rules:
- Preserve the paper's printed title, language, all general instructions, section names (including Section I/II or A/B), question labels, subpart labels, optional-attempt rules (e.g. “Attempt any SIX”), mark allocations, and reading order. Do not rewrite or omit these terms.
- Represent each separately answerable numbered question/subpart as one question item, with a unique sequential numeric number. Keep its original printed label at the start of text (for example Q.1(i)), and set section to the printed section name. Put section headings and attempt rules only in sections[].description, never copy them into question text. Put paper-wide instructions in meta.instructions.
- Choose mcq only when printed options are provided; essay for written/descriptive answers, including math proof/working questions; match for matching; fill-blank for fill-ins. Do not invent answer keys. Set answer to an empty string unless a correct answer is explicitly printed. For mcq answers use 1-based option index. Options are null if none.
- MATHEMATICS AND PHYSICS ACCURACY: inspect every symbol, exponent, subscript, sign, integral limit, fraction, root, vector, Greek letter, unit, and relation directly from the PDF. Do not solve, simplify, or silently correct the question. Transcribe formulas as valid KaTeX LaTeX, not pseudo-LaTeX or plain Unicode math. Wrap every inline formula in $...$ and display formulas in $$...$$. Never output forms like ∫_{0}^{2}, sqrt(x), x2, or raw ^/_ markup outside math delimiters. Use forms such as $\\int_{0}^{2} e^x\\,\\mathrm{d}x$, $\\sqrt{1+\\sin 2x}$, $\\frac{a}{b}$, $x^{2}$, $a_{n}$, $\\begin{bmatrix}1&2\\\\3&4\\end{bmatrix}$, $\\vec{F}=m\\vec{a}$, and $9.8\\,\\mathrm{m\\,s^{-2}}$. Preserve exact values and signs. If a symbol is genuinely unreadable, use [unclear symbol] instead of guessing.
- Preserve tables faithfully. If a question includes or refers to a diagram, chart, map, graph, or figure, set hasDiagram true, diagrams null, and the correct 1-based pageNo; the user will crop it in Review.
- Extract all pages. Do not summarize question text. Preserve question grouping and all mark values. If a section contains a table, represent it faithfully in the question text (Markdown table is acceptable).
- Set totalQuestions to the number of question items returned, durationMinutes to the printed duration (or 180 only if absent), and totalMarks to the printed total if available. Use the provided filename as title only if no title is printed. Return JSON only, no markdown.`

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
      // One short retry for capacity or network errors, followed by model fallback.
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

export { MAX_PDF_BYTES }
