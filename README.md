# Examnix PDF2CBT

**Examnix** turns question-paper PDFs into browser-based computer-based tests. Upload or extract a paper, edit it in a visual review workspace, run a timed CBT, and get a detailed result report.

Live demo: https://rankify-pdf2cbt.vercel.app/

![Examnix dashboard](dsh-dashboard.png)


## What Examnix does

- Extracts text PDFs directly in the browser.
- Uses Mistral OCR or an OpenAI-compatible AI provider for scanned or complex PDFs.
- Accepts pasted `UniversalPaper` JSON, repaired JSON, JSON arrays, and JSON from code fences or nearby prose.
- Supports MCQ, MSQ, NAT, true/false, fill-in-the-blank, matching, assertion/reason, passage, and essay questions.
- Preserves LaTeX math for rendering with KaTeX.
- Provides a review workspace for editing questions, options, answers, marks, subjects, topics, and diagrams.
- Includes a PDF.js-based diagram cropper for attaching figures to individual questions.
- Runs timed or practice-mode tests with configurable durations, keyboard-friendly controls, font scaling, and submission safeguards.
- Generates scorecards with grade, accuracy, subject/type analysis, answer verdicts, time spent, and bookmarks.
- Produces Examnix Mentor revision guidance for incorrect or unattempted questions.
- Exports complete reports or mistakes-only reports to PDF.
- Shares private individual tests and centrally managed institute exams through Vercel Blob.
- Supports institute owners, admins, exam conductors, and read-only viewers with email verification.
- Includes code-authenticated student and teacher portals for published results and class study materials.
- Includes an institute-scoped Maharashtra State Board question bank and paper generator at `/question-bank`.
- Collects student attempts centrally, grades them on the server, and maintains institute and student history.
- Exports exam, subject, batch, institute, and student reports to Excel workbooks.
- Works in English, Hindi, and Hinglish, with no account required.
- Keeps the original local CBT workflow using IndexedDB and `localStorage`; centralized exams use MongoDB.

## Core workflow

1. Open `/extract`.
2. Upload a PDF, paste JSON, or fetch JSON from a URL.
3. Select an extraction method:
   - **Gemini GEM / paste JSON**: [Open the Gemini Gem](https://gemini.google.com/app?usp=sharing), then paste the resulting JSON.
   - **AI Agent**: let a configured provider extract and structure the PDF.
4. Open `/review` and verify questions, answers, marking, and diagrams.
5. Save the paper and start `/test`.
6. Submit the test to open `/results`.
7. Download the full report or mistakes-only revision PDF.

For centralized institute exams, create an institute account from `/platform/sign-in`, add student profiles in `/institute`, then publish a central exam from `/review`. Students use the unique exam URL and the private student access code issued by the institute. Their submitted results are graded by the server, stored centrally, and can be viewed in the institute dashboard or at `/student/history`.

The simplest local workflow is the paste-JSON flow. It does not require an application API key.

## PDF extraction

### Paste JSON

Paste JSON produced by a Gemini GEM or any compatible assistant into `/extract`.

```json
{
  "meta": {
    "title": "Sample Physics Test",
    "exam": "Custom Test",
    "language": "en",
    "durationMinutes": 60,
    "totalQuestions": 1,
    "totalMarks": 4,
    "instructions": null,
    "createdAt": "2026-11-28T00:00:00.000Z"
  },
  "sections": [],
  "questions": [
    {
      "id": "q-1",
      "number": 1,
      "subject": "Physics",
      "section": null,
      "topic": "Mechanics",
      "type": "mcq",
      "text": "The SI unit of force is $N$.",
      "options": ["(A) Joule", "(B) Newton", "(C) Watt", "(D) Pascal"],
      "answer": "2",
      "answers": null,
      "marks": 4,
      "negativeMarks": 1,
      "hasDiagram": false,
      "diagrams": null,
      "difficulty": null
    }
  ]
}
```

The parser accepts a full `UniversalPaper`, a minimal `{ "questions": [] }` object, or a raw question array. It also repairs some malformed JSON, strips common code fences, normalizes text, and fills default question fields.

Extraction prompt and schema guidance:

- [`AGENT.md`](AGENT.md) - extraction prompt and answer encoding rules
- [`src/types/schema.json`](src/types/schema.json) - JSON schema
- [`src/lib/validate.ts`](src/lib/validate.ts) - validation rules
- [`src/lib/normalize.ts`](src/lib/normalize.ts) - text and LaTeX normalization

### AI Agent

The built-in AI Agent supports text extraction, OCR, provider fallback, private BYOK providers, and server-side environment keys.

- Text PDFs are processed with `pdfjs-dist`.
- Scanned PDFs can use Mistral OCR.
- Providers can be selected from `/extract` → **AI Agent** → settings.
- Preconfigured providers are listed in [`src/config/providers.yaml`](src/config/providers.yaml).
- Users can add custom OpenAI-compatible providers in the browser.
- Private provider keys can be stored in browser `localStorage`; server deployments can instead keep keys in environment variables.

## Review workspace

`/review` is where the extracted paper becomes an exam:

- Search and navigate questions
- Edit stems and options
- Add, remove, or reorder questions
- Set subject, topic, section, chapter, difficulty, marks, and negative marks
- Mark correct MCQ/true-false answers and MSQ answer sets
- Render and inspect LaTeX
- Open the uploaded PDF and crop diagrams to a specific question
- Run validation before starting
- Export blank, student, or teacher versions
- Create a private student link using the existing individual share flow, or publish a centrally managed institute exam

The review data and uploaded PDF are kept locally in IndexedDB. Changes are auto-saved to IndexedDB and `localStorage`. Central publishing requires a verified conductor account and stores the answer-key paper in private Vercel Blob storage.

## Test experience

`/test` supports:

- Preset and custom duration
- Practice mode without a running timer
- Standard CBT navigation: answered, not answered, marked, and marked-for-review
- Fullscreen mode
- Adjustable question font sizes
- MCQ, MSQ, NAT, matching, fill-in-the-blank, true/false, passage, and essay interactions
- Warning and automatic submission for repeated fullscreen/window violations
- Candidate name, standard, and roll number fields for shared exams
- Institute student access-code validation for centralized exams
- Server autosave, attempt resume, and server-side scoring for centralized exams

## Results and revision

The result report includes:

- Score and maximum marks
- Grade and accuracy
- Correct, incorrect, and unattempted totals
- Subject-wise and question-type analysis
- Candidate and timing details
- Per-question verdict and the student's selected answer
- Correct answers and available options
- Bookmarks and time spent
- Examnix Mentor guided revision for wrong or skipped questions

PDF exports are generated from the report in the browser:

- **Full report**: result summary and all questions
- **Mistakes-only**: incorrect/unattempted questions, options, selected and correct answers, diagrams, and available revision

## Sharing with students

The existing individual share flow in `/review` can publish a paper to Vercel Blob and create an unlisted `/give-exam?paper=<id>` link. This legacy flow retains its browser-based result behavior.

Required server-side configuration:

```env
BLOB_READ_WRITE_TOKEN=
EXAM_SHARE_TOKEN=
```

Student papers are stored privately in Vercel Blob.

## Central institute platform

The centralized platform adds institute membership, role-based management, persistent exam history, student profiles, server-scored attempts, and Excel exports without replacing the existing local workflow.

### Setup

Configure these server-only environment variables for local development and deployment:

```env
DATABASE_URL=mongodb+srv://<user>:<password>@<cluster>/<database>?retryWrites=true&w=majority
AUTH_SECRET=<at-least-32-random-characters>
BREVO_API_KEY=<brevo-api-key>
AUTH_FROM_EMAIL=Examnix <verified-sender@example.com>
BLOB_READ_WRITE_TOKEN=<vercel-blob-token>
PUBLIC_APP_URL=https://your-deployed-examnix-domain.example
```

`PUBLIC_APP_URL` is the public base URL used for emailed invitations. Set it to the deployed ExamNix URL for production so invitees are not sent to a local development address. In local development, the request origin is used; local invitation links use HTTP.

For verification codes and institute invitations, create a Brevo API key and verify the sender address in Brevo before sending. Set `AUTH_FROM_EMAIL` to the verified address, optionally with a display name such as `Examnix <verified-sender@example.com>`.

Use a MongoDB replica set (MongoDB Atlas is suitable); Prisma transactions used by the platform require replica-set transaction support. The MongoDB schema is managed with Prisma `db push`, not SQL migration files:

```bash
pnpm db:generate
pnpm db:push
pnpm dev
```

Run `db:push` against the intended database before deploying. It creates/updates the Prisma-managed collections and indexes; review schema changes carefully before applying them to production. Never point a local development setup at production data.

### How it works

- Owners register and verify their email with a one-time code. Brevo sends verification and invitation emails.
- Institute roles are `OWNER`, `ADMIN`, `CONDUCTOR`, and `VIEWER`; API requests enforce membership and exam ownership on the server.
- Owners/admins create institute student profiles, assign their subjects, and distribute each generated access code privately. If a student loses a code, an owner/admin can generate a replacement; the old code stops working. Deleting a student profile preserves past exam attempts and results but detaches them from that profile.
- Verified conductors publish exams from `/review`. Exam links contain unique opaque tokens; papers are stored privately in Vercel Blob and student responses are checked against the institute profile.
- Attempts and server-calculated scores are stored in MongoDB. Students can view their submitted history at `/student/history`; authorized institute users can view exam results and student histories at `/institute`.
- Students can also sign in at `/student/portal` using their institute-issued code. The portal uses an HTTP-only session cookie; codes are stored as hashes, expire after one year when generated, and can be regenerated or revoked by an institute admin. The existing `/student/history` code-entry flow remains available. Student results, test history, and notes are cursor-paginated; note visibility respects the student's institute, class, subject assignments, academic year, batch, and publication status.
- Institute owners/admins invite teachers through the existing verified membership flow using the `CONDUCTOR` role, then assign standards, subjects, and optional batches from `/institute`. Teachers manage private PDF notes at `/teacher`; PDF uploads support up to 3.5 MB via a bounded raw-file endpoint, and student file access is checked against the student's institute, class, academic year, batch, and published status.
- Student and teacher portal records extend the existing MongoDB/Prisma schema. Apply additive schema updates with `pnpm db:generate` and `pnpm db:push` after reviewing the schema against the intended database. These commands do not reset or truncate existing collections.
- Excel exports include result rows, exam summaries, and subject analytics. Available reports cover an exam, subject, batch, institute history, or one student.

Centralized platform setup requires a configured MongoDB replica set, Brevo sender/API key, `AUTH_SECRET`, and Vercel Blob token. Without these services, the original local extraction and CBT workflow remains available, but centralized authentication, publishing, and result collection will not work.

## Maharashtra Board Question Bank

The institute-only Question Bank adds a structured SSC/HSC database, question review and approval, filters/search, manual and automatic paper assembly, and saved paper snapshots. PDF extraction calls the existing PDF.js/OCR and AI extraction helpers rather than introducing a separate extraction engine. Question-bank endpoints are served through the existing authenticated `/api/platform` dispatcher and enforce institute membership and role checks.

| Page | Route |
| --- | --- |
| Dashboard | `/question-bank` |
| Upload and review extracted questions | `/question-bank/upload` |
| Browse and filter questions | `/question-bank/questions` |
| Edit a question | `/question-bank/questions/:id` |
| Manual or automatic generator | `/question-bank/generator` |
| Generated paper history and print exports | `/question-bank/generated-papers` |

The Prisma schema now includes board/class/subject/chapter/topic taxonomy, institute-scoped questions and source records, media records, and generated-paper question snapshots. On an existing MongoDB replica set, review the schema and apply the added collections/indexes with `pnpm db:push` against the intended database before deployment. Back up production data and never point a local development environment at production.

## Routes

| Page | Route | Purpose |
| --- | --- | --- |
| Home | `/` | Product overview |
| Extract | `/extract` | Upload PDFs, paste/fetch JSON, or run AI extraction |
| Review | `/review` | Edit questions and crop diagrams |
| Test | `/test` | Run a CBT or practice test |
| Shared test | `/give-exam?paper=<id>` | Open a private shared paper |
| Results | `/results` | View local result reports |
| Shared results | `/shared-results` | View a shared-test result |
| Central exam | `/give-exam?exam=<token>` | Register and attempt an institute exam |
| Institute sign-in | `/platform/sign-in` | Verify email or create/join an institute |
| Institute workspace | `/institute` | Manage exam history, students, results, and exports |
| Question Bank | `/question-bank` | Maharashtra Board question bank and paper generator |
| Question paper upload | `/question-bank/upload` | Extract and review board-paper questions |
| All questions | `/question-bank/questions` | Search, filter, approve, and edit questions |
| Question editor | `/question-bank/questions/:id` | Edit question content and verification status |
| Paper generator | `/question-bank/generator` | Build manual or automatic question papers |
| Generated papers | `/question-bank/generated-papers` | Preview, duplicate, delete, and print saved papers |
| Student results | `/student/history` | View submitted results with the private student code |
| About | `/about` | Project information |
| Privacy | `/privacy` | Storage, provider, and analytics disclosure |

## Local setup

### Requirements

- Node.js 20 or newer
- pnpm 9 or newer

### Install and run

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

Open http://localhost:5173.

The paste-JSON workflow requires no environment variables. Optional AI, OCR, sharing, feedback, and analytics features use server-side variables.

### Commands

```bash
pnpm dev
pnpm build
pnpm preview
```

`pnpm build` runs `vue-tsc` and creates the production build in `dist/`.

## Environment variables

Copy `.env.example` to `.env.local` for local development.

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Google Gemini provider |
| `MISTRAL_API_KEY` | Mistral provider and OCR |
| `GROQ_API_KEY` | Groq provider |
| `NVIDIA_API_KEY` | NVIDIA NIM provider |
| `POOLSIDE_API_KEY` | Poolside provider |
| `AGNES_API_KEY` | Agnes provider |
| `ATRIA_API_KEY` | InternLM/Atria provider |
| `OPENCODE_CUSTOM_API_KEY` | OpenCode Zen provider |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob for private shared exams |
| `EXAM_SHARE_TOKEN` | Creator-only token for publishing shared exams |
| `DATABASE_URL` | MongoDB replica-set connection string for Prisma |
| `AUTH_SECRET` | Secret used for verification-code hashing and signed attempt tokens (32+ characters) |
| `BREVO_API_KEY` | Brevo API key for email verification codes and invitations |
| `AUTH_FROM_EMAIL` | Verified sender address for platform emails |
| `FEEDBACK_WEBHOOK_URL` | Discord or generic webhook feedback destination |
| `FEEDBACK_TELEGRAM_BOT_TOKEN` | Telegram feedback bot token |
| `FEEDBACK_TELEGRAM_CHAT_ID` | Telegram feedback chat ID |
| `VITE_GTM_ID` | Optional Google Tag Manager container |

Never commit real keys or tokens. Server-only variables must not use a `VITE_` prefix.

## Deployment

Examnix is configured for Vercel.

- Framework: Vite
- Install command: `pnpm install`
- Build command: `pnpm build`
- Output directory: `dist`

For the serverless API routes and private sharing, add the relevant environment variables in Vercel Project Settings.

```bash
pnpm install --global vercel
vercel dev
```

A static build can be produced with `pnpm build`; AI, OCR, feedback forwarding, and sharing APIs require serverless/Vercel configuration.

## Project structure

```text
api/                 Vercel serverless endpoints
server/              Shared server-side storage and provider helpers
src/
  components/        Reusable Vue UI and diagram cropper
  config/            Preconfigured AI provider definitions
  lib/               PDF, OCR, parsing, validation, database, and AI logic
  pages/             Application routes
  router/            Vue Router configuration
  types/             UniversalPaper types and JSON schema
public/              Images, fonts, audio, PWA assets, and static metadata
```

## Privacy

The paste-JSON workflow stays local: Examnix does not upload the PDF or pasted JSON.

- Local papers, PDFs, and results use IndexedDB and `localStorage`.
- BYOK provider keys are browser-local unless the user chooses a server-configured provider.
- Shared and centralized exam papers are stored in the configured private Vercel Blob store.
- Central institute records, student profiles, submitted answers, and scores are stored in the configured MongoDB database.
- Student access codes are private bearer credentials for viewing that student's history; institutes must distribute and handle them securely.
- Verification and invitation emails are sent by Brevo when centralized authentication is enabled.
- Provider and OCR requests go to the selected provider through the app or server proxy.
- Optional Vercel Analytics, YouTube embeds, feedback forwarding, and GTM follow the disclosures on `/privacy`.

## Development notes

Before submitting changes, run:

```bash
pnpm exec vue-tsc -b --noEmit
pnpm build
```

Keep changes consistent across:

- [`src/types`](src/types) and [`src/lib/validate.ts`](src/lib/validate.ts)
- [`src/lib/parse.ts`](src/lib/parse.ts) and [`src/lib/normalize.ts`](src/lib/normalize.ts)
- [`AGENT.md`](AGENT.md) for extraction and answer format
- [`src/config/providers.yaml`](src/config/providers.yaml) for provider definitions
- [`DESIGN.md`](DESIGN.md) for the notebook-inspired UI

## Contributing

Contributions are welcome:

- [Open an issue](https://github.com/namandhakad712/Rankify-PDF2CBT/issues)
- [Create a pull request](https://github.com/namandhakad712/Rankify-PDF2CBT/pulls)

Please keep changes focused and include test or build steps for any behavioral change.

## License

Examnix is licensed under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0).

It is free for personal, educational, research, and nonprofit use. Commercial use requires separate permission.
