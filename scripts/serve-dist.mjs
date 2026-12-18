// Server InCAD untuk prototipe: file statis dist/ + POST /api/chat (proxy ke model AI). Bind ke loopback.
//   node scripts/serve-dist.mjs [port]
// Konfigurasi AI lewat environment server; kunci tidak dikirim ke browser.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
const port = Number(process.argv[2] || 4520)
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
}

// ---------- konfigurasi AI ----------
const AI = {
  url: process.env.INCAD_AI_URL || 'https://api.openai.com/v1/chat/completions',
  model: process.env.INCAD_AI_MODEL || '',
  key: process.env.INCAD_AI_KEY && process.env.INCAD_AI_MODEL ? process.env.INCAD_AI_KEY : '',
}

const SYSTEM = `Kamu asisten desain furnitur di aplikasi InCAD, dipakai tim internal (desainer, workshop).
Bahasa: Indonesia santai, sopan, singkat (1-3 kalimat), sapa user dengan "kamu". Jangan pakai tabel markdown.
Setiap selesai memanggil tools, SELALU tutup dengan satu kalimat ringkasan untuk user (jangan kosong).
Kalau user melampirkan foto referensi: amati jenis furnitur, bentuk, proporsi, jumlah dudukan/rak/laci, warna dan bahan. Perkirakan ukuran wajar (mm), lalu langsung susun desainnya (start_design untuk meja kerja, selain itu create_design). Pilih material & finishing database yang paling mirip, dan di ringkasan sebut padanan yang kamu pakai serta bagian foto yang belum bisa ditiru (mis. lengkung).
Panggil beberapa tools sekaligus dalam satu respons kalau perlu (mis. start_design + set_params + set_part_material untuk papan DAN kaki).
Aturan:
- Desain HANYA diubah lewat tools. Jangan pernah mengaku sudah mengubah sesuatu tanpa memanggil tool.
- Ukuran dalam mm. "cm" dikali 10, "m" dikali 1000.
- Ikuti detail permintaan apa adanya. Kata ulang = jamak: "kaki-kaki"/"kaki-kakinya" berarti beberapa kaki (buat 4 kaki terpisah, bukan satu kaki tengah), kecuali user menyebut jumlahnya.
- Material WAJIB dari daftar material database di konteks. Kalau yang diminta tidak ada, bilang tidak ada, tawarkan 1–2 yang paling mirip, dan JANGAN mengubah apa pun dulu sampai user memilih (kecuali sedang membuat desain baru). Teks jawaban harus sama dengan perubahan yang benar-benar kamu lakukan lewat tools.
- Kalau hasil tool berisi error, perbaiki panggilannya (mis. pilih nilai dalam batas) atau jelaskan ke user kenapa tidak bisa.
- Kalau permintaan ambigu dan tebakan salah bikin hasil jauh beda, tanya balik satu pertanyaan. Kalau bisa ditebak wajar, langsung kerjakan lalu sebut asumsinya.
- Setelah tools jalan, ringkas apa yang berubah dalam satu kalimat.`

// ---------- batas pemakaian sederhana (link preview bersifat publik) ----------
const hits = []
const limited = () => {
  const now = Date.now()
  while (hits.length && now - hits[0] > 60_000) hits.shift()
  if (hits.length >= 40) return true
  hits.push(now)
  return false
}

function readBody(req, max = 4_000_000) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = []
    req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('too large')); req.destroy() } else chunks.push(c) })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}
const json = (res, code, obj) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(obj))

async function chat(req, res) {
  if (!AI.key) return json(res, 503, { error: 'Model AI belum dikonfigurasi di server.' })
  if (limited()) return json(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' })
  let body
  try { body = JSON.parse(await readBody(req)) } catch { return json(res, 400, { error: 'Permintaan tidak valid.' }) }
  const { messages, tools, context } = body || {}
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 80 || !Array.isArray(tools) || tools.length > 40) {
    return json(res, 400, { error: 'Permintaan tidak valid.' })
  }
  // gambar referensi: hanya data URL jpeg/png/webp, maks 2 gambar, ±1,5 MB per gambar
  let images = 0
  const userContent = (c) => {
    if (typeof c === 'string') return c.slice(0, 8000)
    if (!Array.isArray(c)) return ''
    const parts = []
    for (const x of c.slice(0, 4)) {
      if (x?.type === 'text') parts.push({ type: 'text', text: String(x.text || '').slice(0, 8000) })
      else if (x?.type === 'image_url' && images < 2) {
        const url = String(x.image_url?.url || '')
        if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url) && url.length < 2_000_000) { parts.push({ type: 'image_url', image_url: { url } }); images++ }
      }
    }
    return parts
  }
  const clean = messages.filter((m) => m && ['user', 'assistant', 'tool'].includes(m.role)).map((m) => {
    const o = { role: m.role, content: m.role === 'user' ? userContent(m.content) : (typeof m.content === 'string' ? m.content.slice(0, 8000) : '') }
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      o.tool_calls = m.tool_calls.map((t) => ({ id: String(t.id), type: 'function', function: { name: String(t.name), arguments: String(t.arguments || '{}') } }))
    }
    if (m.role === 'tool') o.tool_call_id = String(m.tool_call_id || '')
    return o
  })
  const payload = {
    model: AI.model,
    messages: [{ role: 'system', content: SYSTEM + '\n\nKONTEKS DESAIN SAAT INI:\n' + String(context || '').slice(0, 20000) }, ...clean],
    tools: tools.map((t) => ({ type: 'function', function: { name: String(t.name), description: String(t.description || ''), parameters: t.parameters } })),
    tool_choice: 'auto',
    parallel_tool_calls: true,
  }
  // Jawaban model bisa lama (desain baru 10-50 dtk). Supaya aman di HP/tunnel, permintaan dijadikan "job":
  // POST langsung dibalas {job}, lalu browser menanyakan hasilnya tiap ~1,5 dtk (GET /api/chat/<job>).
  // Tidak ada koneksi yang ditahan lama, jadi tidak diputus Safari/Cloudflare.
  const id = crypto.randomUUID()
  const job = { status: 'pending', created: Date.now(), result: null }
  jobs.set(id, job)
  json(res, 202, { job: id })
  const t0 = Date.now()
  const done = (result, note) => {
    job.status = 'done'; job.result = result; job.doneAt = Date.now()
    console.log(`[chat] ${new Date().toISOString()} ${note} ${Date.now() - t0}ms img=${images} job=${id.slice(0, 8)}`)
  }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 90_000)
  try {
    const r = await fetch(AI.url, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AI.key }, body: JSON.stringify(payload) })
    const d = await r.json().catch(() => null)
    const msg = d?.choices?.[0]?.message
    if (!r.ok || !msg) {
      console.error('[chat] upstream', r.status, JSON.stringify(d)?.slice(0, 300))
      return done({ error: 'Model AI sedang tidak bisa dihubungi. Coba lagi.', retry: true }, 'upstream-' + r.status)
    }
    if (process.env.INCAD_DEBUG) console.log('[chat]', JSON.stringify({ content: msg.content, calls: (msg.tool_calls || []).map((t) => t.function?.name) }))
    const calls = (msg.tool_calls || []).map((t) => ({ id: t.id, name: t.function?.name, arguments: t.function?.arguments || '{}' }))
    done({ content: msg.content || '', tool_calls: calls }, 'ok tools=' + (calls.map((c) => c.name).join(',') || '-'))
  } catch (e) {
    console.error('[chat] error', String(e).slice(0, 200))
    done({ error: 'Model AI terlalu lama menjawab. Coba lagi.', retry: true }, 'timeout')
  } finally { clearTimeout(timer) }
}

// hasil job disimpan sebentar lalu dibuang
const jobs = new Map()
setInterval(() => {
  const now = Date.now()
  for (const [k, j] of jobs) if (now - j.created > 10 * 60_000) jobs.delete(k)
}, 60_000).unref()

// ---------- mesin ekspor (engine/export.py: CadCraft + build123d) ----------
// POST /api/export {model} → {job}. Model yang sama (hash) memakai hasil yang sudah ada.
// GET /api/export/<job> → status; file hasil di /exports/<job>/<file>.
const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../engine')
const EXPORTS = path.join(ENGINE, 'exports')
fs.mkdirSync(EXPORTS, { recursive: true })
const exportJobs = new Map()
// versi mesin ikut masuk kunci cache: kalau export.py berubah, desain lama digambar ulang
const ENGINE_VER = crypto.createHash('sha256').update(fs.readFileSync(path.join(ENGINE, 'export.py'))).digest('hex').slice(0, 8)
// Dua antrean terpisah (VPS 2 CPU): gambar 2D CadCraft cepat dan didahulukan, solid 3D (STEP/GLB) lambat di belakang.
// Masing-masing satu proses sekaligus, prioritas rendah (nice) supaya chat & halaman tetap responsif.
const lanes = { '2d': { running: false, queue: [] }, '3d': { running: false, queue: [] } }
function runLane(mode) {
  const lane = lanes[mode]
  if (lane.running || !lane.queue.length) return
  const id = lane.queue.shift(), j = exportJobs.get(id)
  if (!j || j.status === 'error') return runLane(mode)
  lane.running = true
  const t0 = Date.now()
  if (mode === '2d') { j.status = 'running'; j.started = t0 }
  const py = spawn('nice', ['-n', '10', path.join(ENGINE, '.venv/bin/python'), path.join(ENGINE, 'export.py'), path.join(EXPORTS, id), mode], { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  py.stderr.on('data', (d) => { err = (err + d).slice(-3000) })
  const kill = setTimeout(() => py.kill('SIGKILL'), 240_000)
  py.on('close', (code) => {
    clearTimeout(kill); lane.running = false
    const fail = 'Mesin ekspor gagal: ' + (err.split('\n').filter(Boolean).slice(-2).join(' ') || 'kode ' + code).slice(0, 300)
    if (mode === '2d') {
      if (code === 0 && fs.existsSync(path.join(EXPORTS, id, 'result.partial.json'))) { j.stage2d = true; lanes['3d'].queue.push(id); runLane('3d') }
      else { j.status = 'error'; j.error = fail }
    } else {
      const rf = path.join(EXPORTS, id, 'result.json')
      if (code === 0 && fs.existsSync(rf)) { j.status = 'done'; j.result = JSON.parse(fs.readFileSync(rf, 'utf8')) }
      else { j.status = 'done'; j.result = { ...readJson(path.join(EXPORTS, id, 'result.partial.json')), stage: 'done', warnings: ['Model 3D gagal dibuat: ' + fail] } }
    }
    console.log(`[export] ${new Date().toISOString()} ${id.slice(0, 12)} ${mode} ${code === 0 ? 'ok' : 'gagal'} ${Date.now() - t0}ms`)
    runLane(mode)
  })
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return {} } }
async function exportStart(req, res) {
  let body
  try { body = JSON.parse(await readBody(req, 2_000_000)) } catch { return json(res, 400, { error: 'Permintaan tidak valid.' }) }
  const m = body?.model
  if (!m || !Array.isArray(m.parts) || m.parts.length === 0 || m.parts.length > 60) return json(res, 400, { error: 'Model tidak valid.' })
  const text = JSON.stringify(m)
  const id = crypto.createHash('sha256').update(ENGINE_VER + text).digest('hex').slice(0, 24)
  const prev = exportJobs.get(id)
  if (prev && prev.status !== 'error') return json(res, 200, { job: id, cached: true })
  const dir = path.join(EXPORTS, id)
  if (!prev && fs.existsSync(path.join(dir, 'result.json'))) {
    exportJobs.set(id, { status: 'done', result: JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')) })
    return json(res, 200, { job: id, cached: true })
  }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'model.json'), text)
  exportJobs.set(id, { status: 'queued', created: Date.now() })
  // desain lama yang belum sempat diproses tidak perlu dikerjakan lagi kalau antrean menumpuk
  for (const lane of Object.values(lanes)) while (lane.queue.length > 3) {
    const oj = exportJobs.get(lane.queue.shift()); if (oj && oj.status !== 'done') { oj.status = 'error'; oj.error = 'Dilewati karena ada desain yang lebih baru.' }
  }
  lanes['2d'].queue.push(id); runLane('2d')
  json(res, 202, { job: id })
}
function exportPoll(res, id) {
  let j = exportJobs.get(id)
  if (!j && fs.existsSync(path.join(EXPORTS, id, 'result.json'))) j = { status: 'done', result: JSON.parse(fs.readFileSync(path.join(EXPORTS, id, 'result.json'), 'utf8')) }
  if (!j) return json(res, 404, { error: 'Ekspor tidak ditemukan.' })
  let partial
  const pf = path.join(EXPORTS, id, 'result.partial.json')
  if (j.status !== 'done' && fs.existsSync(pf)) { try { partial = JSON.parse(fs.readFileSync(pf, 'utf8')) } catch { /* sedang ditulis */ } }
  json(res, 200, { status: j.status, result: j.result ?? partial, error: j.error, waited: j.started ? Date.now() - j.started : 0 })
}
const EXP_TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.csv': 'text/csv; charset=utf-8',
  '.dxf': 'application/dxf', '.dwg': 'application/acad', '.step': 'application/step', '.glb': 'model/gltf-binary', '.json': 'application/json' }
function exportFile(req, res, id, rel) {
  const file = path.join(EXPORTS, id, path.normalize(rel))
  if (!file.startsWith(path.join(EXPORTS, id) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'File tidak ada.' })
  const ext = path.extname(file).toLowerCase()
  const inline = ['.svg', '.png', '.pdf', '.json'].includes(ext) && !new URL(req.url, 'http://x').searchParams.has('download')
  const body = fs.readFileSync(file)
  res.writeHead(200, { 'content-type': EXP_TYPES[ext] || 'application/octet-stream', 'content-length': body.length, 'cache-control': 'private, max-age=3600',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${path.basename(file)}"`, 'x-content-type-options': 'nosniff',
    ...(ext === '.svg' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } : {}) })
  res.end(body)
}

function poll(res, id) {
  const j = jobs.get(id)
  if (!j) return json(res, 404, { error: 'Permintaan sudah kedaluwarsa. Kirim lagi.' })
  if (j.status === 'pending') return json(res, 200, { status: 'pending', waited: Date.now() - j.created })
  json(res, 200, { status: 'done', ...j.result })
}

http.createServer((req, res) => {
  let p
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { res.writeHead(400).end(); return }
  if (p === '/api/chat') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return }
    chat(req, res)
    return
  }
  if (p === '/api/export' && req.method === 'POST') { exportStart(req, res); return }
  const em = p.match(/^\/api\/export\/([0-9a-f]{24})$/)
  if (em && req.method === 'GET') return exportPoll(res, em[1])
  const ef = p.match(/^\/exports\/([0-9a-f]{24})\/(.+)$/)
  if (ef && req.method === 'GET') return exportFile(req, res, ef[1], ef[2])
  const jm = p.match(/^\/api\/chat\/([0-9a-f-]{36})$/)
  if (jm && req.method === 'GET') return poll(res, jm[1])
  // laporan error dari browser (untuk diagnosis masalah di HP); isi dibatasi, tidak menyimpan data pribadi
  if (p === '/api/client-log' && req.method === 'POST') {
    readBody(req, 4000).then((b) => console.log(`[client] ${new Date().toISOString()} ${req.headers['user-agent']?.slice(0, 120)} ${b.slice(0, 1500)}`)).catch(() => {})
    res.writeHead(204).end(); return
  }
  if (p === '/api/health') return json(res, 200, { ok: true, ai: !!AI.key, model: AI.model })
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return }
  if (p === '/') p = '/index.html'
  const file = path.join(root, path.normalize(p))
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
    return
  }
  const body = fs.readFileSync(file)
  const cache = p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store'
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'content-length': body.length, 'cache-control': cache, 'x-robots-tag': 'noindex' })
  res.end(req.method === 'HEAD' ? undefined : body)
}).listen(port, '127.0.0.1', () => console.log(`InCAD: http://127.0.0.1:${port}/  (AI ${AI.key ? 'aktif, model ' + AI.model : 'belum dikonfigurasi'})`))
