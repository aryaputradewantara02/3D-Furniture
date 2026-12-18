// Katalog material dinamis untuk prototipe (tanpa DB server).
// Sumber: material bawaan (data.js) + catatan dari halaman Material yang disimpan di localStorage browser ini.
// Semua yang masuk ke mesin (engine.js), editor, dan AI lewat validasi di sini:
//   - hanya "Luas lembar" (→ kind panel) dan "Panjang batang" (→ kind bar) yang bisa dihitung mesin;
//   - ukuran, stok, harga divalidasi; jika finishing kosong, gunakan pratinjau netral;
//   - teks dibersihkan supaya tidak bisa menyisipkan baris/perintah ke konteks AI;
//   - jenis hitung material yang sudah dipakai mesin tidak boleh berubah, desain lama tetap terbaca.

export const MATERIAL_STORAGE_KEY = 'incad.materials.v1'
export const PROJECT_STORAGE_KEY = 'incad.projects.v1'

const MAX_RECORDS = 300
const MAX_BYTES = 512_000
const CALCS = ['sheet', 'bar', 'piece', 'meter']
const ENGINE_KIND = { sheet: 'panel', bar: 'bar' }
const CALC_UNIT = { sheet: 'lembar', bar: 'batang', piece: 'pcs', meter: 'meter' }
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i
const FINISH_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i
const RESERVED = new Set(['constructor', 'prototype', 'hasownproperty', 'tostring', 'valueof'])
const HEX_RE = /^#[0-9a-f]{6}$/i

// ---------- pembersih ----------

/** Satu baris teks aman: tanpa karakter kontrol/baris baru/penanda arah, tanpa kutip/kurung kurawal/tag. */
export function cleanText(v, max = 80) {
  if (v == null || typeof v === 'object') return ''
  return String(v)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/["'`<>{}\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
}

/** angka dari number atau teks ("1,6" → 1.6); selain itu NaN */
export function toNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  if (typeof v !== 'string' || v.trim() === '' || v.length > 32) return NaN
  const n = Number(v.trim().replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

export const isSafeId = (id) => typeof id === 'string' && ID_RE.test(id) && !RESERVED.has(id.toLowerCase())

const clamp01 = (v) => { const n = toNum(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : undefined }

function cleanFinish(f) {
  if (!f || typeof f !== 'object') return null
  const id = String(f.id ?? '')
  const name = cleanText(f.name, 40)
  const color = String(f.color ?? '')
  if (!FINISH_ID_RE.test(id) || !name || !HEX_RE.test(color)) return null
  const out = { id, name, color: color.toLowerCase() }
  for (const k of ['rough', 'metal', 'opacity']) { const n = clamp01(f[k]); if (n !== undefined) out[k] = n }
  return out
}

function cleanFinishes(list) {
  const out = [], seen = new Set()
  for (const f of Array.isArray(list) ? list.slice(0, 24) : []) {
    const c = cleanFinish(f)
    if (c && !seen.has(c.id)) { seen.add(c.id); out.push(c) }
  }
  return out
}

function cleanSpecs(list) {
  const out = []
  for (const s of Array.isArray(list) ? list.slice(0, 30) : []) {
    if (!s || typeof s !== 'object') continue
    const name = cleanText(s.name, 40)
    if (name) out.push({ name, value: cleanText(s.value, 80), unit: cleanText(s.unit, 16) })
  }
  return out
}

/**
 * Catatan material bentuk halaman Material (id, name, category, calc, price, ukuran sesuai calc, finishes, specs, active).
 * Mengembalikan salinan bersih, atau null kalau identitas dasarnya tidak sah. Ukuran yang tidak valid tetap disimpan
 * apa adanya (sebagai angka/teks bersih) supaya admin bisa memperbaikinya; validasi mesin ada di toEngineMaterial.
 */
export function sanitizeRecord(raw, { keepLastValid = true } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id : ''
  if (!isSafeId(id)) return null
  const calc = CALCS.includes(raw.calc) ? raw.calc : null
  const name = cleanText(raw.name, 80)
  const category = cleanText(raw.category, 40)
  if (!calc || !name || !category) return null
  const pv = toNum(raw.price?.value)
  const rec = {
    id, name, category, calc,
    price: { value: Number.isFinite(pv) && pv >= 0 ? pv : 0, unit: cleanText(raw.price?.unit, 24) || CALC_UNIT[calc] },
    active: raw.active !== false,
    finishes: cleanFinishes(raw.finishes),
    specs: cleanSpecs(raw.specs),
  }
  const n = (v) => { const x = toNum(v); return Number.isFinite(x) ? x : undefined }
  if (calc === 'sheet') {
    rec.t = n(raw.t)
    if (Array.isArray(raw.sheet)) rec.sheet = raw.sheet.slice(0, 2).map((x) => n(x) ?? 0)
  } else if (calc === 'bar') {
    rec.p = typeof raw.p === 'number' ? n(raw.p) : cleanText(raw.p, 24)
    rec.wall = raw.wall == null || raw.wall === '' ? null : n(raw.wall) ?? null
    rec.stock = n(raw.stock)
  } else if (calc === 'piece') {
    rec.size = cleanText(raw.size, 60)
  } else {
    rec.roll = n(raw.roll)
  }
  if (keepLastValid && raw.lastValid) {
    const lv = sanitizeRecord(raw.lastValid, { keepLastValid: false })
    if (lv && lv.id === id && ENGINE_KIND[lv.calc]) rec.lastValid = lv
  }
  return rec
}

// ---------- spesifikasi tambahan yang dibaca mesin (diisi admin lewat baris spesifikasi bebas) ----------

const FINISH_SPEC = /^(finishing|finish)$/i
const E_SPEC = /^(e|modulus|modulus elastis|modulus elastisitas|modulus young)$/i
const RHO_SPEC = /^(massa jenis|densitas|density|rho|ρ)$/i

function slug(s) {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'f'
}

/** Baca finishing / E / massa jenis dari baris spesifikasi. Tidak menebak: tanpa kode warna/satuan yang jelas = diabaikan + dicatat. */
export function readSpecs(specs) {
  const finishes = [], notes = []
  let E, rho
  for (const s of specs || []) {
    const name = s.name.trim()
    if (FINISH_SPEC.test(name)) {
      const text = `${s.value} ${s.unit}`
      const hex = text.match(/#[0-9a-f]{6}(?![0-9a-f])/i)
      const label = cleanText(s.value.replace(/#[0-9a-f]{6}(?![0-9a-f])/gi, ''), 40)
      if (!hex || !label) { notes.push(`spesifikasi Finishing "${s.value}" diabaikan: isi nama + kode warna, mis. Putih doff #eeeeee`); continue }
      finishes.push({ id: 'f-' + slug(label), name: label, color: hex[0].toLowerCase() })
    } else if (E_SPEC.test(name)) {
      const v = toNum(s.value), u = s.unit.replace(/\s/g, '').toLowerCase()
      const mpa = /^(mpa|n\/mm2|n\/mm²)$/.test(u) ? v : u === 'gpa' ? v * 1000 : NaN
      if (mpa >= 0.5 && mpa <= 300_000) E = mpa
      else notes.push(`spesifikasi ${name} diabaikan: isi angka dengan satuan MPa atau GPa`)
    } else if (RHO_SPEC.test(name)) {
      const v = toNum(s.value), u = s.unit.replace(/\s/g, '').toLowerCase()
      const kgm3 = /^(kg\/m3|kg\/m³)$/.test(u) ? v : /^(g\/cm3|g\/cm³)$/.test(u) ? v * 1000 : NaN
      if (kgm3 >= 5 && kgm3 <= 25_000) rho = kgm3
      else notes.push(`spesifikasi ${name} diabaikan: isi angka dengan satuan kg/m³`)
    }
  }
  return { finishes, E, rho, notes }
}

/** Profil batang: 40, "40", "40×40", "40 x 40 mm", "Ø25". Penampang persegi panjang (40×20) belum didukung mesin. */
export function parseProfile(p) {
  if (typeof p === 'number') return Number.isFinite(p) ? { value: p } : { error: 'profil kosong' }
  const s = String(p ?? '').trim().toLowerCase().replace(/,/g, '.').replace(/\s*mm$/, '')
  if (!s) return { error: 'profil kosong' }
  let m = s.match(/^(?:ø|⌀|d|dia\.?)?\s*(\d+(?:\.\d+)?)$/)
  if (m) return { value: Number(m[1]) }
  m = s.match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)$/)
  if (m) return m[1] === m[2] || Number(m[1]) === Number(m[2]) ? { value: Number(m[1]) } : { error: `profil ${m[1]}×${m[2]} belum didukung (mesin hanya profil persegi/bulat)` }
  return { error: `profil "${String(p).slice(0, 24)}" tidak terbaca, tulis mis. 40×40 atau Ø25` }
}

const clone = (o) => JSON.parse(JSON.stringify(o))
const inRange = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi

/**
 * Ubah catatan halaman Material jadi material mesin. base = material bawaan dengan id sama (kalau ada):
 * E, rho, isian khusus (fields) dan detail finishing diambil dari sana, jenis (kind) dikunci.
 * → { ok: true, material, notes } | { ok: false, reason, notes }
 */
export function toEngineMaterial(rec, base) {
  const spec = readSpecs(rec?.specs)
  const notes = spec.notes
  const fail = (reason) => ({ ok: false, reason, notes })
  if (!rec) return fail('data tidak valid')
  const kind = ENGINE_KIND[rec.calc]
  if (!kind) return fail(`dihitung per ${CALC_UNIT[rec.calc] ?? rec.calc} belum didukung editor 3D/BOM (hanya lembaran dan batangan)`)
  if (base && base.kind !== kind) return fail(`cara hitung tidak boleh diganti: material ini sudah dipakai mesin sebagai ${base.kind === 'panel' ? 'lembaran' : 'batangan'}; buat material baru`)
  const price = toNum(rec.price?.value)
  if (!(price > 0 && price <= 1e9)) return fail('harga harus lebih dari 0')

  const baseFin = new Map((base?.finishes ?? []).map((f) => [f.id, f]))
  const finishes = [], ids = new Set()
  const push = (f) => {
    let id = f.id, k = 2
    while (ids.has(id)) id = `${f.id.slice(0, 28)}-${k++}`
    ids.add(id); finishes.push({ ...f, id })
  }
  for (const f of rec.finishes ?? []) push(baseFin.has(f.id) ? clone(baseFin.get(f.id)) : f)
  for (const f of spec.finishes) push(f)
  if (!finishes.length) finishes.push({ id: 'unspecified', name: 'Belum ditentukan (pratinjau netral)', color: '#bdbdbd' })

  const E = spec.E ?? base?.E ?? null
  const rho = spec.rho ?? base?.rho ?? null
  const common = {
    name: rec.name, price: { value: price, unit: cleanText(rec.price?.unit, 24) || CALC_UNIT[rec.calc] },
    finishes, E, rho,
  }
  let dims
  if (kind === 'panel') {
    const t = toNum(rec.t)
    const sheet = Array.isArray(rec.sheet) ? rec.sheet.map(toNum) : []
    if (!inRange(t, 0.5, 300)) return fail('tebal lembaran harus 0,5–300 mm')
    if (sheet.length !== 2 || !sheet.every((x) => inRange(x, 50, 6000))) return fail('ukuran lembaran harus 50–6000 mm')
    if (t > Math.min(...sheet)) return fail('tebal lebih besar dari ukuran lembaran')
    dims = { t, sheet }
  } else {
    const prof = parseProfile(rec.p)
    if (prof.error) return fail(prof.error)
    const p = prof.value
    if (!inRange(p, 3, 300)) return fail('profil batang harus 3–300 mm')
    const w = rec.wall == null ? 0 : toNum(rec.wall)
    if (!Number.isFinite(w) || w < 0 || (w > 0 && w >= p / 2)) return fail('tebal dinding harus 0 (pejal) atau kurang dari setengah profil')
    const stock = toNum(rec.stock)
    if (!inRange(stock, 300, 12000)) return fail('panjang batang stok harus 300–12000 mm')
    dims = { p, wall: w > 0 ? w : null, stock }
  }
  const material = base
    ? { ...clone(base), ...common, ...dims }
    : { id: rec.id, kind, ...common, ...dims, custom: true }
  if (material.E == null || material.rho == null) material.checkable = false   // cek lendutan belum bisa: data teknis belum ada
  return { ok: true, material, notes }
}

// ---------- penyimpanan (localStorage browser ini) ----------

function memoryStorage() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
}
let fallback
/** localStorage kalau ada dan bisa dipakai; selain itu penyimpanan sementara di memori (hilang saat reload). */
export function browserStorage() {
  try {
    const ls = globalThis.localStorage
    if (ls) return ls
  } catch { /* diblokir / mode privat */ }
  return (fallback ??= memoryStorage())
}

export function readMaterialRecords(storage = browserStorage()) {
  let txt
  try { txt = storage.getItem(MATERIAL_STORAGE_KEY) } catch { return [] }
  if (!txt || txt.length > MAX_BYTES) return []
  let data
  try { data = JSON.parse(txt) } catch { return [] }
  const list = data && data.v === 1 && Array.isArray(data.records) ? data.records : []
  const out = [], seen = new Set()
  for (const r of list.slice(0, MAX_RECORDS)) {
    const c = sanitizeRecord(r)
    if (c && !seen.has(c.id)) { seen.add(c.id); out.push(c) }
  }
  return out
}

export function writeMaterialRecords(records, storage = browserStorage()) {
  if (records.length > MAX_RECORDS) return false
  const txt = JSON.stringify({ v: 1, records })
  if (txt.length > MAX_BYTES) return false
  try { storage.setItem(MATERIAL_STORAGE_KEY, txt); return true } catch { return false }
}

/**
 * Sisipkan/ganti satu catatan. Kalau versi baru tidak bisa dipakai mesin, versi terakhir yang valid disimpan
 * di lastValid supaya desain lama yang memakai material ini tetap bisa dihitung.
 */
export function upsertRecord(records, rec, base) {
  const prev = records.find((r) => r.id === rec.id)
  const next = { ...rec }
  delete next.lastValid
  if (!toEngineMaterial(next, base).ok && prev) {
    const { lastValid: _ignored, ...prevPlain } = prev
    if (toEngineMaterial(prevPlain, base).ok) next.lastValid = prevPlain
    else if (prev.lastValid) next.lastValid = prev.lastValid
  }
  return prev ? records.map((r) => (r.id === rec.id ? next : r)) : [next, ...records]
}

/** id material yang dipakai desain tersimpan (bagian, bagian yang dipisah, template AI). */
export function usedMaterialIds(storage = browserStorage()) {
  const ids = new Set()
  let list
  try { list = JSON.parse(storage.getItem(PROJECT_STORAGE_KEY) || '[]') } catch { return ids }
  if (!Array.isArray(list)) return ids
  const add = (v) => { if (typeof v === 'string' && isSafeId(v)) ids.add(v) }
  for (const p of list) {
    const d = p && p.design
    if (!d || typeof d !== 'object') continue
    for (const ps of Object.values(d.parts || {})) {
      if (!ps || typeof ps !== 'object') continue
      add(ps.material)
      for (const o of Object.values(ps.overrides || {})) add(o && o.material)
    }
    for (const def of Array.isArray(d.tpl?.parts) ? d.tpl.parts : []) add(def && def.material)
  }
  return ids
}

/**
 * Susun katalog mesin.
 *   materials  = yang boleh dipilih editor/AI: valid + aktif, ditambah material lama yang masih dipakai desain (retired)
 *   byId       = semua material yang bisa dihitung, termasuk yang nonaktif/versi valid terakhir (untuk membuka desain lama)
 *   status     = per id: { inEditor, reason? }
 */
export function buildCatalog(base, records, { pinned = new Set() } = {}) {
  const baseById = new Map(base.map((m) => [m.id, m]))
  const recById = new Map(records.map((r) => [r.id, r]))
  const order = [...base.map((m) => m.id), ...records.map((r) => r.id).filter((id) => !baseById.has(id))]
  const materials = [], byId = {}, status = {}
  for (const id of order) {
    const b = baseById.get(id), rec = recById.get(id)
    let current = null, fallbackM = null, reason, notes = []
    if (!rec) current = clone(b)
    else {
      const r = toEngineMaterial(rec, b)
      notes = r.notes
      if (r.ok) current = r.material
      else {
        reason = r.reason
        if (rec.lastValid) { const lv = toEngineMaterial(rec.lastValid, b); if (lv.ok) fallbackM = lv.material }
        if (!fallbackM && b) fallbackM = clone(b)
      }
    }
    const active = !rec || rec.active !== false
    const usable = current ?? fallbackM
    if (usable) byId[id] = usable
    if (current && active) { materials.push(current); status[id] = { inEditor: true, notes } }
    else if (usable && pinned.has(id)) {
      usable.retired = true
      materials.push(usable)
      status[id] = { inEditor: true, retired: true, reason: reason ?? 'nonaktif, tetap ada karena dipakai desain tersimpan', notes }
    } else status[id] = { inEditor: false, reason: reason ?? (active ? 'tidak valid' : 'nonaktif di editor'), notes }
  }
  return { materials, byId, status }
}
