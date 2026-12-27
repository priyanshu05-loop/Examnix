import { defineConfig, type Connect, type ViteDevServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { appPage } from './server/instituteApp.js'
import { createSharedExam, readSharedExam } from './server/sharedExam.js'
import { dispatchPlatformRequest } from './server/platform.js'
import { testGuestHeaders } from './server/platformAuth.js'
import { refuseTool } from './server/toolAccess.js'
import { MAX_STUDY_MATERIAL_BYTES } from './server/teacherMaterials.js'

// Dev shim — runs Vercel serverless functions locally so /api/* works on `pnpm dev`.
function vercelApiDev() {
  return {
    name: 'vercel-api-dev',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req: Connect.IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
        // An institute's own app: the same page with its brand (vercel.json does this on the live site).
        const app = /^\/app\/([a-z0-9-]+)(?:[/?]|$)/.exec(req.url || '')
        if (app && req.method === 'GET') {
          const html = await server.transformIndexHtml(req.url!, await readFile(path.resolve(import.meta.dirname, 'index.html'), 'utf8'))
          const result = await appPage(app[1], html)
          res.statusCode = result.status
          for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
          res.end(result.body)
          return
        }
        if (req.url?.startsWith('/api/teacher-material-upload')) {
          try {
            const chunks: Buffer[] = []
            let size = 0
            for await (const chunk of req) {
              const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              size += data.length
              if (size > MAX_STUDY_MATERIAL_BYTES) {
                res.statusCode = 413
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ error: 'PDF files must be no larger than 4.5 MB.' }))
                return
              }
              chunks.push(data)
            }
            const url = new URL(req.url || '/', 'http://localhost')
            const instituteId = url.searchParams.get('instituteId') || ''
            const result = await dispatchPlatformRequest({
              method: req.method || 'GET',
              url: `/api/platform/teacher/notes/upload-file?instituteId=${encodeURIComponent(instituteId)}`,
              headers: req.headers,
              body: {},
              rawBody: Buffer.concat(chunks),
            })
            res.statusCode = result.status
            for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(result.json))
          } catch (error) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Invalid upload request.' }))
          }
          return
        }
        if (req.url?.startsWith('/api/platform/') || req.url?.startsWith('/api/platform?')) {
          const chunks: Buffer[] = []
          let size = 0
          try {
            for await (const chunk of req) {
              const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              size += data.length
              if (size > 4 * 1024 * 1024) {
                res.statusCode = 413
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ error: 'Request exceeds the 4 MB limit.' }))
                return
              }
              chunks.push(data)
            }
            const rawBody = Buffer.concat(chunks).toString('utf8')
            const body = rawBody ? JSON.parse(rawBody) as unknown : {}
            const requestUrl = new URL(req.url || '/', 'http://localhost')
            const platformPath = requestUrl.searchParams.get('__platformPath')
            if (platformPath) {
              requestUrl.pathname = `/api/platform${platformPath}`
              requestUrl.searchParams.delete('__platformPath')
            }
            const result = await dispatchPlatformRequest({
              method: req.method || 'GET',
              url: `${requestUrl.pathname}${requestUrl.search}`,
              headers: req.headers,
              body,
            })
            res.statusCode = result.status
            for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
            if (result.body) {
              res.end(result.body)
            } else {
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(result.json))
            }
          } catch (error) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Invalid API request.' }))
          }
          return
        }
        if (req.url?.startsWith('/api/shared-exam')) {
          const send = (o: { status: number; json: unknown }) => {
            res.statusCode = o.status
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            res.end(JSON.stringify(o.json))
          }
          try {
            const url = new URL(req.url, 'http://localhost')
            if (req.method === 'GET') {
              const shared = await readSharedExam(url.searchParams.get('id') || '')
              if (shared.status === 200) for (const [name, value] of Object.entries(testGuestHeaders())) res.setHeader(name, value)
              send(shared)
              return
            }
            if (req.method !== 'POST') {
              send({ status: 405, json: { error: 'GET or POST only' } })
              return
            }
            const refused = await refuseTool(req.headers, 'review')
            if (refused) return send(refused)
            const chunks: Buffer[] = []
            let size = 0
            for await (const chunk of req) {
              const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              size += data.length
              if (size > 4 * 1024 * 1024) {
                send({ status: 413, json: { error: 'Request exceeds the 4 MB limit.' } })
                return
              }
              chunks.push(data)
            }
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown
            send(await createSharedExam(body, (req.headers.authorization as string) || ''))
          } catch (error) {
            send({ status: 400, json: { error: error instanceof Error ? error.message : String(error) } })
          }
          return
        }
        if (!req.url || !req.url.startsWith('/api/agent/') || (req.method !== 'POST' && req.method !== 'GET')) return next()
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const body = Buffer.concat(chunks)
        const core = await import('./server/core.js')
        const send = (o: { status: number; json: unknown }) => {
          res.statusCode = o.status
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(o.json))
        }
        try {
          const refused = await refuseTool(req.headers, req.url.startsWith('/api/agent/ocr') ? 'extract' : req.url.startsWith('/api/agent/health') ? 'review' : 'ai')
          if (refused) return send(refused)
          if (req.url.startsWith('/api/agent/chat')) {
            const parsed = JSON.parse(body.toString('utf8') || '{}')
            send(await core.handleChat({ ...parsed, authHeader: (req.headers.authorization as string) || '' }))
          } else if (req.url.startsWith('/api/agent/health')) {
            send(await core.handleHealth())
          } else if (req.url.startsWith('/api/agent/status')) {
            send(await core.handleStatus())
          } else next()
        } catch (e) {
          send({ status: 500, json: { error: e instanceof Error ? e.message : String(e) } })
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), tailwindcss(), VitePWA({
    registerType: 'autoUpdate',
    includeAssets: ['images/notebook/*', 'images/Examnix-logo.png', 'pdf.worker.min.*'],
    manifest: {
      name: 'Examnix PDF2CBT',
      short_name: 'Examnix',
      description: 'Any PDF → real CBT exam. Offline capable.',
      theme_color: '#2F5FE0',
      background_color: '#FBF8F1',
      display: 'standalone',
      start_url: '/',
      icons: [
        { src: '/images/Examnix-logo.png', sizes: '512x512', type: 'image/png', purpose: 'any' }
      ]
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,woff,woff2,webp,svg}'],
      // /app/<institute> has its own brand, and /priza and /boarddeck are separate apps: never answer them with this SPA's index.html.
      navigateFallbackDenylist: [/^\/app\//, /^\/examnix-compressor(?:\/|$|\?)/, /^\/priza(?:\/|$|\?)/, /^\/boarddeck(?:\/|$|\?)/],
      runtimeCaching: [
        {
          // Every page of one institute's app is the same HTML, so one saved copy opens them all without internet.
          urlPattern: ({ request, url }) => request.mode === 'navigate' && url.pathname.startsWith('/app/'),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'institute-apps', networkTimeoutSeconds: 6, cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 10 },
            plugins: [{ cacheKeyWillBeUsed: async ({ request }) => new URL(request.url).origin + new URL(request.url).pathname.split('/').slice(0, 3).join('/') }],
          },
        },
        { urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/.*/i, handler: 'CacheFirst', options: { cacheName: 'cdn-cache', expiration: { maxEntries: 30, maxAgeSeconds: 60*60*24*30 } } }
      ]
    }
  }), vercelApiDev()],
  server: {
    // Priza AI tutor (Next.js, priza/) runs on :3001 under basePath /priza.
    // Examnix-Boarddeck (static site, separate repo) runs on :8000 and is served at /boarddeck.
    proxy: {
      '/boarddeck': {
        target: process.env.BOARDDECK_DEV_ORIGIN || 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (p: string) => p.replace(/^\/boarddeck/, '') || '/',
        configure(proxy) {
          proxy.on('error', (_err, _req, res) => {
            if (!('writeHead' in res) || res.headersSent) return
            res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '5' })
            res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Boarddeck is starting…</title>
<body style="font-family:system-ui;max-width:560px;margin:15vh auto;padding:0 20px;color:#1B1E3C">
<h1 style="color:#3D5BD9">Boarddeck isn't running yet</h1>
<p>Examnix-Boarddeck is served by its own static server on port 8000. Start it from the <code>Examnix</code> folder:</p>
<pre style="background:#F1F3FA;padding:12px;border-radius:8px">pnpm dev            # starts Examnix, Priza and Boarddeck together
pnpm dev:boarddeck  # or just Boarddeck</pre>
<p style="color:#666">This page refreshes every 5 seconds.</p></body>`)
          })
        },
      },
      '/priza': {
        target: process.env.PRIZA_DEV_ORIGIN || 'http://localhost:3001',
        changeOrigin: false,
        ws: true,
        // Priza not running: explain how to start it instead of a bare 502.
        configure(proxy) {
          proxy.on('error', (_err, _req, res) => {
            if (!('writeHead' in res) || res.headersSent) return
            res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '5' })
            res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Priza is starting…</title>
<body style="font-family:system-ui;max-width:560px;margin:15vh auto;padding:0 20px;color:#1B1E3C">
<h1 style="color:#3D5BD9">Priza isn't running yet</h1>
<p>The Priza AI tutor runs as its own server on port 3001. Start it from the <code>Examnix</code> folder:</p>
<pre style="background:#F1F3FA;padding:12px;border-radius:8px">pnpm dev        # starts Examnix + Priza together
pnpm dev:priza  # or just Priza, if Examnix is already running</pre>
<p style="color:#666">This page refreshes every 5 seconds.</p></body>`)
          })
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1000, // Large lazy chunks are intentional (html2pdf, pdfjs, katex)
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          // Heavy libs - keep them lazy
          if (id.includes('html2pdf.js') || id.includes('jspdf') || id.includes('html2canvas') || id.includes('snapdom')) return 'html2pdf'
          if (id.includes('canvas-confetti')) return 'confetti'
          if (id.includes('yaml')) return 'yaml'
          if (id.includes('dexie')) return 'dexie'
          if (id.includes('katex')) return 'katex'
          if (id.includes('lucide-vue-next')) return 'lucide'
          if (id.includes('openai')) return 'openai'
          if (id.includes('pdfjs-dist')) return 'pdfjs'
          if (id.includes('motion-v')) return 'motion'
          if (id.includes('gsap')) return 'gsap'
          if (id.includes('ogl')) return 'ogl'
          if (id.includes('vue') || id.includes('@vueuse') || id.includes('reka-ui')) return 'vue'
          return 'vendor'
        },
      },
    },
  },
})
