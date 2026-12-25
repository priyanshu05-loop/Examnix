// Imports Boarddeck MCQs into the Examnix question bank (scope "examnix").
//
//   node scripts/import-boarddeck-questions.mjs --dry-run      count only, no database
//   node scripts/import-boarddeck-questions.mjs                import (needs DATABASE_URL)
//
// Boarddeck folder: BOARDDECK_DIR, else ../../examnix-boarddeck/Examnix-board-deck next to this repo.
// Safe to run again: questions already in the bank (same hash) are skipped.
// Only MCQs with a known answer and plain-text maths are taken; solutions are not copied.
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"

const DRY_RUN = process.argv.includes("--dry-run")
const SCOPE = "examnix"
const root = path.resolve(process.env.BOARDDECK_DIR || path.join(import.meta.dirname, "../../../examnix-boarddeck/Examnix-board-deck"))
const dataDir = path.join(root, "data")

// Same rule as questionHash() in server/questionBank.ts.
function questionHash(type, body, options) {
  const norm = (value) => value.toLowerCase().replace(/\s+/g, " ").trim()
  return createHash("sha256").update([type, norm(body), ...options.map(norm)].join("\u0001")).digest("hex")
}

function examFor(file) {
  if (file.startsWith("neet")) return "NEET"
  if (file.startsWith("mhtcet")) return "MHT-CET"
  if (file.startsWith("ssc")) return "SSC Board"
  return "HSC Board"
}

export function chapterTitle(raw) {
  return String(raw || "")
    .replace(/^[IVX]+-\d+\.\s*/, "")
    .replace(/^\d+\.\s*/, "")
    .replace(/\s+Syllabus reduced\b.*$/i, "")
    .replace(/\s+\d{4}\s+\d+\s+questions?\b.*$/i, "")
    .trim()
}

// Questions that only make sense with a picture next to them.
const NEEDS_FIGURE = /\b(given|following|above|below|adjoining|this) (figure|diagram|graph|circuit|image|picture)|\b(figure|diagram|graph|circuit|image|picture) (given|shown|below|above)|\bobserve the (figure|diagram|graph|picture)|\bshown (in the )?(fig|figure|diagram|graph|below|above)|\bin the fig/i

function clean(value) {
  return String(value ?? "").replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim()
}

function rowsFromFile(file) {
  const data = JSON.parse(readFileSync(path.join(dataDir, file), "utf8"))
  if (!data || typeof data.subjects !== "object") return []
  const exam = examFor(file)
  const rows = []
  for (const subject of Object.values(data.subjects)) {
    const subjectName = exam === "NEET" ? clean(subject.title) : clean(data.name || subject.title)
    const chapters = new Map((Array.isArray(subject.meta) ? subject.meta : []).map((chapter) => [chapter.id, chapterTitle(chapter.title)]))
    for (const q of subject.questions || []) {
      if (!q.is_mcq || !Number.isInteger(q.correct_idx) || q.correct_idx < 0) continue
      const options = Array.isArray(q.options) ? q.options.map(clean) : []
      const text = clean(q.prompt_text)
      if (!text || options.length < 2 || options.some((option) => !option) || q.correct_idx >= options.length) continue
      if ([text, ...options].some((part) => part.includes("[math]"))) continue
      if (NEEDS_FIGURE.test(text)) continue // the picture isn't in the data
      const marks = exam === "NEET" ? 4 : Number(q.marks) > 0 ? Number(q.marks) : 1
      rows.push({
        scope: SCOPE,
        source: "BOARDDECK",
        sourceRef: String(q.uid),
        exam,
        subject: subjectName,
        chapter: chapters.get(q.chapter_id) || clean(q.chapter_id) || "General",
        year: q.year ? clean(q.year) : null,
        paperLabel: q.paper_label ? clean(q.paper_label) : null,
        type: "mcq",
        text,
        options,
        answer: String(q.correct_idx + 1),
        answers: [],
        marks,
        negativeMarks: exam === "NEET" ? 1 : 0,
        explanation: null,
        diagrams: [],
        hash: questionHash("mcq", text, options),
      })
    }
  }
  return rows
}

async function main() {
  const files = readdirSync(dataDir).filter((file) => file.endsWith(".json") && file !== "manifest.json").sort()
  const byHash = new Map()
  for (const file of files) for (const row of rowsFromFile(file)) if (!byHash.has(row.hash)) byHash.set(row.hash, row)
  const rows = [...byHash.values()]

  const counts = new Map()
  for (const row of rows) {
    const key = `${row.exam} · ${row.subject}`
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  console.log(`Boarddeck folder: ${root}`)
  for (const [key, count] of [...counts].sort()) console.log(`  ${key.padEnd(40)} ${count}`)
  console.log(`Total importable questions: ${rows.length}`)
  if (DRY_RUN) return

  const prismaPkg = await import("../generated/prisma/index.js")
  const prisma = new (prismaPkg.PrismaClient || prismaPkg.default.PrismaClient)()
  try {
    const existing = new Set((await prisma.bankQuestion.findMany({ where: { scope: SCOPE }, select: { hash: true } })).map((row) => row.hash))
    const fresh = rows.filter((row) => !existing.has(row.hash))
    console.log(`Already in the bank: ${rows.length - fresh.length}. Adding: ${fresh.length}.`)
    for (let i = 0; i < fresh.length; i += 500) {
      await prisma.bankQuestion.createMany({ data: fresh.slice(i, i + 500) })
      process.stdout.write(`  ${Math.min(i + 500, fresh.length)} / ${fresh.length}\r`)
    }
    console.log("\nDone.")
  } finally {
    await prisma.$disconnect()
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("import-boarddeck-questions.mjs")) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
