// Dev-only static server for Examnix-Boarddeck (a separate repo), proxied by Vite at /boarddeck.
// BOARDDECK_DIR overrides the folder; the default is the sibling checkout next to examnix-official.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.env.BOARDDECK_DIR || path.join(import.meta.dirname, '../../../examnix-boarddeck/Examnix-board-deck'))
const port = Number(process.env.BOARDDECK_PORT || 8000)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
}

if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error(`Boarddeck not found at ${root}. Set BOARDDECK_DIR to the Examnix-board-deck folder.`)
  process.exit(1)
}

http.createServer((req, res) => {
  let rel
  try {
    rel = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
  } catch {
    res.writeHead(400).end('Bad request')
    return
  }
  let file = path.join(root, path.normalize(rel))
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403).end('Forbidden')
    return
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
    return
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' })
  fs.createReadStream(file).pipe(res)
}).listen(port, () => console.log(`Boarddeck dev server: ${root} on http://localhost:${port} (open via Examnix at /boarddeck)`))
