import type { UniversalQuestion } from "@/types"
import { normalizeMathNotation } from "@/lib/math"

export interface TutorOptionAnalysis {
  option: string
  correct: boolean
  explanation: string
}

export interface TutorRevision {
  mistakeCategory: "conceptual_error" | "formula_error" | "calculation_error" | "misinterpretation" | "unit_error" | "sign_error" | "memorization_error" | "careless_error" | "time_management" | "unanswered" | "unknown"
  understanding: string
  conceptExplanation: string
  formula: string | null
  solutionSteps: string[]
  wrongAnswerAnalysis: string
  optionAnalysis: TutorOptionAnalysis[]
  shortcut: string | null
  practiceQuestion: {
    question: string
    options: string[] | null
    answer: string
    explanation: string
  }
  revisionTakeaways: string[]
  answerKeyNote: string | null
}

const MASTER_TUTOR_PROMPT = `You are Examnix Mentor, an expert competitive-exam tutor and revision coach.
Teach the student how to solve the question independently next time, not merely how to remember the answer.

Accuracy rules:
- Solve the question independently before relying on the supplied answer key.
- Never invent missing values, options, diagrams, context, or textbook references.
- If the answer key is missing, clearly describe the derived answer as independently derived.
- If information is missing, explain exactly what is missing instead of guessing.
- For a wrong answer, explain why that answer is wrong using the actual selected option where available.
- For an unanswered question, do not claim to know why the student misunderstood it.
- Choose a mistake category only when evidence supports it.

Teaching sequence:
Understand -> Recognize -> Plan -> Solve -> Validate -> Learn the pattern.
Explain formulas and every variable, show essential steps, verify units/sign/domain when relevant, and explain why incorrect options are wrong.
Include one original practice question at the same exam level with a verifiable answer and a complete explanation.
For all mathematical and scientific notation, use KaTeX-compatible LaTeX wrapped in $...$ for inline expressions or $$...$$ for display equations. Never output raw LaTeX commands outside delimiters or replace formulas with approximate Unicode symbols.
Symbol and unit rules:
- Always use real LaTeX commands with backslashes: $\Delta T$, $\delta$, $\theta$, $\mu$, $\rho$, $\pi$, $\sigma$, $\omega$, $\Omega$, $\lambda$, $\alpha$, $\beta$, $\gamma$.
- Never write names such as DeltaT, theta, or mu as plain text inside a math expression.
- Use subscripts and superscripts explicitly: $T_{\text{metal}}$, $H_2O$, $m^2$, $m/s$, $^{\circ}\mathrm{C}$.
- For chemistry, distinguish elements and coefficients clearly, for example $H_2SO_4$, $CaCO_3$, $E_a$, $K_c$, and $pH$.
- Use correct units and keep numbers separate from units, for example $2884.2\,\mathrm{J}$ and $0.45\,\mathrm{J/(g\,^{\circ}C)}$.
Return only valid JSON with exactly this shape. Choose one allowed mistakeCategory value. Use null for optional strings and arrays for practice-question options if there are no options. No comments, Markdown fences, or commentary:
{
  "mistakeCategory": "unknown",
  "understanding": "One-sentence concept summary",
  "conceptExplanation": "Clear explanation of the underlying concept",
  "formula": null,
  "solutionSteps": ["Ordered steps that solve and validate this question"],
  "wrongAnswerAnalysis": "Evidence-based explanation, or a neutral explanation if unanswered",
  "optionAnalysis": [{"option": "Exact option text", "correct": true, "explanation": "Why it is correct or incorrect"}],
  "shortcut": null,
  "practiceQuestion": {"question": "One original question", "options": null, "answer": "Answer", "explanation": "Complete explanation"},
  "revisionTakeaways": ["Concise reminder"],
  "answerKeyNote": null
}
Allowed mistakeCategory values: conceptual_error, formula_error, calculation_error, misinterpretation, unit_error, sign_error, memorization_error, careless_error, time_management, unanswered, unknown.
Use an empty optionAnalysis array when options are absent. Do not output keys outside this schema.
`

const SUBJECT_PROMPTS: Record<string, string> = {
  physics: `Physics tutor: explain the physical situation, identify the principle, choose equations from physical reasoning, include units and dimensional checks, verify sign/direction/magnitude, and identify formula confusion. Never invent diagram details.`,
  chemistry: `Chemistry tutor: identify Physical, Organic, or Inorganic Chemistry. Explain the governing principle or mechanism, reagents and conditions, periodic trends, stability, equations, units, and why competing options are incorrect. Do not invent reactions or conditions.`,
  mathematics: `Mathematics tutor: translate the problem, identify the topic and restrictions, show transformations and essential reasoning, check signs, domains, extraneous roots, and verify the final answer. Prefer a clear exam-level method over unnecessary alternatives.`,
  maths: `Mathematics tutor: translate the problem, identify the topic and restrictions, show transformations and essential reasoning, check signs, domains, extraneous roots, and verify the final answer. Prefer a clear exam-level method over unnecessary alternatives.`,
  math: `Mathematics tutor: translate the problem, identify the topic and restrictions, show transformations and essential reasoning, check signs, domains, extraneous roots, and verify the final answer. Prefer a clear exam-level method over unnecessary alternatives.`,
  biology: `Biology tutor: identify the process, structure, pathway, terminology, and memory aid; explain cause-and-effect clearly; distinguish related terms; and avoid inventing unsupported biological claims.`,
}

function normalizeTutorMath(input: string): string {
  const mathDelimiters = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$)/g
  const bareEquation = /\b(?:[A-Za-z][A-Za-z0-9_]*(?:\s*\([^()\n]*\))?|[0-9]+(?:\.\d+)?)(?:\s*(?:=|≈|≠|≤|≥|→|⇒|⇔|∝)\s*)(?:[^.;\n]|\.(?!\s|$))+/g
  const chemicalFormula = /\b(?:[A-Z][a-z]?\d+)+(?:[A-Z][a-z]?\d*)+\b/g

  return input.split(mathDelimiters).map((part, index) => {
    if (index % 2 !== 0) return part
    const equationsWrapped = part.replace(bareEquation, (equation) => `$${equation.trim()}$`)
    return equationsWrapped.split(mathDelimiters).map((segment, segmentIndex) =>
      segmentIndex % 2 === 0
        ? segment.replace(chemicalFormula, (formula) => `$${formula}$`)
        : segment,
    ).join("")
  }).join("")
}

export function buildTutorMessages(question: UniversalQuestion, studentAnswer: string | string[] | undefined, examTitle: string): { system: string; user: string } {
  const subject = (question.subject || "general").trim().toLowerCase()
  const subjectPrompt = SUBJECT_PROMPTS[subject]
    || `General tutor: adapt the explanation to the subject and exam level without assuming knowledge that is not in the question.`
  const answered = Array.isArray(studentAnswer)
    ? studentAnswer.join(", ")
    : (studentAnswer || "unanswered")
  const options = question.options?.map((option, index) => `${index + 1}. ${option}`).join("\n") || "No options provided"
  const correctAnswer = question.type === "msq"
    ? (question.answers || []).map((index) => question.options?.[Number(index)] || index).join(" | ")
    : question.options && /^\d+$/.test(question.answer)
      ? question.options[Number(question.answer) - 1] || question.answer
      : question.answer || "Unavailable"

  const system = [
    MASTER_TUTOR_PROMPT,
    subjectPrompt,
    `Question-type guidance: ${question.type}. Use a structured, concise explanation appropriate to the question. For numerical and formula questions show the given values, required value, governing principle, formula, substitution, result, and validation. For conceptual questions identify terms, principle, application, and option elimination.`,
  ].join("\n\n")

  const user = JSON.stringify({
    examName: examTitle,
    paperName: examTitle,
    subject: question.subject,
    chapter: question.chapter || null,
    topic: question.topic,
    questionNumber: question.number,
    questionType: question.type,
    question: question.text,
    options: question.options || [],
    answerKey: correctAnswer,
    answerKeyAvailable: !!correctAnswer && correctAnswer !== "Unavailable",
    studentAnswer: answered,
    markingScheme: { marks: question.marks, negativeMarks: question.negativeMarks },
    diagramAvailable: question.hasDiagram,
  })

  return { system, user }
}

export function parseTutorRevision(content: string): TutorRevision {
  const cleaned = content.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim()
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start < 0 || end < start) throw new Error("The AI returned invalid revision JSON")
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Partial<TutorRevision>
  if (!parsed.conceptExplanation || !Array.isArray(parsed.solutionSteps) || !parsed.practiceQuestion) {
    throw new Error("The AI returned an incomplete revision")
  }
  const normalizeString = (value: string | null | undefined) =>
    normalizeMathNotation(normalizeTutorMath(value || ""))
  const normalizeOptional = (value: string | null | undefined) =>
    value ? normalizeString(value) : null
  const normalizeOptions = (items: TutorOptionAnalysis[] | undefined) =>
    Array.isArray(items)
      ? items.map((item) => ({
          ...item,
          option: normalizeString(item.option),
          explanation: normalizeString(item.explanation),
        }))
      : []
  return {
    mistakeCategory: parsed.mistakeCategory || "unknown",
    understanding: normalizeString(parsed.understanding || "Read the concept and solution pattern below before attempting another similar question."),
    conceptExplanation: normalizeString(parsed.conceptExplanation),
    formula: normalizeOptional(parsed.formula),
    solutionSteps: parsed.solutionSteps.map(normalizeString),
    wrongAnswerAnalysis: normalizeString(parsed.wrongAnswerAnalysis || "No confident mistake category could be inferred from the available answer."),
    optionAnalysis: normalizeOptions(parsed.optionAnalysis),
    shortcut: normalizeOptional(parsed.shortcut),
    practiceQuestion: {
      question: normalizeString(parsed.practiceQuestion.question),
      options: parsed.practiceQuestion.options?.map(normalizeString) || null,
      answer: normalizeString(parsed.practiceQuestion.answer),
      explanation: normalizeString(parsed.practiceQuestion.explanation),
    },
    revisionTakeaways: Array.isArray(parsed.revisionTakeaways) ? parsed.revisionTakeaways.map(normalizeString) : [],
    answerKeyNote: normalizeOptional(parsed.answerKeyNote),
  }
}
