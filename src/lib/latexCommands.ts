// LaTeX/KaTeX command names whose first letter collides with a JSON escape (\b \f \n \r \t).
// When an LLM writes "\theta" (single backslash) inside a JSON string, JSON.parse would turn it
// into TAB + "heta". These names let the parser tell LaTeX apart from real JSON escapes.

const B = "bar barwedge backepsilon backprime backsim backsimeq backslash bcancel because begin beta beth between bf bfseries big bigcap bigcirc bigcup bigg biggl biggr bigl bigm bigodot bigoplus bigotimes bigr bigsqcup bigstar bigtriangledown bigtriangleup biguplus bigvee bigwedge binom blacklozenge blacksquare blacktriangle blacktriangledown blacktriangleleft blacktriangleright bm bmod bold boldsymbol bot bowtie boxdot boxed boxminus boxplus boxtimes brace brack breve bullet bumpeq buildrel"
const F = "fallingdotseq fbox fcolorbox flat footnotesize forall frac frak frown"
const N = "nabla natural ncong ne nearrow neg negmedspace negthickspace negthinspace neq newline nexists ngeq ngeqq ngeqslant ngtr ni nleftarrow nleftrightarrow nleq nleqq nleqslant nless nmid nobreak nolimits normalsize not notin notni nparallel nprec npreceq nrightarrow nshortmid nshortparallel nsim nsubseteq nsucc nsucceq nsupseteq ntriangleleft ntrianglelefteq ntriangleright ntrianglerighteq nu nvDash nVdash nvdash nwarrow"
const R = "raisebox rangle rbrace rbrack rceil ref restriction rfloor rgroup rhd rho right rightarrow rightarrowtail rightharpoondown rightharpoonup rightleftarrows rightleftharpoons rightrightarrows rightsquigarrow rightthreetimes risingdotseq rlap rm rmoustache rq rrbracket rtimes rVert rvert"
const T = "tag tan tanh tau tbinom text textbf textcolor textit textnormal textrm textsf textstyle texttt tfrac tg th therefore theta thetasym thickapprox thicksim thinspace tilde times tiny to top triangle triangledown triangleleft trianglelefteq triangleq triangleright trianglerighteq tt twoheadleftarrow twoheadrightarrow"

export const JSON_ESCAPE_LATEX_COMMANDS: ReadonlySet<string> = new Set(
  [B, F, N, R, T].join(" ").split(" "),
)

/** Control char that JSON.parse produced from "\<letter>" → that letter. */
const CONTROL_TO_LETTER: Record<string, string> = { "\b": "b", "\f": "f", "\r": "r", "\t": "t" }

/**
 * Safety net for text that was already JSON-decoded with single-backslash LaTeX:
 * TAB+"heta" → "\theta", FORMFEED+"rac" → "\frac", BACKSPACE+"eta" → "\beta".
 * Newlines are left alone (too ambiguous with real line breaks).
 */
export function restoreMangledLatex(text: string): string {
  if (!text || !/[\b\f\r\t]/.test(text)) return text
  return text.replace(/[\b\f\r\t]([A-Za-z]*)/g, (match, rest: string) => {
    const letter = CONTROL_TO_LETTER[match[0]]
    const command = letter + rest
    if (JSON_ESCAPE_LATEX_COMMANDS.has(command)) return `\\${command}`
    // \b and \f never appear as real characters in question text — always LaTeX.
    if ((letter === "b" || letter === "f") && rest.length > 0) return `\\${command}`
    return match
  })
}
