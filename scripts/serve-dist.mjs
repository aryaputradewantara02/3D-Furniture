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
const EXP_TYPES = {
  '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.csv': 'text/csv; charset=utf-8',
  '.dxf': 'application/dxf', '.dwg': 'application/acad', '.step': 'application/step', '.glb': 'model/gltf-binary', '.json': 'application/json'
}
function exportFile(req, res, id, rel) {
  const file = path.join(EXPORTS, id, path.normalize(rel))
  if (!file.startsWith(path.join(EXPORTS, id) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'File tidak ada.' })
  const ext = path.extname(file).toLowerCase()
  const inline = ['.svg', '.png', '.pdf', '.json'].includes(ext) && !new URL(req.url, 'http://x').searchParams.has('download')
  const body = fs.readFileSync(file)
  res.writeHead(200, {
    'content-type': EXP_TYPES[ext] || 'application/octet-stream', 'content-length': body.length, 'cache-control': 'private, max-age=3600',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${path.basename(file)}"`, 'x-content-type-options': 'nosniff',
    ...(ext === '.svg' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } : {})
  })
  res.end(body)
}

function poll(res, id) {
  const j = jobs.get(id)
  if (!j) return json(res, 404, { error: 'Permintaan sudah kedaluwarsa. Kirim lagi.' })
  if (j.status === 'pending') return json(res, 200, { status: 'pending', waited: Date.now() - j.created })
  json(res, 200, { status: 'done', ...j.result })
}

// ---------- AI 3D Generator (fal.ai / Meshy / Tripo3D) ----------
const AI3D_DIR = path.join(EXPORTS, 'ai3d')
fs.mkdirSync(AI3D_DIR, { recursive: true })
const ai3dJobs = new Map()
const AI3D_PROVIDERS = ['vision', 'demo', 'fal', 'meshy', 'tripo']
const envKeyFor = (prov) => {
  if (prov === 'vision') return AI.key
  if (process.env.INCAD_3D_KEY && (!process.env.INCAD_3D_PROVIDER || process.env.INCAD_3D_PROVIDER === prov)) return process.env.INCAD_3D_KEY
  if (prov === 'fal') return process.env.FAL_KEY || ''
  if (prov === 'meshy') return process.env.MESHY_API_KEY || ''
  if (prov === 'tripo') return process.env.TRIPO_API_KEY || ''
  return ''
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function downloadGlb(url, jobId, headers = {}) {
  const r = await fetch(url, { headers })
  if (!r.ok) throw new Error(`Gagal mengunduh GLB (${r.status})`)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length < 16) throw new Error('File GLB kosong atau tidak valid.')
  const out = path.join(AI3D_DIR, `${jobId}.glb`)
  fs.writeFileSync(out, buf)
  return `/generated-3d/${jobId}.glb`
}

async function runFal3d(job, { mode, image, prompt, key }) {
  if (mode !== 'image' || !image) throw new Error('fal.ai TRELLIS membutuhkan foto referensi (mode Foto ke 3D).')
  job.stage = 'Mengirim foto ke fal.ai (TRELLIS)...'
  job.progress = 15
  const submit = await fetch('https://queue.fal.run/fal-ai/trellis', {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_url: image, ss_sampling_steps: 12, slat_sampling_steps: 12, mesh_simplify: 0.95, texture_size: 1024 }),
  })
  const subData = await submit.json().catch(() => null)
  if (!submit.ok || !subData?.status_url) throw new Error(subData?.detail || subData?.message || `fal.ai menolak permintaan (${submit.status})`)
  job.stage = 'AI sedang membentuk mesh 3D...'
  job.progress = 30
  for (let i = 0; i < 90; i++) {
    await sleep(2500)
    const st = await fetch(subData.status_url, { headers: { Authorization: `Key ${key}` } }).then((r) => r.json()).catch(() => null)
    if (!st) continue
    if (st.status === 'IN_QUEUE') { job.stage = 'Menunggu antrean fal.ai...'; job.progress = Math.min(45, 30 + i) }
    else if (st.status === 'IN_PROGRESS') { job.stage = 'Memproses geometri & tekstur 3D...'; job.progress = Math.min(88, 45 + i * 2) }
    else if (st.status === 'COMPLETED') {
      job.stage = 'Mengunduh hasil .GLB...'
      job.progress = 92
      const resData = await fetch(subData.response_url, { headers: { Authorization: `Key ${key}` } }).then((r) => r.json())
      const glbUrl = resData?.model_mesh?.url || resData?.glb?.url
      if (!glbUrl) throw new Error('URL model GLB tidak ditemukan dari respons fal.ai.')
      job.modelUrl = await downloadGlb(glbUrl, job.id)
      job.progress = 100
      job.status = 'done'
      job.stage = 'Selesai'
      return
    } else if (st.status === 'FAILED') {
      throw new Error(st.error || 'Proses fal.ai gagal.')
    }
  }
  throw new Error('Waktu tunggu fal.ai habis (timeout).')
}

async function runMeshy3d(job, { mode, image, prompt, key }) {
  const isImg = mode === 'image' && !!image
  const endpoint = isImg ? 'https://api.meshy.ai/openapi/v1/image-to-3d' : 'https://api.meshy.ai/openapi/v2/text-to-3d'
  const body = isImg
    ? { image_url: image, enable_pbr: true, should_remesh: true, should_texture: true }
    : { mode: 'preview', prompt: prompt || 'modern furniture', art_style: 'realistic', should_remesh: true }
  job.stage = 'Mengirim permintaan ke Meshy...'
  job.progress = 12
  const submit = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const subData = await submit.json().catch(() => null)
  const taskId = subData?.result
  if (!submit.ok || !taskId) throw new Error(subData?.message || `Meshy menolak permintaan (${submit.status})`)
  job.stage = 'Meshy sedang membuat model 3D...'
  for (let i = 0; i < 100; i++) {
    await sleep(3000)
    const st = await fetch(`${endpoint}/${taskId}`, { headers: { Authorization: `Bearer ${key}` } }).then((r) => r.json()).catch(() => null)
    if (!st) continue
    if (typeof st.progress === 'number') job.progress = Math.max(15, Math.min(92, st.progress))
    if (st.status === 'SUCCEEDED') {
      const glbUrl = st.model_urls?.glb
      if (!glbUrl) throw new Error('URL GLB tidak ditemukan dari Meshy.')
      job.stage = 'Mengunduh hasil .GLB...'
      job.progress = 95
      job.modelUrl = await downloadGlb(glbUrl, job.id)
      job.progress = 100
      job.status = 'done'
      job.stage = 'Selesai'
      return
    }
    if (st.status === 'FAILED' || st.status === 'EXPIRED') throw new Error(st.task_error?.message || 'Proses Meshy gagal.')
  }
  throw new Error('Waktu tunggu Meshy habis (timeout).')
}

async function runTripo3d(job, { mode, image, prompt, key }) {
  const isImg = mode === 'image' && !!image
  let taskBody
  if (isImg) {
    job.stage = 'Mengunggah foto ke Tripo3D...'
    job.progress = 12
    const m = image.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/)
    if (!m) throw new Error('Format foto tidak valid untuk Tripo3D.')
    const form = new FormData()
    const blob = new Blob([Buffer.from(m[2], 'base64')], { type: `image/${m[1]}` })
    form.append('file', blob, `ref.${m[1] === 'jpeg' ? 'jpg' : m[1]}`)
    const up = await fetch('https://api.tripo3d.ai/v2/openapi/upload', {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
    })
    const upData = await up.json().catch(() => null)
    const token = upData?.data?.image_token
    if (!up.ok || !token) throw new Error(upData?.message || `Gagal unggah foto ke Tripo3D (${up.status})`)
    taskBody = { type: 'image_to_model', file: { type: m[1] === 'jpeg' ? 'jpg' : m[1], file_token: token } }
  } else {
    taskBody = { type: 'text_to_model', prompt: prompt || 'modern furniture' }
  }
  job.stage = 'Memulai generasi 3D di Tripo3D...'
  job.progress = 20
  const submit = await fetch('https://api.tripo3d.ai/v2/openapi/task', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(taskBody),
  })
  const subData = await submit.json().catch(() => null)
  const taskId = subData?.data?.task_id
  if (!submit.ok || !taskId) throw new Error(subData?.message || `Tripo3D menolak permintaan (${submit.status})`)
  for (let i = 0; i < 100; i++) {
    await sleep(3000)
    const st = await fetch(`https://api.tripo3d.ai/v2/openapi/task/${taskId}`, { headers: { Authorization: `Bearer ${key}` } }).then((r) => r.json()).catch(() => null)
    const d = st?.data
    if (!d) continue
    if (typeof d.progress === 'number') job.progress = Math.max(20, Math.min(92, d.progress))
    job.stage = d.status === 'running' ? 'Tripo3D sedang merender mesh & tekstur...' : 'Menunggu antrean Tripo3D...'
    if (d.status === 'success') {
      const glbUrl = d.output?.pbr_model || d.output?.model || d.result?.pbr_model?.url || d.result?.model?.url
      if (!glbUrl) throw new Error('URL GLB tidak ditemukan dari Tripo3D.')
      job.stage = 'Mengunduh hasil .GLB...'
      job.progress = 95
      job.modelUrl = await downloadGlb(glbUrl, job.id)
      job.progress = 100
      job.status = 'done'
      job.stage = 'Selesai'
      return
    }
    if (d.status === 'failed' || d.status === 'cancelled' || d.status === 'unknown') throw new Error('Proses Tripo3D gagal.')
  }
  throw new Error('Waktu tunggu Tripo3D habis (timeout).')
}

// Tekstur di viewer bergantung pada bahan ini, jadi jawaban AI seperti "steel" atau "HPL" dipetakan, bukan dianggap kayu.
const MATERIAL_WORDS = [
  ['metal', /metal|steel|iron|brass|chrome|alumin|copper|bronze|gold|besi|baja|logam|kuningan|tembaga|stainless|krom|emas/],
  ['leather', /leather|kulit|oscar|suede/],
  ['glass', /glass|kaca|mirror|cermin/],
  ['marble', /marble|marmer|stone|batu|granit|terrazzo|teraso|ceramic|keramik|concrete|beton|quartz/],
  ['plastic', /plastic|plastik|acrylic|akrilik|resin|rubber|karet/],
  ['fabric', /fabric|kain|velvet|beludru|linen|cotton|katun|wool|boucl|canvas|kanvas|foam|busa/],
  ['wood', /wood|kayu|oak|walnut|teak|jati|pine|plywood|mdf|hpl|veneer|rattan|rotan|bamboo|bambu/],
]
function cleanMaterial(value, fallback) {
  const text = String(value || '').toLowerCase()
  return MATERIAL_WORDS.find(([, words]) => words.test(text))?.[0] || fallback
}

const MATERIAL_RULES = `PILIHAN BAHAN & WARNA (menentukan tekstur yang tampil):
   - "material" HANYA boleh salah satu dari 7 nilai di skema. Kayu solid/veneer/HPL/MDF/rotan → "wood". Besi hollow/powder coating/stainless/kuningan/tembaga → "metal". Kulit asli/sintetis → "leather". Marmer/granit/teraso/keramik/beton → "marble". Akrilik/plastik/karet → "plastic". Semua jenis kain → "fabric".
   - Tentukan bahan per bagian dari kilau, serat, dan jahitannya. Kaki tipis hitam biasanya besi, bukan kayu.
   - "color" adalah warna dasar bahan di area yang terang merata, BUKAN warna bayangan, pantulan, atau cahaya lampu kuning di foto.
   - Warna logam menentukan jenisnya: stainless/krom #c8c8cc, kuningan/emas #d4af37, tembaga #b87333, besi cat hitam #1e1e22, besi cat putih #f4f4f4.`

const SHAPES = ['cushion', 'curved_arm', 'tufted_back', 'splayed_leg', 'rounded_box', 'box', 'cylinder', 'sphere', 'cone']
const PART_SCHEMA = `"label": "Nama bagian unik & jelas",
      "shape": "${SHAPES.join(' | ')}",
      "size": [lebar_x_meter, tinggi_y_meter, dalam_z_meter],
      "pos": [x_meter, y_meter, z_meter],
      "rot": [rx_radian, ry_radian, rz_radian],
      "radius": 0.02,
      "tufts": [7, 2],
      "color": "#rrggbb",
      "material": "fabric | leather | wood | metal | glass | marble | plastic",
      "action": { "type": "flip_open | pop_up | slide_out | hinge_left | hinge_right", "amount": 85 }`

const SHAPE_RULES = `PILIHAN BENTUK KHUSUS (pakai ini, jangan ditiru dengan kotak/silinder yang diputar atau bola):
   - "cushion" = bantal busa yang menggembung di tengah. Untuk dudukan, sandaran polos, kasur, dan bantal dekorasi. Sumbu tertipis otomatis jadi tebalnya. radius 0.06–0.09. Bukan untuk rangka atau lengan.
   - "curved_arm" = lengan sofa/kursi yang mekar ke luar: ramping di bawah, membulat di atas. size[0] = lebar TOTAL termasuk kemekarannya (biasanya 0.16–0.30). rot WAJIB [0,0,0] karena lengkungannya sudah ada di bentuknya. Arah mekar otomatis: pos.x negatif = ke kiri, positif = ke kanan. Alas lengan dibuat rata dengan alas rangka (pos.y - size[1]/2 = bawah rangka) dan sisi dalamnya menempel rangka. Lengan yang kotak dan tegak tetap "rounded_box".
   - "tufted_back" = sandaran/headboard berkancing; kain tertarik masuk di tiap kancing. Kancing SUDAH termasuk, jadi JANGAN buat bola kancing terpisah. "tufts": [jumlah kancing di baris paling atas, jumlah baris]; baris di bawahnya otomatis selang-seling dan berisi satu kancing lebih sedikit (foto dengan 7 lalu 6 kancing = [7, 2]). Kancing menghadap +Z. radius = bulatnya sudut sandaran (0.03–0.2).
   - "splayed_leg" = kaki meruncing yang miring keluar (gaya retro/Skandinavia). Ujungnya otomatis rata di rangka dan di lantai. size = ukuran TOTAL termasuk kemiringannya: size[0] = jarak dari sisi dalam pangkal atas ke sisi luar ujung bawah; begitu juga size[2]. radius = SETENGAH tebal pangkal atas (biasanya 0.02–0.035). rot WAJIB [0,0,0]. Arah miring otomatis menjauhi pusat (dari tanda pos.x dan pos.z); kaki di pos.x = 0 tidak miring ke samping, isi size[0] = 2 × radius. Kemiringan 18° pada kaki setinggi 0.2 m = geser sekitar 0.065 m. Kaki yang tegak lurus tetap "cylinder" atau "box".
   - Baca kaki dari foto dengan teliti: jumlah, miring atau tegak, tebal, warna, dan letaknya. Kaki depan biasanya di ujung, tepat di bawah lengan. Kalau ujung bawah sebuah kaki terlihat lebih tinggi di foto daripada kaki depan, berarti letaknya lebih ke belakang (pos.z lebih kecil), termasuk kaki tengah.
   - "tufts" hanya diisi untuk "tufted_back".
   - Contoh sofa retro 3 dudukan 1.9 m: Rangka rounded_box size [1.5,0.17,0.75] pos [0,0.285,0] radius 0.03 (sedikit lebih sempit dari alas lengan supaya tidak menonjol); Sandaran tufted_back size [1.62,0.66,0.17] pos [0,0.6,-0.3] rot [-0.15,0,0] radius 0.1 tufts [7,2]; Lengan curved_arm size [0.27,0.46,0.76] pos [-0.815,0.43,0] dan [0.815,0.43,0]; Dudukan cushion size [0.5,0.19,0.64] pos x -0.505 / 0 / 0.505, y 0.45, z 0.07; Kaki depan splayed_leg size [0.105,0.2,0.095] pos [-0.762,0.1,0.3] dan [0.762,0.1,0.3], kaki belakang sama dengan z -0.3, kaki tengah splayed_leg size [0.056,0.2,0.056] pos [0,0.1,0], semua radius 0.028. Sesuaikan semua angka dengan foto.`

const clamp = (n, lo, hi, fb) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb)
const ACTIONS = new Set(['flip_open', 'pop_up', 'slide_out', 'hinge_left', 'hinge_right'])
function cleanAction(a, fallback) {
  if (a === null) return undefined
  const src = a && ACTIONS.has(a.type) ? a : fallback
  return src && ACTIONS.has(src.type) ? { type: src.type, amount: clamp(src.amount, 0.02, 160, src.type === 'pop_up' ? 0.1 : src.type === 'slide_out' ? 0.28 : 80) } : undefined
}
const cleanTufts = (t) => (Array.isArray(t) && t.length === 2 && t.every(Number.isFinite) ? [Math.round(clamp(t[0], 2, 14)), Math.round(clamp(t[1], 1, 8))] : undefined)
const cleanCamera = (c) => ({ yaw: clamp(c?.yaw, -180, 180, 0), pitch: clamp(c?.pitch, 0, 80, 10) })

/** Rapikan satu komponen dari AI; properti yang kosong atau tidak valid diambil dari komponen aslinya. */
function cleanPart(p, orig) {
  const action = cleanAction(p?.action, orig?.action)
  const shape = SHAPES.includes(p?.shape) ? p.shape : (orig?.shape || 'rounded_box')
  const tufts = shape === 'tufted_back' ? cleanTufts(p?.tufts) || cleanTufts(orig?.tufts) : undefined
  return {
    label: String(p?.label || orig?.label || 'Bagian baru').slice(0, 50),
    shape,
    size: [
      clamp(p?.size?.[0], 0.004, 6, orig?.size?.[0] ?? 0.1),
      clamp(p?.size?.[1], 0.002, 4, orig?.size?.[1] ?? 0.02),
      clamp(p?.size?.[2], 0.004, 6, orig?.size?.[2] ?? 0.1),
    ],
    pos: [
      clamp(p?.pos?.[0], -5, 5, orig?.pos?.[0] ?? 0),
      clamp(p?.pos?.[1], -1, 5, orig?.pos?.[1] ?? 0.5),
      clamp(p?.pos?.[2], -5, 5, orig?.pos?.[2] ?? 0),
    ],
    rot: [
      clamp(p?.rot?.[0], -3.15, 3.15, orig?.rot?.[0] ?? 0),
      clamp(p?.rot?.[1], -3.15, 3.15, orig?.rot?.[1] ?? 0),
      clamp(p?.rot?.[2], -3.15, 3.15, orig?.rot?.[2] ?? 0),
    ],
    radius: clamp(p?.radius, 0.002, 0.25, orig?.radius ?? 0.015),
    color: typeof p?.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : (orig?.color || '#333333'),
    material: cleanMaterial(p?.material, orig?.material || 'metal'),
    ...(tufts ? { tufts } : {}),
    ...(action ? { action } : {}),
  }
}

/** Ambil daftar ubah/tambah/hapus dari balasan AI, buang yang menunjuk komponen yang tidak ada. */
function cleanChanges(parsed, parts) {
  const list = (v) => (Array.isArray(v) ? v : [])
  const exists = (idx) => Number.isInteger(idx) && idx >= 0 && idx < parts.length
  return {
    updates: list(parsed.updates)
      .map((u) => ({ index: Number(u?.index), part: u?.part }))
      .filter((u) => exists(u.index) && u.part)
      .map((u) => ({ index: u.index, part: cleanPart(u.part, parts[u.index]) })),
    addParts: list(parsed.addParts).slice(0, 20).map((p) => cleanPart(p, null)),
    deleteIndices: list(parsed.deleteIndices).map(Number).filter(exists),
  }
}

const VISION_3D_SYSTEM = `Kamu adalah Principal 3D CAD Furniture Engineer di InCAD. Tugasmu mengubah foto referensi atau prompt teks user menjadi model 3D JSON yang SANGAT AKURAT, presisi secara geometri, dan mematuhi SETIAP detail permintaan user.

BALAS HANYA SATU OBJEK JSON VALID (tanpa markdown fence, tanpa teks di luar JSON).
WAJIB tulis field "plan" DI PALING ATAS sebelum "parts" untuk menghitung matematika posisi & jumlah bagian!

SKEMA:
{
  "plan": "1) Dimensi total: W=3.0m (X), D=1.2m (Z), H=0.76m (Y). 2) Tumpukan Y: kaki 0..0.72 (center 0.36), apron 0.66..0.72 (center 0.69), daun meja 0.72..0.76 (center 0.74). 3) Jumlah & jarak: 8 kaki = 4 pasang di X=[-1.2, -0.4, +0.4, +1.2], Z=[-0.48, +0.48]. 4) Detail khusus user: ...",
  "reply": "Ringkasan singkat 1 kalimat bahasa Indonesia santai tentang desain yang dibuat atau direvisi",
  "name": "Nama singkat furnitur (maks 40 huruf)",
  "widthMm": 3000,
  "camera": { "yaw": 0, "pitch": 10 },
  "parts": [
    {
      "label": "Nama bagian unik & jelas",
      "shape": "cushion | pillow | rounded_box | box | path_wall | arc | cylinder | sphere | cone",
      "size": [lebar_x_meter, tinggi_y_meter, dalam_z_meter],
      "pos": [x_meter, y_meter, z_meter],
      "rot": [rx_radian, ry_radian, rz_radian],
      "radius": 0.04,
      "cornerRadius": 0.35,
      "thickness": 0.22,
      "points": [[-1.45, 0.80], [-1.45, -0.75], [1.45, -0.75], [1.45, 0.80]],
      "roundCaps": true,
      "color": "#rrggbb",
      "material": "fabric | leather | wood | metal | glass | marble | plastic",
      "action": { "type": "flip_open | pop_up | slide_out | hinge_left | hinge_right", "amount": 85 }
      ${PART_SCHEMA}
    }
  ]
}
(Properti "action" OPSIONAL — isi hanya untuk bagian bergerak.)

ATURAN PRESISI GEOMETRI & ESTETIKA DESAIN (WAJIB DIPATUHI):
1. ORIENTASI STANDAR:
   - Sumbu X = Panjang (kiri -X ke kanan +X). Sisi terpanjang furnitur SELALU sejajar sumbu X.
   - Sumbu Y = Tinggi (lantai = 0, ke atas = +Y).
   - Sumbu Z = Lebar/Dalam (belakang -Z ke depan +Z; bagian depan menghadap +Z).
   - Pusat furnitur di X = 0, Z = 0.
2. RUMUS POSISI TENGAH (ANTI MELAYANG & ANTI TEMBUS):
   - "pos" adalah TITIK TENGAH objek.
   - Jika bagian menapak lantai dan tingginya H → pos.y = H / 2.
   - Jika bagian B diletakkan tepat di atas bagian A (yang puncak atasnya topA = A.pos.y + A.size.y / 2) → B.pos.y = topA + B.size.y / 2.
   - Verifikasi semua hitungan ini di dalam "plan" sebelum mengisi "parts"!
3. KEPATUHAN 100% PADA PROMPT USER & FOTO:
   - Hitung PERSIS jumlah yang diminta user: "8 kaki" = wajib 8 mesh kaki terpisah; "3 charging station" = 3 set terpisah; "4 laci" = 4 laci terpisah.
   - Jika user menyebut ukuran (cm/m/mm), konversi dan pakai PERSIS ukuran itu.
   - Jika user menyebut bahan/warna (mis. kayu walnut gelap #5c3a21, besi hitam doff #1e1e22, kain merah marun #7b2029, marmer putih #eceae4), ikuti persis.
   - Jika ada foto referensi: amati tipe furnitur, proporsi, lekukan/bantal, jumlah dudukan, bentuk kaki, dan warna asli foto.
4. DETAIL STRUKTUR & AKSI INTERAKTIF:
   - Gunakan 10–45 bagian terpisah dan rapi (jangan gabungkan bagian yang seharusnya terpisah).
   - Sofa/kursi empuk: pisahkan alas/rangka, kaki, tiap bantal dudukan (shape "cushion", radius 0.06–0.09), tiap bantal sandaran (rot.x sekitar -0.15), lengan, dan bantal dekorasi.
   - Charging station / stop kontak meja yang bisa dibuka: untuk SETIAP unit, buat 2 bagian terpisah:
     (a) "Soket Charging N" (kotak/bingkai gelap #18181b sedikit masuk/rata permukaan meja + detail port abu-abu), dan
     (b) "Tutup Charging N" (panel tipis 8mm tepat di atasnya, warna #27272a, material "metal", dengan "action": { "type": "flip_open", "amount": 85 } agar saat diklik terbuka terlihat soket di bawahnya!).
   - Laci yang bisa ditarik: buat "Laci N" dengan "action": { "type": "slide_out", "amount": 0.28 }.
   - Pintu lemari: buat "Pintu Kiri/Kanan" dengan "action": { "type": "hinge_left" / "hinge_right", "amount": 95 }.`

async function runVision3d(job, { mode, image, prompt, currentSpec, chatHistory }) {
  if (!AI.key) throw new Error('Gateway AI belum dikonfigurasi di server.')
  const isRefine = !image && !!currentSpec && Array.isArray(currentSpec.parts) && currentSpec.parts.length > 0
  job.stage = image ? 'AI Vision sedang mengamati foto referensi...' : isRefine ? 'AI sedang merevisi desain 3D saat ini...' : 'AI sedang merancang struktur 3D...'
  job.progress = 20

  const historyText = Array.isArray(chatHistory) && chatHistory.length
    ? `\nRIWAYAT CHAT TERAKHIR:\n${chatHistory.slice(-6).map((m) => `- ${m.role === 'user' ? 'User' : 'AI'}: ${String(m.text || '').slice(0, 200)}`).join('\n')}`
    : ''

  let userContent
  if (image) {
    userContent = [
      { type: 'text', text: (prompt ? `Buat model 3D yang persis mengikuti foto ini. Instruksi tambahan: ${prompt}` : 'Amati foto furnitur ini dengan teliti lalu buat spesifikasi 3D JSON yang paling akurat mengikuti bentuk, proporsi, jumlah bagian, material, dan warna aslinya.') + historyText },
      { type: 'image_url', image_url: { url: image } },
    ]
  } else if (isRefine) {
    userContent = `MODEL 3D SAAT INI (JSON):\n${JSON.stringify(currentSpec)}${historyText}\n\nINSTRUKSI USER TERBARU:\n${prompt}\n\nATURAN REVISI:\n- Jika instruksi user adalah revisi/perbaikan pada model saat ini (mis. "sekatannya dibuat simetris", "ubah warna", "tambah laci", "tinggikan kaki"), MODIFIKASI model saat ini dengan mempertahankan struktur lain yang sudah benar.\n- Jika instruksi user meminta membuat furnitur yang SAMA SEKALI BARU (mis. "buatkan meja makan baru"), buat desain baru dari nol.`
  } else {
    userContent = `Buat spesifikasi 3D JSON yang detail dan proporsional untuk furnitur berikut: ${prompt}${historyText}`
  }

  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 210_000)
  try {
    const extractText = (data) => {
      const c = data?.choices?.[0]?.message?.content
      if (typeof c === 'string') return c
      if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('')
      return ''
    }
    const callModel = async (mdl) => {
      const r = await fetch(AI.url, {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AI.key },
        body: JSON.stringify({
          model: mdl,
          messages: [
            { role: 'system', content: VISION_3D_SYSTEM },
            { role: 'user', content: userContent },
          ],
        }),
      })
      const d = await r.json().catch(() => null)
      return { r, d, text: extractText(d) }
    }

    job.progress = 42
    job.stage = isRefine ? `Memperbarui geometri 3D (${AI.model})...` : `Menyusun geometri 3D (${AI.model})...`
    let { r, d, text } = await callModel(AI.model)
    // Jika opus sesekali mengembalikan HTTP 200 kosong, otomatis fallback ke claude-sonnet-5 agar tidak gagal!
    if ((!r.ok || !text.trim()) && AI.model === 'opus') {
      console.warn('[ai3d] opus empty/error, retrying with claude-sonnet-5...')
      job.stage = 'Mengulang dengan claude-sonnet-5...'
        ; ({ r, d, text } = await callModel('claude-sonnet-5'))
    }
    if (!r.ok || !text.trim()) {
      throw new Error(d?.error?.message || `Gateway AI gagal merespons (${r.status})`)
    }
    job.progress = 85
    job.stage = 'Memvalidasi struktur 3D...'
    const parsed = extractJsonObject(text)
    if (!parsed) throw new Error('AI tidak mengembalikan format JSON 3D yang valid.')
    if (!Array.isArray(parsed.parts) || parsed.parts.length === 0) throw new Error('Spesifikasi 3D tidak memiliki bagian.')
    const okShapes = new Set(['cushion', 'rounded_box', 'box', 'cylinder', 'sphere', 'cone'])
    const okMats = new Set(['fabric', 'leather', 'wood', 'metal', 'glass', 'marble', 'plastic'])
    const okActions = new Set(['flip_open', 'pop_up', 'slide_out', 'hinge_left', 'hinge_right'])
    const clamp = (n, lo, hi, fb) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb)
    const cleanAction = (a) => (a && okActions.has(a.type) ? { type: a.type, amount: clamp(a.amount, 0.02, 160, a.type === 'pop_up' ? 0.1 : a.type === 'slide_out' ? 0.28 : 80) } : undefined)
    const parts = parsed.parts.slice(0, 60).map((p, i) => ({
      label: String(p?.label || `Bagian ${i + 1}`).slice(0, 50),
      shape: okShapes.has(p?.shape) ? p.shape : 'rounded_box',
      size: [
        clamp(p?.size?.[0], 0.01, 6, 0.5),
        clamp(p?.size?.[1], 0.01, 4, 0.5),
        clamp(p?.size?.[2], 0.01, 6, 0.5),
      ],
      pos: [
        clamp(p?.pos?.[0], -5, 5, 0),
        clamp(p?.pos?.[1], -1, 5, 0.25),
        clamp(p?.pos?.[2], -5, 5, 0),
      ],
      rot: [
        clamp(p?.rot?.[0], -3.15, 3.15, 0),
        clamp(p?.rot?.[1], -3.15, 3.15, 0),
        clamp(p?.rot?.[2], -3.15, 3.15, 0),
      ],
      radius: clamp(p?.radius, 0.005, 0.25, p?.shape === 'cushion' ? 0.07 : 0.025),
      color: typeof p?.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#8c857b',
      material: okMats.has(p?.material) ? p.material : 'wood',
      ...(cleanAction(p?.action) ? { action: cleanAction(p.action) } : {}),
    }))
    job.spec = {
      name: String(parsed.name || 'Model 3D AI').slice(0, 50),
      widthMm: Math.round(clamp(parsed.widthMm, 300, 6000, 1600)),
      camera: cleanCamera(image ? parsed.camera : currentSpec?.camera),
      parts,
    }
    job.reply = String(parsed.reply || (isRefine ? `Desain "${job.spec.name}" sudah diperbarui (${parts.length} komponen).` : `Desain "${job.spec.name}" selesai dibuat (${parts.length} komponen).`)).slice(0, 300)
    job.progress = 100
    job.status = 'done'
    job.stage = 'Selesai'
    console.log(`[ai3d] vision ${isRefine ? 'refine' : 'new'} ok parts=${parts.length} name="${job.spec.name}"`)
  } finally {
    clearTimeout(timer)
  }
}

// ---------- Bandingkan hasil 3D dengan foto ----------
// Berapa kali AI boleh memperbaiki hasilnya. Tiap perbaikan dicek ulang, jadi panggilan AI tambahan maksimal = nilai ini + 1. 0 = mati.
const FIX_ROUNDS = Math.round(clamp(Number(process.env.INCAD_3D_FIX_ROUNDS ?? 1), 0, 4, 1))

const REVIEW_3D_SYSTEM = `Kamu adalah pemeriksa kualitas model 3D furnitur di InCAD. Kamu menerima FOTO ASLI dan RENDER 3D dari model yang dibuat berdasarkan foto itu, plus JSON modelnya. Tugasmu mencari perbedaan BENTUK yang terlihat jelas dan memperbaikinya.

BALAS HANYA SATU OBJEK JSON VALID (tanpa markdown fence, tanpa teks di luar JSON).

SKEMA:
{
  "differences": ["Lengan di foto mekar ke luar, di render tegak lurus"],
  "better": "current | previous",
  "ok": false,
  "summary": "lengan dibuat lebih mekar dan sandaran dinaikkan 6 cm",
  "remaining": "motif anyaman di sisi samping belum bisa ditiru",
  "camera": { "yaw": 0, "pitch": 10 },
  "updates": [
    { "index": 0, "part": {
      ${PART_SCHEMA}
    } }
  ],
  "addParts": [],
  "deleteIndices": []
}

ATURAN:
1. Isi "differences" dulu, urut dari yang paling terlihat: siluet, proporsi tinggi/lebar, jumlah bagian, posisi, kemiringan, bentuk lengan/sandaran, kaki (jumlah, kemiringan, tebal, letak depan/belakang), lalu warna dan bahan. Bandingkan dengan patokan, misalnya "puncak lengan ada di setengah tinggi sandaran".
2. ABAIKAN latar, bayangan, pencahayaan, kerutan kecil, dan benda lain di sekitar furnitur.
3. "ok": true kalau tidak ada perbedaan bentuk yang berarti; kosongkan "updates", "addParts", "deleteIndices".
4. Kalau belum ok, ubah HANYA komponen yang memang beda. Di "updates" cukup tulis properti yang berubah, sisanya tetap. Jaga supaya komponen tetap menempel dan tidak saling menembus. "pos" adalah titik tengah dalam meter; X kanan, Y atas, Z depan.
5. Bagian yang tidak terlihat di foto jangan diubah.
6. Instruksi tambahan dari user SELALU menang atas foto (mis. user minta warna lain).
7. "summary": satu frasa Indonesia santai tentang yang kamu perbaiki, huruf kecil, tanpa titik. "remaining": perbedaan yang tidak bisa ditiru dengan bentuk yang ada, atau "" kalau tidak ada.
8. "camera": perbaiki kalau sudut render jelas beda dari sudut foto. yaw positif = kamera di sisi kanan furnitur, pitch positif = dari atas.
9. "better" hanya diisi kalau ada RENDER SEBELUMNYA: pilih mana yang bentuknya lebih mirip FOTO ASLI. Kalau ragu, pilih "previous".
10. ${MATERIAL_RULES}
11. ${SHAPE_RULES}`

async function runReview3d(job, { image, render, previousRender, spec, prompt, canFix }) {
  job.stage = 'AI membandingkan hasil dengan foto...'
  job.progress = 30
  const picture = (title, url) => [{ type: 'text', text: title }, { type: 'image_url', image_url: { url } }]
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 150_000)
  try {
    const r = await fetch(AI.url, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AI.key },
      body: JSON.stringify({
        model: AI.model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: REVIEW_3D_SYSTEM },
          {
            role: 'user',
            content: [
              ...picture('FOTO ASLI:', image),
              ...(previousRender ? picture('RENDER SEBELUMNYA ("previous"):', previousRender) : []),
              ...picture(previousRender ? 'RENDER SAAT INI ("current"):' : 'RENDER 3D:', render),
              {
                type: 'text',
                text: `MODEL SAAT INI (JSON):\n${JSON.stringify({ ...spec, parts: spec.parts.map((p, index) => ({ index, ...p })) })}`
                  + (prompt ? `\n\nINSTRUKSI TAMBAHAN USER:\n${prompt}` : '')
                  + (canFix ? '' : '\n\nIni pengecekan terakhir: isi "differences", "better", "ok", dan "remaining" saja. Kosongkan "updates", "addParts", "deleteIndices".'),
              },
            ],
          },
        ],
      }),
    })
    const d = await r.json().catch(() => null)
    const text = d?.choices?.[0]?.message?.content || ''
    if (!r.ok || !text) throw new Error(d?.error?.message || `Gateway AI gagal merespons (${r.status})`)
    const parsed = extractJsonObject(text)
    if (!parsed) throw new Error('Format balasan pembanding tidak valid.')

    const { updates, addParts, deleteIndices } = cleanChanges(parsed, spec.parts)
    let fixed = null
    if (canFix && parsed.ok !== true && (updates.length || addParts.length || deleteIndices.length)) {
      const gone = new Set(deleteIndices)
      const changed = new Map(updates.map((u) => [u.index, u.part]))
      const parts = [...spec.parts.map((p, i) => changed.get(i) || p).filter((_, i) => !gone.has(i)), ...addParts].slice(0, 60)
      if (parts.length) fixed = { ...spec, camera: parsed.camera ? cleanCamera(parsed.camera) : spec.camera, parts }
    }
    job.review = {
      ok: parsed.ok === true,
      better: previousRender && parsed.better !== 'current' ? 'previous' : 'current',
      summary: String(parsed.summary || '').slice(0, 200),
      remaining: String(parsed.remaining || '').slice(0, 200),
      spec: fixed,
    }
    job.progress = 100
    job.status = 'done'
    console.log(`[ai3d] review ok=${job.review.ok} better=${job.review.better} updates=${updates.length} add=${addParts.length} delete=${deleteIndices.length}`)
  } finally {
    clearTimeout(timer)
  }
}

const isImageDataUrl = (v) => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)

async function ai3dReview(req, res) {
  if (!AI.key) return json(res, 503, { error: 'Gateway AI belum dikonfigurasi di server.' })
  let body
  try { body = JSON.parse(await readBody(req, 8_000_000)) } catch { return json(res, 400, { error: 'Permintaan tidak valid.' }) }
  const { image, render, previousRender, spec } = body || {}
  const rawParts = Array.isArray(spec?.parts) ? spec.parts.slice(0, 60) : []
  if (!isImageDataUrl(image) || !isImageDataUrl(render) || (previousRender && !isImageDataUrl(previousRender)) || !rawParts.length) {
    return json(res, 400, { error: 'Foto, render, atau spesifikasi 3D tidak valid.' })
  }
  const id = crypto.randomUUID()
  const job = { id, provider: 'vision', status: 'running', progress: 5, stage: 'Menyiapkan perbandingan...', review: null, error: null, created: Date.now() }
  ai3dJobs.set(id, job)
  json(res, 202, { job: id })
  runReview3d(job, {
    image,
    render,
    previousRender,
    spec: { name: String(spec.name || 'Model 3D AI').slice(0, 50), widthMm: clamp(spec.widthMm, 300, 6000, 1600), camera: cleanCamera(spec.camera), parts: rawParts.map((p) => cleanPart(p, null)) },
    prompt: String(body.prompt || '').trim().slice(0, 1000),
    canFix: body.canFix !== false,
  }).catch((e) => {
    job.status = 'error'
    job.error = String(e?.message || e).slice(0, 300)
    console.error('[ai3d] review error:', job.error)
  })
}

async function ai3dStart(req, res) {
  let body
  try { body = JSON.parse(await readBody(req, 6_000_000)) } catch { return json(res, 400, { error: 'Permintaan tidak valid.' }) }
  const provider = AI3D_PROVIDERS.includes(body?.provider) ? body.provider : 'demo'
  const image = isImageDataUrl(body?.image) ? body.image : ''
  const mode = image ? 'image' : (body?.mode === 'image' ? 'image' : 'text')
  const prompt = String(body?.prompt || '').trim().slice(0, 1000)
  const currentSpec = body?.currentSpec && Array.isArray(body.currentSpec.parts) ? body.currentSpec : null
  const chatHistory = Array.isArray(body?.chatHistory) ? body.chatHistory.slice(-8) : []
  if (provider === 'demo') return json(res, 400, { error: 'Mode demo dijalankan langsung di browser.' })
  const key = String(body?.apiKey || '').trim() || envKeyFor(provider)
  if (!key) return json(res, 400, { error: `API key untuk ${provider} belum diisi. Masukkan di Pengaturan API atau environment server.` })
  if (!image && !prompt) return json(res, 400, { error: 'Tulis deskripsi furnitur atau lampirkan foto referensi terlebih dahulu.' })
  if (provider === 'fal' && !image) return json(res, 400, { error: 'fal.ai TRELLIS membutuhkan foto referensi.' })

  const id = crypto.randomUUID()
  const job = { id, provider, status: 'running', progress: 5, stage: 'Menyiapkan permintaan...', modelUrl: null, spec: null, reply: null, error: null, created: Date.now() }
  ai3dJobs.set(id, job)
  json(res, 202, { job: id })
  const runner = provider === 'vision' ? runVision3d : provider === 'fal' ? runFal3d : provider === 'meshy' ? runMeshy3d : runTripo3d
  runner(job, { mode, image, prompt, key, currentSpec, chatHistory }).catch((e) => {
    job.status = 'error'
    job.error = String(e?.message || e).slice(0, 300)
    console.error(`[ai3d] ${provider} error:`, job.error)
  })
}

function ai3dPoll(res, id) {
  const j = ai3dJobs.get(id)
  if (!j) return json(res, 404, { error: 'Tugas 3D tidak ditemukan atau sudah kedaluwarsa.' })
  json(res, 200, { status: j.status, progress: j.progress, stage: j.stage, modelUrl: j.modelUrl, spec: j.spec, review: j.review, reply: j.reply, error: j.error })
}

function ai3dFile(res, id) {
  const file = path.join(AI3D_DIR, `${id}.glb`)
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'File GLB tidak ditemukan.' })
  const body = fs.readFileSync(file)
  res.writeHead(200, {
    'content-type': 'model/gltf-binary', 'content-length': body.length,
    'cache-control': 'private, max-age=3600',
    'content-disposition': `inline; filename="incad-${id.slice(0, 8)}.glb"`,
  })
  res.end(body)
}

function extractJsonObject(raw) {
  const text = String(raw || '').replace(/```(?:json)?/gi, '').trim()
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0, inStr = false, esc = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)) } catch { return null }
      }
    }
  }
  return null
}

function normalizePartRecord(p, orig, idx, { okShapes, okMats, clamp, cleanAction }) {
  const shape = okShapes.has(p?.shape) ? p.shape : (orig?.shape || 'rounded_box')
  const action = cleanAction(p?.action, orig?.action)
  let size = [
    clamp(p?.size?.[0], 0.004, 6, orig?.size?.[0] ?? 0.5),
    clamp(p?.size?.[1], 0.002, 4, orig?.size?.[1] ?? 0.5),
    clamp(p?.size?.[2], 0.004, 6, orig?.size?.[2] ?? 0.5),
  ]
  let pos = [
    clamp(p?.pos?.[0], -5, 5, orig?.pos?.[0] ?? 0),
    clamp(p?.pos?.[1], -1, 5, orig?.pos?.[1] ?? 0.25),
    clamp(p?.pos?.[2], -5, 5, orig?.pos?.[2] ?? 0),
  ]
  let rot = [
    clamp(p?.rot?.[0], -3.15, 3.15, orig?.rot?.[0] ?? 0),
    clamp(p?.rot?.[1], -3.15, 3.15, orig?.rot?.[1] ?? 0),
    clamp(p?.rot?.[2], -3.15, 3.15, orig?.rot?.[2] ?? 0),
  ]
  let points
  let thickness
  let cornerRadius
  let roundCaps
  if (shape === 'path_wall') {
    const rawPts = Array.isArray(p?.points) && p.points.length >= 2 ? p.points : orig?.points
    if (Array.isArray(rawPts) && rawPts.length >= 2) {
      thickness = clamp(p?.thickness ?? orig?.thickness, 0.04, 1.8, 0.22)
      cornerRadius = clamp(p?.cornerRadius ?? orig?.cornerRadius, 0.03, 2.0, 0.45)
      roundCaps = p?.roundCaps !== undefined ? !!p.roundCaps : (orig?.roundCaps !== undefined ? orig.roundCaps : true)
      const worldPts = rawPts.slice(0, 24).map((pt) => [clamp(pt?.[0], -5, 5, 0), clamp(pt?.[1], -5, 5, 0)])
      // Hitung kotak batas otomatis dari koordinat points ± thickness/2 agar pos & size selalu 100% sinkron!
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const [wx, wz] of worldPts) {
        if (wx < minX) minX = wx
        if (wx > maxX) maxX = wx
        if (wz < minZ) minZ = wz
        if (wz > maxZ) maxZ = wz
      }
      const halfT = thickness / 2
      minX -= halfT; maxX += halfT
      minZ -= halfT; maxZ += halfT
      const cx = Math.round(((minX + maxX) / 2) * 1000) / 1000
      const cz = Math.round(((minZ + maxZ) / 2) * 1000) / 1000
      size = [
        Math.max(0.05, Math.round((maxX - minX) * 1000) / 1000),
        size[1],
        Math.max(0.05, Math.round((maxZ - minZ) * 1000) / 1000),
      ]
      pos = [cx, pos[1], cz]
      rot = [0, 0, 0]
      points = worldPts.map(([wx, wz]) => [Math.round((wx - cx) * 1000) / 1000, Math.round((wz - cz) * 1000) / 1000])
    }
  } else {
    if (shape === 'arc') thickness = clamp(p?.thickness ?? orig?.thickness, 0.03, 1.2, 0.18)
    if (p?.cornerRadius != null || orig?.cornerRadius != null) {
      cornerRadius = clamp(p?.cornerRadius ?? orig?.cornerRadius, 0.01, 2.0, 0.25)
    }
  }

  return {
    label: String(p?.label || orig?.label || `Bagian ${idx + 1}`).slice(0, 50),
    shape,
    size,
    pos,
    rot,
    radius: clamp(p?.radius, 0.002, 0.25, orig?.radius ?? (shape === 'cushion' ? 0.07 : 0.02)),
    ...(cornerRadius != null ? { cornerRadius } : {}),
    ...(thickness != null ? { thickness } : {}),
    ...(points ? { points, roundCaps } : {}),
    color: typeof p?.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : (orig?.color || '#8c857b'),
    material: okMats.has(p?.material) ? p.material : (orig?.material || 'wood'),
    ...(action ? { action } : {}),
  }
}

function sanitizeSpecGeometry(parts) {
  if (!Array.isArray(parts) || parts.length < 2) return parts
  const out = parts.map((p) => ({
    ...p,
    size: [...p.size],
    pos: [...p.pos],
    rot: [...p.rot],
  }))

  // 1) Ubah bantal dekorasi yang salah dibuat sebagai silinder berdiri ("sosis") menjadi shape "pillow"
  for (const p of out) {
    if (/bantal|pillow|throw/i.test(p.label) && !/dudukan|sandaran|seat|back/i.test(p.label) && p.shape === 'cylinder') {
      p.shape = 'pillow'
      const dMax = Math.max(p.size[0], p.size[1], p.size[2], 0.32)
      p.size = [dMax, dMax * 0.92, Math.min(0.16, dMax * 0.38)]
    }
  }

  // 2) Seragamkan level ketinggian bantal dudukan (seat cushions) & turunkan bantal yang melayang di udara
  const isLeg = (p) => /kaki|leg|foot|caster|roda|plinth/i.test(p.label)
  const isBase = (p) => /alas|base|rangka|frame|platform|bodi/i.test(p.label) && !/sandaran|back/i.test(p.label)
  const isSeat = (p) => /dudukan|seat|chaise/i.test(p.label) && !/sandaran|back|alas|base|rangka/i.test(p.label)
  const seats = out.filter(isSeat)
  if (seats.length >= 2) {
    const sortedY = seats.map((s) => s.pos[1]).sort((a, b) => a - b)
    const sortedH = seats.map((s) => s.size[1]).sort((a, b) => a - b)
    const medY = sortedY[Math.floor(sortedY.length / 2)]
    const medH = sortedH[Math.floor(sortedH.length / 2)]
    for (const s of seats) {
      if (Math.abs(s.pos[1] - medY) > 0.04) {
        s.size[1] = medH
        s.pos[1] = medY
      }
    }
  }

  // Turunkan bantal dekorasi yang melayang jauh di atas dudukan
  const boundsList = out.map(worldBoundsOf)
  for (let i = 0; i < out.length; i++) {
    const p = out[i]
    if (!/bantal|pillow|cushion/i.test(p.label) || isBase(p) || isLeg(p)) continue
    const b = boundsList[i]
    let bestTop = -Infinity
    for (let j = 0; j < out.length; j++) {
      if (i === j || isLeg(out[j])) continue
      const sb = boundsList[j]
      const ovX = Math.min(b.maxX, sb.maxX) - Math.max(b.minX, sb.minX)
      const ovZ = Math.min(b.maxZ, sb.maxZ) - Math.max(b.minZ, sb.minZ)
      if (ovX > 0.04 && ovZ > 0.04 && sb.maxY <= b.minY + 0.12) {
        if (sb.maxY > bestTop) bestTop = sb.maxY
      }
    }
    if (bestTop > -Infinity && b.minY - bestTop > 0.03) {
      p.pos[1] = Math.round((p.pos[1] - (b.minY - bestTop)) * 1000) / 1000
    }
  }

  // 3) Tarik kaki yang tertinggal melayang di luar sudut lengkung ("arc") agar masuk tepat di bawah busur arc
  const arcs = out.map((p, idx) => ({ p, b: worldBoundsOf(p), idx })).filter((x) => x.p.shape === 'arc')
  for (let i = 0; i < out.length; i++) {
    const leg = out[i]
    if (!isLeg(leg)) continue
    for (const { p: arc, b: ab } of arcs) {
      if (leg.pos[0] < ab.minX - 0.14 || leg.pos[0] > ab.maxX + 0.14 || leg.pos[2] < ab.minZ - 0.14 || leg.pos[2] > ab.maxZ + 0.14) continue
      const R = (arc.size[0] + arc.size[2]) / 2
      const T = arc.thickness || Math.min(R * 0.35, 0.2)
      const ry = arc.rot[1] || 0
      const cLocalX = R / 2, cLocalZ = R / 2
      const cosY = Math.cos(ry), sinY = Math.sin(ry)
      const cx = arc.pos[0] + (cLocalX * cosY + cLocalZ * sinY)
      const cz = arc.pos[2] + (-cLocalX * sinY + cLocalZ * cosY)
      const dx = leg.pos[0] - cx
      const dz = leg.pos[2] - cz
      const dist = Math.hypot(dx, dz)
      const targetR = Math.max(0.05, R - T * 0.55)
      if (dist > R - 0.03 && dist > 0.001) {
        leg.pos[0] = Math.round((cx + (dx / dist) * targetR) * 1000) / 1000
        leg.pos[2] = Math.round((cz + (dz / dist) * targetR) * 1000) / 1000
      }
    }
  }

  return out
}

function worldBoundsOf(part) {
  const r3 = (n) => Math.round(Number(n || 0) * 1000) / 1000
  const [sx, sy, sz] = part.size || [0.5, 0.5, 0.5]
  const [px, py, pz] = part.pos || [0, 0, 0]
  const [rx, ry, rz] = part.rot || [0, 0, 0]
  // Hitung ekstensi dunia (AABB) setelah rotasi Euler XYZ agar komponen yang diputar 90° akurat 100%
  const cx = Math.cos(rx), sinX = Math.sin(rx)
  const cy = Math.cos(ry), sinY = Math.sin(ry)
  const cz = Math.cos(rz), sinZ = Math.sin(rz)
  const m00 = cy * cz, m01 = sinX * sinY * cz - cx * sinZ, m02 = cx * sinY * cz + sinX * sinZ
  const m10 = cy * sinZ, m11 = sinX * sinY * sinZ + cx * cz, m12 = cx * sinY * sinZ - sinX * cz
  const m20 = -sinY, m21 = sinX * cy, m22 = cx * cy
  const wx = Math.abs(m00) * sx + Math.abs(m01) * sy + Math.abs(m02) * sz
  const wy = Math.abs(m10) * sx + Math.abs(m11) * sy + Math.abs(m12) * sz
  const wz = Math.abs(m20) * sx + Math.abs(m21) * sy + Math.abs(m22) * sz
  return {
    minX: r3(px - wx / 2), maxX: r3(px + wx / 2),
    minY: r3(py - wy / 2), maxY: r3(py + wy / 2),
    minZ: r3(pz - wz / 2), maxZ: r3(pz + wz / 2),
    worldSize: [r3(wx), r3(wy), r3(wz)],
  }
}

const EDIT_PART_SYSTEM = `Kamu adalah Senior 3D CAD Furniture Engineer di InCAD. User telah memilih SATU ATAU BEBERAPA komponen tertentu ("selectedIndices") dengan klik 2x dan memberi instruksi perubahan. Setiap komponen dilengkapi "bounds" DUNIA SEBENARNYA (sudah memperhitungkan rotasi!).

BALAS HANYA SATU OBJEK JSON VALID (tanpa markdown fence, tanpa teks di luar JSON).
WAJIB tulis "plan" singkat (1-2 kalimat) di atas sebelum "updates"/"addParts" untuk menghitung koordinat sambungan persis dari bounds!

SKEMA:
{
  "plan": "Ringkas perhitungan titik temu bounds tanpa celah.",
  "reply": "Penjelasan singkat 1 kalimat bahasa Indonesia santai tentang perubahan yang dilakukan",
  "updates": [
    {
      "index": 0,
      "part": {
        "label": "Nama bagian",
        "shape": "cushion | rounded_box | box | cylinder | sphere | cone",
        "size": [lebar_x_meter, tinggi_y_meter, dalam_z_meter],
        "pos": [x_meter, y_meter, z_meter],
        "rot": [rx_radian, ry_radian, rz_radian],
        "radius": 0.02,
        "color": "#rrggbb",
        "material": "fabric | leather | wood | metal | glass | marble | plastic",
        "action": { "type": "flip_open | pop_up | slide_out | hinge_left | hinge_right", "amount": 85 }
      }
    }
  ],
  "addParts": [],
  "deleteIndices": []
}

ATURAN PRESISI (WAJIB DIPATUHI):
1. FOKUS KOMPONEN TERPILIH: HANYA ubah/hapus komponen yang ada di dalam "selectedIndices" (jika ada lebih dari 1 index terpilih, terapkan perubahan ke SEMUA index di "selectedIndices"), KECUALI user eksplisit menyebut "semua kaki", "semua lubang", dsb.
2. HAPUS / HILANGKAN: Jika user minta menghilangkan/menghapus komponen terpilih → masukkan semua "selectedIndices" ke "deleteIndices", kosongkan "updates".
3. TAMBAH KOMPONEN BARU (mis. "buat 3 lubang kabel/charging", "tambah handle", "tambah laci", "tambah bantal"):
   - JANGAN ubah komponen induk di "updates" (kosongkan "updates") dan JANGAN satukan komponen baru.
   - Gunakan "bounds" komponen terpilih agar posisi menempel PERSIS di permukaan.
   - Buat SETIAP objek baru sebagai entri TERPISAH bernomor di "addParts" (mis. "Charging Station 1", "Charging Station 2", "Charging Station 3").
   - Jika berupa charging station/kotak kabel yang bisa dibuka: buat "Tutup Charging N" dengan "action": { "type": "flip_open", "amount": 85 } agar saat diklik terbuka!
4. AKSI INTERAKTIF: Jika user meminta komponen yang sudah ada bisa dibuka/ditekan/ditarik/pop-up → ubah di "updates" dan pasang properti "action" ("flip_open", "pop_up", "slide_out", "hinge_left", atau "hinge_right").
5. UBAH UKURAN/POSISI/WARNA/BAHAN: Konversi mm/cm ke meter (100 mm = 0.1 m, 10 cm = 0.1 m). Pertahankan properti lain yang tidak diminta diubah.
6. Minimal salah satu dari "updates", "addParts", atau "deleteIndices" wajib terisi.`

async function ai3dEditPart(req, res) {
  if (!AI.key) return json(res, 503, { error: 'Gateway AI belum dikonfigurasi di server.' })
  let body
  try { body = JSON.parse(await readBody(req, 1_000_000)) } catch { return json(res, 400, { error: 'Permintaan tidak valid.' }) }
  const spec = body?.spec
  const rawIndices = Array.isArray(body?.partIndices) ? body.partIndices : (body?.partIndex != null ? [body.partIndex] : [])
  const selectedIndices = [...new Set(rawIndices.map(Number).filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < (spec?.parts?.length || 0)))]
  const instruction = String(body?.instruction || '').trim().slice(0, 1000)
  if (!spec || !Array.isArray(spec.parts) || selectedIndices.length === 0 || !instruction) {
    return json(res, 400, { error: 'Data komponen atau instruksi tidak valid.' })
  }
  const selectedItems = selectedIndices.map((idx) => {
    const sel = spec.parts[idx]
    return {
      index: idx,
      part: sel,
      bounds: worldBoundsOf(sel),
    }
  })
  const recentHistory = Array.isArray(body?.history) ? body.history.slice(0, 6) : []
  const editModel = process.env.INCAD_AI_EDIT_MODEL || (AI.model === 'opus' ? 'claude-sonnet-5' : AI.model)
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 90_000)
  try {
    const r = await fetch(AI.url, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AI.key },
      body: JSON.stringify({
        model: editModel,
        messages: [
          { role: 'system', content: EDIT_PART_SYSTEM },
          {
            role: 'user',
            content: JSON.stringify({
              modelName: spec.name,
              selectedIndices,
              selectedItems,
              recentEdits: recentHistory,
              allPartsSummary: spec.parts.map((p, idx) => ({ index: idx, label: p.label, shape: p.shape, size: p.size, pos: p.pos, color: p.color, material: p.material, action: p.action })),
              instruction,
            }),
          },
        ],
      }),
    })
    const d = await r.json().catch(() => null)
    const text = d?.choices?.[0]?.message?.content || ''
    if (!r.ok || !text) return json(res, 502, { error: d?.error?.message || `Gateway AI gagal merespons (${r.status})` })
    const parsed = extractJsonObject(text)
    if (!parsed) return json(res, 502, { error: 'Format balasan AI tidak valid. Coba kirim ulang.' })
    const okShapes = new Set(['cushion', 'rounded_box', 'box', 'cylinder', 'sphere', 'cone'])
    const okMats = new Set(['fabric', 'leather', 'wood', 'metal', 'glass', 'marble', 'plastic'])
    const okActions = new Set(['flip_open', 'pop_up', 'slide_out', 'hinge_left', 'hinge_right'])
    const clamp = (n, lo, hi, fb) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb)
    const cleanAction = (a, fb) => {
      if (a === null) return undefined
      const src = a && okActions.has(a.type) ? a : fb
      return src && okActions.has(src.type) ? { type: src.type, amount: clamp(src.amount, 0.02, 160, src.type === 'pop_up' ? 0.1 : src.type === 'slide_out' ? 0.28 : 80) } : undefined
    }
    const cleanPart = (p, orig) => {
      const action = cleanAction(p?.action, orig?.action)
      return {
        label: String(p?.label || orig?.label || 'Bagian baru').slice(0, 50),
        shape: okShapes.has(p?.shape) ? p.shape : (orig?.shape || 'rounded_box'),
        size: [
          clamp(p?.size?.[0], 0.004, 6, orig?.size?.[0] ?? 0.1),
          clamp(p?.size?.[1], 0.002, 4, orig?.size?.[1] ?? 0.02),
          clamp(p?.size?.[2], 0.004, 6, orig?.size?.[2] ?? 0.1),
        ],
        pos: [
          clamp(p?.pos?.[0], -5, 5, orig?.pos?.[0] ?? 0),
          clamp(p?.pos?.[1], -1, 5, orig?.pos?.[1] ?? 0.5),
          clamp(p?.pos?.[2], -5, 5, orig?.pos?.[2] ?? 0),
        ],
        rot: [
          clamp(p?.rot?.[0], -3.15, 3.15, orig?.rot?.[0] ?? 0),
          clamp(p?.rot?.[1], -3.15, 3.15, orig?.rot?.[1] ?? 0),
          clamp(p?.rot?.[2], -3.15, 3.15, orig?.rot?.[2] ?? 0),
        ],
        radius: clamp(p?.radius, 0.002, 0.25, orig?.radius ?? 0.015),
        color: typeof p?.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : (orig?.color || '#333333'),
        material: okMats.has(p?.material) ? p.material : (orig?.material || 'metal'),
        ...(action ? { action } : {}),
      }
    }

    const updates = []
    for (const u of Array.isArray(parsed.updates) ? parsed.updates : []) {
      const idx = Number(u?.index)
      if (!Number.isInteger(idx) || idx < 0 || idx >= spec.parts.length || !u?.part) continue
      updates.push({ index: idx, part: cleanPart(u.part, spec.parts[idx]) })
    }
    const addParts = (Array.isArray(parsed.addParts) ? parsed.addParts : []).slice(0, 20).map((p) => cleanPart(p, null))
    const deleteIndices = (Array.isArray(parsed.deleteIndices) ? parsed.deleteIndices : [])
      .map(Number)
      .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < spec.parts.length)

    if (!updates.length && !addParts.length && !deleteIndices.length) {
      return json(res, 422, { error: 'AI tidak menghasilkan perubahan pada komponen.' })
    }
    // Jalankan sanitizer fisika & kaki-sudut-arc pada hasil gabungan agar tidak ada kaki/bantal melayang
    const previewParts = spec.parts.map((p) => ({ ...p }))
    for (const u of updates) previewParts[u.index] = u.part
    const delSet = new Set(deleteIndices)
    const merged = [...previewParts.filter((_, idx) => !delSet.has(idx)), ...addParts]
    const sanitized = sanitizeSpecGeometry(merged)
    let cursor = 0
    const finalUpdates = []
    const updateMap = new Map(updates.map((u) => [u.index, u.part]))
    for (let origIdx = 0; origIdx < spec.parts.length; origIdx++) {
      if (delSet.has(origIdx)) continue
      const sPart = sanitized[cursor++]
      const origPart = spec.parts[origIdx]
      const changedBySanitizer = sPart.pos[0] !== origPart.pos[0] || sPart.pos[1] !== origPart.pos[1] || sPart.pos[2] !== origPart.pos[2] || sPart.shape !== origPart.shape
      if (updateMap.has(origIdx) || changedBySanitizer) {
        finalUpdates.push({ index: origIdx, part: sPart })
      }
    }
    const finalAddParts = sanitized.slice(cursor)
    json(res, 200, { reply: String(parsed.reply || 'Komponen berhasil diperbarui.'), updates: finalUpdates, addParts: finalAddParts, deleteIndices })
  } catch (err) {
    console.error('[ai3d] edit-part error:', String(err).slice(0, 200))
    const msg = err?.name === 'AbortError'
      ? 'Model AI terlalu lama menjawab (timeout). Coba kirim ulang atau pilih lebih sedikit komponen.'
      : 'Gagal memproses perubahan komponen (' + String(err?.message || err).slice(0, 120) + ').'
    json(res, 500, { error: msg })
  } finally {
    clearTimeout(timer)
  }
}

http.createServer((req, res) => {
  let p
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { res.writeHead(400).end(); return }
  if (p === '/api/chat') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return }
    chat(req, res)
    return
  }
  if (p === '/api/3d/config' && req.method === 'GET') {
    return json(res, 200, {
      defaultProvider: process.env.INCAD_3D_PROVIDER || (envKeyFor('fal') ? 'fal' : envKeyFor('meshy') ? 'meshy' : envKeyFor('tripo') ? 'tripo' : AI.key ? 'vision' : 'demo'),
      configured: { vision: !!AI.key, fal: !!envKeyFor('fal'), meshy: !!envKeyFor('meshy'), tripo: !!envKeyFor('tripo') },
      visionModel: AI.model || '',
      fixRounds: FIX_ROUNDS,
    })
  }
  if (p === '/api/3d/generate' && req.method === 'POST') { ai3dStart(req, res); return }
  if (p === '/api/3d/review' && req.method === 'POST') { ai3dReview(req, res); return }
  if (p === '/api/3d/edit-part' && req.method === 'POST') { ai3dEditPart(req, res); return }
  const a3m = p.match(/^\/api\/3d\/job\/([0-9a-f-]{36})$/)
  if (a3m && req.method === 'GET') return ai3dPoll(res, a3m[1])
  const a3f = p.match(/^\/generated-3d\/([0-9a-f-]{36})\.glb$/)
  if (a3f && req.method === 'GET') return ai3dFile(res, a3f[1])
  if (p === '/api/export' && req.method === 'POST') { exportStart(req, res); return }
  const em = p.match(/^\/api\/export\/([0-9a-f]{24})$/)
  if (em && req.method === 'GET') return exportPoll(res, em[1])
  const ef = p.match(/^\/exports\/([0-9a-f]{24})\/(.+)$/)
  if (ef && req.method === 'GET') return exportFile(req, res, ef[1], ef[2])
  const jm = p.match(/^\/api\/chat\/([0-9a-f-]{36})$/)
  if (jm && req.method === 'GET') return poll(res, jm[1])
  // laporan error dari browser (untuk diagnosis masalah di HP); isi dibatasi, tidak menyimpan data pribadi
  if (p === '/api/client-log' && req.method === 'POST') {
    readBody(req, 4000).then((b) => console.log(`[client] ${new Date().toISOString()} ${req.headers['user-agent']?.slice(0, 120)} ${b.slice(0, 1500)}`)).catch(() => { })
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
