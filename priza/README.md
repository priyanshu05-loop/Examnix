# Priza — Examnix AI video tutor

Created by [Priyanshu](https://github.com/priyanshu05-loop) · Part of [Examnix](https://github.com/priyanshu05-loop/Examnix) · [MIT licensed](LICENSE)

Priza teaches any topic in about two minutes: she talks you through it out loud while drawing on a hand-drawn whiteboard,
answers follow-up questions, quizzes you, and lets you download every lesson as a video.

- **Served inside Examnix at `/priza`** (Next.js app with `basePath: "/priza"`).
- **AI (fastest first):** Groq `openai/gpt-oss-120b` (free tier, ~10–20 s per lesson) writes text lessons and chat replies; Google Gemini `gemini-3.8-flash` → `gemini-3.5-flash` is the automatic fallback and handles photo/PDF attachments. Narration is Gemini `gemini-3.8-flash-lite-tts` (female voice "Kore"). Gemini uses the same `GEMINI_API_KEY` as Examnix.
- **Lifetime access:** anyone signed into Examnix (student portal, teacher or institute account) gets unlimited lessons, follow-ups, voice and video downloads. Guests get a small free allowance per day.
- **Deep link:** `/priza?topic=<text>` starts a lesson straight away (used by "Explain with Priza" on the Examnix results page).

## Run locally

From the Examnix repo root:

```bash
pnpm install
npm --prefix priza install
cp priza/.env.example priza/.env.local   # set GEMINI_API_KEY
pnpm dev:all                             # Examnix :5173 + Priza :3001
```

Open http://localhost:5173/priza — Vite proxies `/priza` to Priza on port 3001.
Without `GEMINI_API_KEY` Priza runs in sample mode with a pre-written lesson.

Inside `priza/`: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.

## Environment variables (`priza/.env.local`)

| Variable | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Free key from https://console.groq.com/keys. Makes lessons several times faster. Empty = Gemini writes everything. |
| `GEMINI_API_KEY` | Google Gemini API key (same as Examnix): voice, attachments and fallback. With neither key = sample mode. |
| `EXAMNIX_ORIGIN` | Examnix site origin, used to check sign-in for lifetime access. **Required in production.** Dev default `http://localhost:5173`. |
| `USAGE_SECRET` | Long random string that signs the guest usage cookie. |
| `FREE_PROMPTS` / `FREE_PER_IP_DAY` | Guest prompts per day per browser / per network (default 3 in `.env.example`). |
| `GROQ_LESSON_MODEL`, `GROQ_REASONING`, `LESSON_MODEL`, `LESSON_FALLBACK_MODEL`, `LESSON_REASONING`, `TTS_MODEL`, `TTS_VOICE` | Optional model / voice overrides. |
| `MOCK_AI=1` | Force sample mode. |

## How lifetime access works

Priza is served on the same domain as Examnix, so the browser sends Examnix's `examnix_session` / `examnix_student`
cookies with every Priza request. `src/lib/server/examnix-auth.ts` forwards only those two cookies to
`${EXAMNIX_ORIGIN}/api/platform/me` and `/api/platform/student/me`; a 200 means the visitor is a member and every daily
limit is skipped (a short burst rate limit still applies). Answers are cached for 5 minutes.

## Deploy (Vercel)

1. Create a second Vercel project from this repo with **Root Directory `priza`**.
2. Set `GROQ_API_KEY`, `GEMINI_API_KEY`, `EXAMNIX_ORIGIN` (your Examnix domain) and `USAGE_SECRET`.
3. The Examnix root `vercel.json` rewrites `/priza` to that project (currently `https://examnix-priza.vercel.app`); update it if the domain changes.

## License

[MIT](LICENSE) © 2026 Priyanshu. Based on [ai-whiteboard-tutor](https://github.com/NEER4J/ai-whiteboard-tutor) by Neeraj Sharma (MIT).
