/** Shared site facts: used by metadata, sitemap, docs and the sidebar. */
export const SITE_NAME = "Priza"
export const SITE_TAGLINE = "Examnix AI video tutor"
export const SITE_TITLE = `${SITE_NAME} — ${SITE_TAGLINE}`
export const SITE_DESCRIPTION =
  "Learn any topic in two minutes with Priza, Examnix's AI tutor. She talks you through it while drawing on a whiteboard, answers your follow-up questions, quizzes you, and lets you download every lesson as a video."

export const GITHUB_URL = "https://github.com/priyanshu05-loop"
/** Source code of Examnix (Priza lives in its priza/ folder). */
export const REPO_URL = "https://github.com/priyanshu05-loop/Examnix"
export const README_URL = `${REPO_URL}/tree/main/priza#readme`
export const PORTFOLIO_URL = GITHUB_URL
export const AUTHOR = "Priyanshu"

/**
 * Public origin for absolute URLs in metadata. Resolved at build time in next.config.ts
 * (NEXT_PUBLIC_SITE_URL, else the Vercel production URL, else localhost).
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "")

/** Open Graph defaults. Next replaces (does not merge) nested metadata objects, so pages that set `openGraph` spread this. */
export const OG_IMAGE = { url: "/priza/og", width: 1200, height: 630, alt: "Priza, Examnix's AI whiteboard tutor that teaches any topic with voice and drawings" }
export const OG_BASE = {
  type: "website" as const,
  siteName: SITE_NAME,
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  locale: "en_US",
  images: [OG_IMAGE],
}
