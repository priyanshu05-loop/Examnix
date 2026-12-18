# Priza — remaining work (handoff)

Done already: Groq lessons now stream (JSON asked for in the prompt, `src/app/api/lesson/route.ts`, `jsonMode` in
`src/lib/server/models.ts`); free Indian browser voice is the default (`pickVoice` in `src/lib/voice.ts`,
`savedVoice()` in `src/lib/player.ts`, "Indian voice / HD voice" menu in `player-controls.tsx`).

Facts measured (Dec 2026): Groq free tier = 8,000 tokens/min ≈ 1 lesson/min (extra lessons fall back to slow Gemini).
Groq with medium reasoning: first text ~12 s, done ~17 s. Gemini free TTS = 10 clips/day/model (a lesson needs ~12).

## 1. HD voice (Gemini TTS) — `src/app/api/tts/route.ts`
- Pass `instructions: "Speak warmly like a friendly young Indian teacher, in a natural Indian English accent"` and
  `language: "en"` to `generateSpeech` (supported by @ai-sdk/google speech).
- On 429 from `gemini-3.8-flash-lite-tts`, retry with `gemini-3.8-flash-tts` (doubles free clips to ~20/day).
- Add `accent-v1` to the audio cache key (`setVoiceModelId` / `audioKey` in `src/lib/voice.ts`).
- `src/lib/export-video.ts`: video export needs HD audio. If `/api/tts` fails (quota), export a silent video with
  captions using `estimateDuration` (`src/lib/timeline.ts`) and tell the user "HD voice limit reached today".

## 2. Hinglish toggle (default Hinglish)
- `src/lib/schema.ts` `lessonRequestSchema`: `language: z.enum(["english","hinglish"]).default("hinglish")`; same in
  `src/app/api/chat/route.ts` `bodySchema`.
- `src/lib/prompts.ts`: LANGUAGE block for lesson / follow-up / chat prompts. Hinglish = natural Roman-script Hinglish
  narration ("Dekho, jab speed constant rehti hai…"), technical/exam terms in English, BOARD TEXT/LABELS/FORMULAS IN
  ENGLISH, cues still copied exactly from narration.
- UI: English/Hinglish toggle beside `level-slider.tsx` in `prompt-box.tsx`, saved in localStorage `priza:language`,
  passed through `tutor-app.tsx` → `streamClip` and chat requests (same way `level` is passed).

## 3. Neat board font (Kalam)
- `src/app/layout.tsx`: replace `Caveat` with `Kalam` (weights 400/700, subsets latin + devanagari), keep the
  `--font-caveat` variable name so `.font-hand`, `whiteboard.tsx` and `export-video.ts` keep working.
- `src/components/whiteboard/shapes.ts`: replace the fixed `CHAR_W = 0.46` with real width via an offscreen canvas
  `measureText` (fallback ~0.52 for Kalam); use it in `wrapText` and text bboxes.

## 4. Automatic overlap fixer
- New `src/components/whiteboard/layout.ts` `resolveBoard(elements)`: pure + deterministic, process elements in order
  against earlier ones only (stable while streaming). Bboxes from `shapeOf(el, lookup).bbox` + 12px gap.
  Move text/note/icon/sketch/rect/circle/ellipse/bars/axes to the nearest free spot (offsets in 20px steps, inside
  x 40–960, y 40–570; shrink text one size if none). Don't move arrows/lines/curves/braces; shift any endpoint that sat
  in a moved element's old bbox by the same delta. Highlights follow their target.
- Apply once per board where both the live board and video export read elements (find the shared choke point).
- Tests in `layout.test.ts` (separates overlaps, keeps arrows attached, stays inside board, prefix-stable).

## Optional speed
- `GROQ_REASONING=low` gives first text in ~1–3 s but lessons come out shorter than the prompt asks; could compensate
  by strengthening the length rules in `src/lib/prompts.ts`.

Run in `priza/`: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
