import type { NextConfig } from "next";

const BASE_PATH = "/priza"

// Resolve the public origin once, at build time, and inline it for metadata and sitemaps.
// (Reading Vercel's env vars inside page metadata would make dynamic routes' metadata "runtime".)
const siteUrl = (
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "") ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
  (process.env.EXAMNIX_ORIGIN ? `${process.env.EXAMNIX_ORIGIN.replace(/\/$/, "")}${BASE_PATH}` : "") ||
  `http://localhost:5173${BASE_PATH}`
).replace(/\/$/, "")

const nextConfig: NextConfig = {
  // Priza lives inside the Examnix site at /priza (Examnix proxies/rewrites that path here).
  basePath: BASE_PATH,
  // Hide the floating Next.js dev badge (dev only; compile/runtime errors still show).
  devIndicators: false,
  env: { NEXT_PUBLIC_SITE_URL: siteUrl, NEXT_PUBLIC_BASE_PATH: BASE_PATH },
  // Visiting Priza's own domain root (outside the base path) goes to the app instead of a 404.
  async redirects() {
    return [{ source: "/", destination: BASE_PATH, basePath: false, permanent: false }]
  },
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
