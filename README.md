# Examnix PDF2CBT

Examnix turns question-paper PDFs into browser-based computer-based tests (CBT). Upload or extract a paper, review and correct the questions, then run a timed test and view the results.

![Examnix dashboard](dsh-dashboard.png)

[![License](https://img.shields.io/badge/license-PolyForm_Noncommercial-555555)](https://polyformproject.org/licenses/noncommercial/1.0.0)
[![Vue](https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs&logoColor=white)](https://vuejs.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)

## What you can do

- Convert text-based and scanned PDFs into structured questions.
- Review, edit, add, delete, and crop diagrams for individual questions.
- Take timed MCQ, MSQ, NAT, matching, fill-in-the-blank, true/false, passage, and essay tests.
- Save progress locally in the browser and view scores, accuracy, and subject-wise results.
- Receive a report card immediately after submission, showing correct, incorrect, and unattempted answers.
- Download a full results report or a mistakes-only PDF with the student's answer and the correct answer.
- Generate subject-aware AI revision guidance for incorrect or unattempted questions.
- Share a paper with students through a private, unlisted link.
- Export question papers and result reports as PDF.

## How it works

1. Open `/extract`.
2. Upload a PDF or paste extracted question JSON.
3. Open `/review` to verify questions, answers, markings, and diagrams.
4. Start the test and answer within the selected time limit.
5. Submit the test to open the report card.
6. Review each question's verdict, your answer, and the correct answer on `/results`.
7. Download the full report or mistakes-only PDF for revision.

For the simplest workflow, use a Gemini GEM or another extraction assistant to produce JSON, then paste it into Examnix. No application API key is required for this path.

## Report card and revision PDF

After a student submits the test, Examnix opens a result report card with:

- Overall score, grade, accuracy, and subject-wise performance.
- A clear correct, incorrect, or unattempted status for every question.
- The student's selected answer alongside the correct answer.
- The complete question text and available options.
- Time spent and other available test analytics.
- Subject-aware AI revision for wrong or skipped questions, when a provider is configured.

The student can then export:

- **Full report PDF:** includes the complete result, scores, subject analysis, and all questions.
- **Mistakes-only PDF:** includes incorrect answers, all options, the student's choice, the correct choice, question diagrams, and generated AI revision guidance when available.

Both PDFs are generated from the report shown in the app and can be saved with the browser's PDF or print option.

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

Open `http://localhost:5173`.

The `.env.local` file is only needed for optional server-side providers, OCR, sharing, feedback, or analytics. The GEM paste workflow can run without it.

### Available commands

```bash
pnpm dev
pnpm build
pnpm preview
```

`pnpm build` runs the Vue/TypeScript check and creates the production build in `dist/`.

## PDF extraction options

### 1. Paste JSON

This is the recommended option for long or complex PDFs.

1. Upload the PDF to a Gemini GEM or your preferred extraction assistant.
2. Ask it to produce the `UniversalPaper` JSON format used by Examnix.
3. Paste the JSON into `/extract`.
4. Review the extracted paper in `/review`.

The extraction format and validation rules are documented in [AGENT.md](AGENT.md).

### 2. Built-in AI Agent

The built-in AI Agent can extract text from PDFs and send it to a configured provider.

- Text-based PDFs are processed in the browser.
- Scanned PDFs can use Mistral OCR.
- Users can add a private API key in the app settings.
- Server deployments can configure provider keys as environment variables.

Preconfigured providers are defined in [src/config/providers.yaml](src/config/providers.yaml).

## Environment variables

Copy `.env.example` to `.env.local` and fill in only the features you need.

For Gemini AI revisions, create a key in [Google AI Studio](https://aistudio.google.com/apikey) and add it to `.env.local`:

```env
GEMINI_API_KEY=your_google_ai_studio_key
```

Keep the key private and restart the dev server after adding it. The key is used by the local server-side proxy; it is not exposed as a `VITE_` browser variable.

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Google Gemini AI revisions (create a key in [Google AI Studio](https://aistudio.google.com/apikey)) |
| `MISTRAL_API_KEY` | Mistral extraction and OCR |
| `GROQ_API_KEY` | Groq provider |
| `NVIDIA_API_KEY` | NVIDIA NIM provider |
| `POOLSIDE_API_KEY` | Poolside provider |
| `AGNES_API_KEY` | Agnes provider |
| `ATRIA_API_KEY` | Atria/InternLM provider |
| `OPENCODE_CUSTOM_API_KEY` | OpenCode Zen provider |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob access for shared exams |
| `EXAM_SHARE_TOKEN` | Teacher-only shared-exam upload token |
| `FEEDBACK_WEBHOOK_URL` | Discord feedback webhook |
| `FEEDBACK_TELEGRAM_BOT_TOKEN` | Telegram feedback bot token |
| `FEEDBACK_TELEGRAM_CHAT_ID` | Telegram feedback chat ID |
| `VITE_GTM_ID` | Optional Google Tag Manager container |

Never commit real API keys or tokens. For local development, keep them in `.env.local`. For Vercel, add them under Project Settings → Environment Variables.

## Sharing a test with students

Shared tests require Vercel Blob and a server-side share token.

1. Connect a private Vercel Blob store to the project.
2. Set `BLOB_READ_WRITE_TOKEN` and `EXAM_SHARE_TOKEN`.
3. Deploy the project to a public Vercel domain.
4. Open `/review` and select **Create student link**.
5. Enter the share token in Review; it is not saved in the browser.

The paper is stored in Vercel Blob and can be opened through its unlisted link. Student answers and results stay in the student's browser.

## Pages

| Page | Route | Purpose |
| --- | --- | --- |
| Home | `/` | Product overview |
| Extract | `/extract` | Upload PDFs or paste/extract JSON |
| Review | `/review` | Edit questions and crop diagrams |
| Test | `/test` | Take a timed CBT |
| Results | `/results`, `/shared-results` | View scores, answer details, and AI revision guidance |
| Getting started | `/getting-started` | Short usage guide |
| About | `/about` | Project information |
| Privacy | `/privacy` | Privacy and tracking details |

## Project structure

```text
api/                 Vercel serverless API routes
server/              Shared server-side helpers
src/
  components/        Reusable Vue components
  config/            Provider configuration
  lib/               PDF, OCR, parsing, validation, and storage logic
  pages/             Application routes
  router/            Vue Router configuration
  types/             TypeScript types and JSON schema
public/              Static images, fonts, and PWA assets
```

## Deployment

### Vercel

Import the repository into Vercel and use:

- Framework: Vite
- Install command: `pnpm install`
- Build command: `pnpm build`
- Output directory: `dist`

Deploy server-side API keys only through Vercel Environment Variables. The GEM paste workflow needs no key.

For a local Vercel environment:

```bash
pnpm install --global vercel
vercel dev
```

For a static build without serverless AI features:

```bash
pnpm build
pnpm preview
```

## Development notes

Before opening a pull request, run:

```bash
pnpm exec vue-tsc -b --noEmit
pnpm build
```

- Keep provider-specific configuration in [src/config/providers.yaml](src/config/providers.yaml).
- Keep question-paper schema changes consistent across the parser, normalizer, validator, and [src/types/schema.json](src/types/schema.json).
- Use the existing notebook-inspired design in [DESIGN.md](DESIGN.md).
- Keep API keys server-side unless the key is intentionally entered by a user in the browser.

## Privacy

The primary GEM paste workflow does not upload the PDF or extracted JSON to Examnix. Local paper and result data is stored in the browser using IndexedDB and local storage.

When server-side providers or OCR are used, the relevant request is handled through the Vercel API and the configured provider. See `/privacy` for the current tracking and storage disclosure.

## Contributing

Bug reports, feature requests, and pull requests are welcome:

- [Open an issue](https://github.com/priyanshu05-loop/Examnix/issues)
- [Create a pull request](https://github.com/priyanshu05-loop/Examnix/pulls)

Please keep changes focused and explain how to test them.

## License

Examnix is licensed under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0).

It is free for personal, educational, research, and nonprofit use. Commercial use requires separate permission.
