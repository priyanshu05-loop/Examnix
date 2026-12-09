import { defineConfig, type Connect, type ViteDevServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { createSharedExam, readSharedExam } from './server/sharedExam.js'
import { dispatchPlatformRequest } from './server/platform.js'
import { MAX_STUDY_MATERIAL_BYTES } from './server/teacherMaterials.js'

// Dev shim — runs Vercel serverless functions locally so /api/* works on `pnpm dev`.
function vercelApiDev() {
  return {
    name: 'vercel-api-dev',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req: Connect.IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
        if (req.url?.startsWith('/api/paper-from-pdf')) {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204
            res.setHeader('Access-Control-Allow-Origin', '*')
            res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name')
            res.end()
            return
          }
          if (req.method !== 'POST') {
            res.statusCode = 405
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'POST only' }))
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          try {
            for await (const chunk of req) {
              const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              size += data.length
              if (size > 4.5 * 1024 * 1024) {
                res.statusCode = 413
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ error: 'This upload endpoint accepts PDFs up to 4.5 MB.' }))
                return
              }
              chunks.push(data)
            }
            const pdf = Buffer.concat(chunks, size)
            if (pdf.subarray(0, 5).toString() !== '%PDF-') {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'The uploaded file is not a valid PDF.' }))
              return
            }
            const module = await import('./server/paperFromPdf.js')
            const filename = decodeURIComponent(String(req.headers['x-file-name'] || 'Question paper.pdf')).slice(0, 180)
            const result = await module.extractPaperFromPdf(pdf, filename)
            res.statusCode = result.status
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(result.json))
          } catch (error) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Could not process this PDF.' }))
          }
          return
        }
        // Separate board-paper module endpoint (dev shim only; existing blocks above/below untouched)
        if (req.url?.startsWith('/api/board-paper')) {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204
            res.setHeader('Access-Control-Allow-Origin', '*')
            res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name')
            res.end()
            return
          }
          if (req.method !== 'POST') {
            res.statusCode = 405
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'POST only' }))
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          try {
            for await (const chunk of req) {
              const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              size += data.length
              if (size > 4.5 * 1024 * 1024) {
                res.statusCode = 413
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ error: 'This board-paper endpoint accepts PDFs up to 4.5 MB.' }))
                return
              }
              chunks.push(data)
            }
            const pdf = Buffer.concat(chunks, size)
            if (pdf.subarray(0, 5).toString() !== '%PDF-') {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'The uploaded file is not a valid PDF.' }))
              return
            }
            const module = await import('./server/boardPaperFromPdf.js')
            const filename = decodeURIComponent(String(req.headers['x-file-name'] || 'Board question paper.pdf')).slice(0, 180)
            const result = await module.extractBoardPaperFromPdf(pdf, filename)
            res.statusCode = result.status
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(result.json))
          } catch (error) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Could not process this PDF.' }))
          }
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
              send(await readSharedExam(url.searchParams.get('id') || ''))
              return
            }
            if (req.method !== 'POST') {
              send({ status: 405, json: { error: 'GET or POST only' } })
              return
            }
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
      navigateFallbackDenylist: [/^\/examnix-compressor(?:\/|$|\?)/],
      runtimeCaching: [
        { urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/.*/i, handler: 'CacheFirst', options: { cacheName: 'cdn-cache', expiration: { maxEntries: 30, maxAgeSeconds: 60*60*24*30 } } }
      ]
    }
  }), vercelApiDev()],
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
