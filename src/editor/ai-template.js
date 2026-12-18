// Desain bebas dari AI: AI menyusun "template" sendiri (parameter + rumus + bagian) kalau tidak ada
// template yang cocok (mis. sofa, rak sepatu). Template itu cuma DATA, dibaca mesin yang sama.
//
// Keamanan: rumus dievaluasi mesin (engine.ev). Karena rumus datang dari AI, setiap rumus wajib lolos
// daftar putih: hanya angka, operator hitung/perbandingan, ?:, kurung, dan nama yang dikenal
// (parameter, nilai turunan, P.<bagian>.m.<t|p|wall>, m.<t|p|wall>, Math.<min|max|abs|round|floor|ceil|sqrt>).
// Tanda kutip, kurung siku, titik koma, assignment, dan nama lain DITOLAK sebelum dievaluasi.
import { initialState, resolve } from './engine.js'

const MATH_FN = new Set(['min', 'max', 'abs', 'round', 'floor', 'ceil', 'sqrt'])
const MAT_PROP = new Set(['t', 'p', 'wall'])
const ID_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,30}$/
const RESERVED = new Set(['P', 'm', 'Math', 'true', 'false', 'constructor', 'prototype', '__proto__', 'window', 'globalThis', 'this', 'new', 'function', 'return', 'ctx'])

/** cek satu rumus; names = nama variabel yang boleh dipakai; parts = id bagian */
export function checkExpr(expr, names, parts) {
  if (typeof expr === 'number') return Number.isFinite(expr) ? null : 'angka tidak valid'
  if (typeof expr === 'boolean') return null
  if (typeof expr !== 'string' || expr.length === 0 || expr.length > 200) return 'rumus kosong atau terlalu panjang'
  if (/[^0-9a-zA-Z_ .,+\-*/%()?:<>=!&|]/.test(expr)) return `karakter tidak diizinkan di rumus "${expr}"`
  if (/(^|[^=!<>])=($|[^=])/.test(expr)) return `assignment tidak diizinkan di rumus "${expr}"`
  // ganti rantai nama ber-titik dengan token lalu periksa satu per satu
  const chains = expr.match(/[a-zA-Z_][a-zA-Z0-9_]*(\s*\.\s*[a-zA-Z_][a-zA-Z0-9_]*)*/g) || []
  for (const raw of chains) {
    const seg = raw.split('.').map((x) => x.trim())
    if (seg[0] === 'Math') { if (seg.length !== 2 || !MATH_FN.has(seg[1])) return `fungsi "${raw}" tidak diizinkan`; continue }
    if (seg[0] === 'P') {
      if (seg.length !== 4 || !parts.has(seg[1]) || seg[2] !== 'm' || !MAT_PROP.has(seg[3])) return `"${raw}" harus berbentuk P.<idBagian>.m.<t|p|wall>`
      continue
    }
    if (seg[0] === 'm') { if (seg.length !== 2 || !MAT_PROP.has(seg[1])) return `"${raw}" harus m.t / m.p / m.wall`; continue }
    if (seg[0] === 'true' || seg[0] === 'false') continue
    if (seg.length !== 1 || !names.has(seg[0])) return `nama "${raw}" tidak dikenal (pakai parameter/derived yang didefinisikan)`
  }
  return null
}

const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

/**
 * Validasi template buatan AI + uji jalan di mesin.
 * @returns {{ ok: true, template } | { ok: false, error: string }}
 */
export function validateTemplate(t, materials) {
  const fail = (error) => ({ ok: false, error })
  const mats = Object.fromEntries(materials.map((m) => [m.id, m]))
  if (!t || typeof t !== 'object') return fail('template harus objek')
  if (typeof t.name !== 'string' || !t.name.trim()) return fail('template.name wajib')
  const params = t.params && typeof t.params === 'object' ? t.params : null
  if (!params || Object.keys(params).length === 0) return fail('template.params wajib, minimal W/D/H')
  if (Object.keys(params).length > 12) return fail('maksimal 12 parameter')
  const names = new Set()
  const cleanParams = {}
  for (const [k, p] of Object.entries(params)) {
    if (!ID_RE.test(k) || RESERVED.has(k)) return fail(`nama parameter "${k}" tidak valid`)
    if (p.type === 'bool') { cleanParams[k] = { label: String(p.label || k).slice(0, 40), type: 'bool', value: !!p.value }; names.add(k); continue }
    if (!num(p.min, 0, 10000) || !num(p.max, 1, 10000) || !num(p.value, 0, 10000) || p.min > p.max || p.value < p.min || p.value > p.max)
      return fail(`parameter "${k}" butuh min ≤ value ≤ max (mm, 0–10000)`)
    const step = num(p.step, 1, 1000) ? p.step : 10
    cleanParams[k] = { label: String(p.label || k).slice(0, 40), unit: 'mm', min: p.min, max: p.max, step, value: p.value }
    names.add(k)
  }
  const partsIn = Array.isArray(t.parts) ? t.parts : []
  if (partsIn.length === 0 || partsIn.length > 24) return fail('template.parts wajib, 1–24 bagian')
  const partIds = new Set()
  for (const d of partsIn) {
    if (!d || !ID_RE.test(d.id || '') || RESERVED.has(d.id) || partIds.has(d.id)) return fail(`id bagian "${d && d.id}" tidak valid atau dobel (pakai huruf/angka saja, tanpa tanda minus/spasi)`)
    partIds.add(d.id)
  }
  const derived = {}
  for (const [k, e] of Object.entries(t.derived || {})) {
    if (!ID_RE.test(k) || RESERVED.has(k) || names.has(k) || partIds.has(k)) return fail(`nama derived "${k}" tidak valid`)
    const err = checkExpr(e, names, partIds)
    if (err) return fail(`derived ${k}: ${err}`)
    derived[k] = e
    names.add(k)
  }
  const parts = []
  for (const raw of partsIn) {
    // toleran bentuk umum dari model: { panel: { size } } / { panel: {x,y,z} } / { bar: { axis, length } }
    const d = { ...raw }
    if (!d.size && raw.panel) d.size = raw.panel.size ?? raw.panel
    if (raw.bar) { d.axis ??= raw.bar.axis; d.length ??= raw.bar.length }
    const m = mats[d.material]
    if (!m) return fail(`bagian ${d.id}: material "${d.material}" tidak ada di database`)
    if (d.kind !== 'panel' && d.kind !== 'bar') return fail(`bagian ${d.id}: kind harus "panel" atau "bar"`)
    if (m.kind !== d.kind) return fail(`bagian ${d.id}: ${m.name} itu bahan ${m.kind === 'panel' ? 'lembaran' : 'batangan'}, tidak cocok untuk kind "${d.kind}"`)
    const finish = m.finishes.some((f) => f.id === d.finish) ? d.finish : m.finishes[0].id
    const local = new Set([...names, 'm'])
    const chk = (e, where) => { const err = checkExpr(e, local, partIds); return err ? `bagian ${d.id} ${where}: ${err}` : null }
    const out = { id: d.id, name: cleanPartName(String(d.name || d.id).slice(0, 40), materials), kind: d.kind, material: m.id, finish, fields: [] }
    // bentuk: papan box|ellipse|round, batang square|round|spiral (+ coil = diameter lilitan, turns = jumlah putaran)
    if (d.shape != null) {
      const okShapes = d.kind === 'panel' ? ['box', 'ellipse', 'round'] : ['square', 'round', 'spiral']
      if (!okShapes.includes(d.shape)) return fail(`bagian ${d.id}: shape untuk ${d.kind} harus salah satu dari ${okShapes.join('/')}`)
      if (d.shape !== 'box' && d.shape !== 'square') out.shape = d.shape
    }
    if (out.shape === 'spiral') {
      if (d.coil != null) { const e = chk(d.coil, 'coil'); if (e) return fail(e); out.coil = d.coil }
      if (d.turns != null) { const e = chk(d.turns, 'turns'); if (e) return fail(e); out.turns = d.turns }
    }
    if (d.when != null) { const e = chk(d.when, 'when'); if (e) return fail(e); out.when = d.when }
    if (d.kind === 'panel') {
      const sz = d.size || {}
      for (const ax of ['x', 'y', 'z']) {
        if (sz[ax] == null) return fail(`bagian ${d.id}: size.${ax} wajib. Tulis di level bagian: "size": {"x": "...", "y": "...", "z": "..."}`)
        const e = chk(sz[ax], `size.${ax}`); if (e) return fail(e)
      }
      out.size = { x: sz.x, y: sz.y, z: sz.z }
    } else {
      if (!['x', 'y', 'z'].includes(d.axis)) return fail(`bagian ${d.id}: axis harus x/y/z`)
      const e = chk(d.length, 'length'); if (e) return fail(e)
      out.axis = d.axis; out.length = d.length
    }
    if (d.repeat != null) {
      const r = d.repeat
      if (typeof r !== 'object' || r.count == null) return fail(`bagian ${d.id}: repeat harus {count, step:{x,y,z}}`)
      const e = chk(r.count, 'repeat.count'); if (e) return fail(e)
      const stp = r.step || {}
      for (const ax of ['x', 'y', 'z']) if (stp[ax] != null) { const e2 = chk(stp[ax], `repeat.step.${ax}`); if (e2) return fail(e2) }
      out.repeat = { count: r.count, step: { x: stp.x ?? '0', y: stp.y ?? '0', z: stp.z ?? '0' } }
    }
    const at = Array.isArray(d.at) ? d.at : []
    if (at.length === 0 || at.length > 16) return fail(`bagian ${d.id}: at wajib, 1–16 posisi`)
    out.at = []
    for (const [i, a] of at.entries()) {
      for (const ax of ['x', 'y', 'z']) { const e = chk(a?.[ax], `at[${i}].${ax}`); if (e) return fail(e) }
      out.at.push({ x: a.x, y: a.y, z: a.z, ...(a.label ? { label: String(a.label).slice(0, 30) } : {}) })
    }
    // isian ukuran di panel: hubungkan ke parameter yang disebut AI
    for (const f of Array.isArray(d.params) ? d.params : []) {
      if (cleanParams[f] && cleanParams[f].type !== 'bool') out.fields.push({ label: `${cleanParams[f].label} keseluruhan`, param: f })
    }
    parts.push(out)
  }
  const template = { id: 'ai-' + Date.now().toString(36), name: t.name.trim().slice(0, 40), params: cleanParams, derived, parts, ai: true }

  // uji jalan: hitung semua bagian dengan nilai bawaan, min, dan max parameter
  for (const mode of ['value', 'min', 'max']) {
    let model
    try {
      const st = initialState(template)
      if (mode !== 'value') for (const [k, p] of Object.entries(template.params)) if (p.type !== 'bool') st.params[k] = p[mode]
      model = resolve(template, st, mats)
    } catch (e) { return fail(`rumus error saat dihitung: ${String(e.message || e).slice(0, 120)}`) }
    const bad = []
    let maxY = 0
    for (const p of model.parts) {
      if (!p.active) continue
      for (const i of p.instances) {
        const v = [i.size.x, i.size.y, i.size.z, i.pos.x, i.pos.y, i.pos.z]
        if (v.some((x) => !Number.isFinite(x))) { bad.push(`${p.name}: hasil rumus bukan angka`); continue }
        if (mode === 'value' && [i.size.x, i.size.y, i.size.z].some((x) => x <= 0)) bad.push(`${p.name}: ukuran 0/minus`)
        if (mode === 'value' && i.pos.y - i.size.y / 2 < -5) bad.push(`${p.name}: tembus lantai (y bawah ${Math.round(i.pos.y - i.size.y / 2)} mm)`)
        maxY = Math.max(maxY, i.pos.y + i.size.y / 2)
      }
    }
    if (mode === 'value') {
      // bagian tidak boleh saling tembus (kecuali menempel ≤ 3 mm): mencegah bantalan masuk ke lengan, dsb.
      const boxes = []
      for (const p of model.parts) if (p.active) for (const i of p.instances) boxes.push({ n: p.name + (p.instances.length > 1 ? ` #${i.idx + 1}` : ''), i })
      for (let a = 0; a < boxes.length && bad.length < 4; a++) for (let b = a + 1; b < boxes.length && bad.length < 4; b++) {
        const A = boxes[a].i, B = boxes[b].i
        const ov = ['x', 'y', 'z'].map((k) => Math.min(A.pos[k] + A.size[k] / 2, B.pos[k] + B.size[k] / 2) - Math.max(A.pos[k] - A.size[k] / 2, B.pos[k] - B.size[k] / 2))
        if (ov.every((o) => o > 3)) bad.push(`${boxes[a].n} tembus ke ${boxes[b].n} (${ov.map((o) => Math.round(o)).join('×')} mm)`)
      }
    }
    const total = model.parts.reduce((n, p) => n + (p.active ? p.instances.length : 0), 0)
    if (total > 240) return fail(`dengan parameter ${mode}: ${total} potongan, maksimal 240. Perbesar jarak kisi (repeat.step) atau kurangi count`)
    if (bad.length) return fail(`dengan parameter ${mode}: ${bad.slice(0, 4).join('; ')}. Atur ukuran/posisi supaya bagian hanya menempel, tidak saling masuk`)
    // stabil: titik tumpu di lantai harus menyebar minimal setengah ukuran luar di kedua arah (mencegah 2 kaki segaris / 1 kaki tanpa alas)
    const st = stability(model)
    if (st) return fail(`dengan parameter ${mode}: ${st}`)
    if (mode === 'value' && maxY > 4000) return fail('tinggi desain lebih dari 4 m, cek rumus posisi y')
  }
  return { ok: true, template }
}

/** Cek terguling: bentang tumpuan di lantai vs ukuran luar. Mengembalikan pesan error atau null. */
export function stability(model) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  let fx0 = Infinity, fx1 = -Infinity, fz0 = Infinity, fz1 = -Infinity, n = 0
  for (const p of model.parts) if (p.active) for (const i of p.instances) {
    const lo = { x: i.pos.x - i.size.x / 2, z: i.pos.z - i.size.z / 2 }, hi = { x: i.pos.x + i.size.x / 2, z: i.pos.z + i.size.z / 2 }
    x0 = Math.min(x0, lo.x); x1 = Math.max(x1, hi.x); z0 = Math.min(z0, lo.z); z1 = Math.max(z1, hi.z)
    if (i.pos.y - i.size.y / 2 <= 5) { n++; fx0 = Math.min(fx0, lo.x); fx1 = Math.max(fx1, hi.x); fz0 = Math.min(fz0, lo.z); fz1 = Math.max(fz1, hi.z) }
  }
  if (!n) return 'tidak ada bagian yang menyentuh lantai (y bawah = 0)'
  const W = x1 - x0, D = z1 - z0, sw = fx1 - fx0, sd = fz1 - fz0
  const bad = []
  if (sw < 0.5 * W) bad.push(`arah panjang ${Math.round(sw)} dari ${Math.round(W)} mm`)
  if (sd < 0.5 * D) bad.push(`arah dalam ${Math.round(sd)} dari ${Math.round(D)} mm`)
  return bad.length ? `tidak stabil, bisa terguling: tumpuan di lantai cuma ${bad.join(' dan ')}. Sebar kaki ke sudut-sudut (misalnya 4 kaki) atau tambah alas lebar` : null
}

/** Nama bagian tanpa nama material/finishing, karena material bisa diganti belakangan ("Papan rak jati" → "Papan rak"). */
export function cleanPartName(name, materials) {
  const words = new Set()
  for (const m of materials) {
    const w = m.name.toLowerCase().split(/[^a-z0-9]+/i).filter(Boolean)
    if (w[0] && w[0].length > 2) words.add(w[0])
    for (const f of m.finishes ?? []) for (const x of String(f.name).toLowerCase().split(/[^a-z]+/)) if (x.length > 3) words.add(x)
  }
  for (const x of ['hitam', 'putih', 'gold', 'emas', 'abu', 'coklat', 'cokelat', 'krem', 'hijau', 'merah', 'biru', 'natural', 'walnut', 'oak', 'wpc', 'acp', 'aluminium']) words.add(x)
  // kata umum yang juga dipakai sebagai nama bagian, jangan dibuang
  for (const x of ['papan', 'plat', 'panel', 'lembar', 'batang', 'kayu', 'teak']) words.delete(x)
  const kept = String(name).split(/\s+/).filter((t) => !words.has(t.toLowerCase().replace(/[^a-z0-9]/g, '')))
  const out = kept.join(' ').trim()
  return out ? out[0].toUpperCase() + out.slice(1) : String(name)
}

/** Petunjuk untuk AI: format template + contoh singkat */
export const TEMPLATE_GUIDE = `FORMAT create_design.template (satuan mm, sumbu: x=panjang kiri-kanan, y=tinggi dari lantai (0=lantai), z=dalam depan-belakang, pusat furnitur di x=0,z=0):
- name: nama furnitur.
- params: {W:{label:"Panjang",min,max,step,value}, D:{...}, H:{...}, ...} (angka mm), atau {type:"bool",label,value}.
- derived: {nama: "rumus"} nilai bantu, boleh pakai parameter, derived sebelumnya, P.<idBagian>.m.t (tebal lembaran) / P.<idBagian>.m.p (profil batang).
- parts: [{id, name, kind:"panel"|"bar", material:<id material DB>, finish:<id finishing>, params:["W","D"] (parameter yang relevan untuk diedit),
    kalau kind "panel": "size": {"x": rumus, "y": rumus, "z": rumus}   (langsung di objek bagian),
    kalau kind "bar": "axis": "x"|"y"|"z", "length": rumus   (langsung di objek bagian; tebal profil ikut material),
    "at": [{x,y,z,label}] posisi TITIK TENGAH tiap salinan (rumus), when:"namaBool" opsional}]
  Contoh bagian: {"id":"seat","name":"Dudukan","kind":"panel","material":"busa150","finish":"linen-abu","params":["W"],"size":{"x":"W-360","y":"ct","z":"D-200"},"at":[{"x":"0","y":"leg+bt+ct/2","z":"100"}]}
- Rumus: angka, + - * / ( ) ? :, perbandingan, Math.min/max/abs/round, nama parameter/derived, m.t/m.p (material bagian itu). Tanpa kutip di dalam rumus.
- Bagian kembar (4 kaki) = satu part dengan 4 posisi di at.
- BENTUK (opsional "shape"): papan "box" (bawaan) | "ellipse" (oval; size x/z = diameter panjang/pendek) | "round" (bulat, x=z).
  Batang "square" (bawaan) | "round" (pipa bulat) | "spiral" (heliks/ulir di sepanjang sumbu; tambah "coil": diameter lilitan mm (mis. "120"), "turns": jumlah putaran (mis. "5")).
  Bagian oval/bulat: kaki taruh di dalam bentuk oval (bukan di sudut kotak), mis. x = ±(W/2 - 150) pada z = 0, atau ±W*0.3 & ±D*0.3.
  Spiral: pakai material batang bulat yang bisa ditekuk (mis. pejal16), coil 120-200 mm, turns 4-8. Jangan pakai hollow kotak untuk spiral.
- Jumlah kaki: "kaki-kaki"/"kaki-kakinya" = jamak → buat 4 kaki (kecuali user menyebut jumlah lain). Kalau cuma satu kaki tengah, WAJIB tambah alas bulat lebar (papan shape round di lantai, diameter ≥ 60% lebar meja) supaya stabil.
- Kisi-kisi / bilah berulang / rak bertingkat: pakai "repeat": {"count": "rumus jumlah", "step": {"x":"0","y":"jarak","z":"0"}} di level bagian; tiap posisi at diulang count kali bergeser step. Jumlah boleh ikut ukuran, mis. count "Math.floor((H - 60) / 70)". Bilah tipis (kisi WPC/plat) = kind panel. Total potongan maks 240.
- Nama bagian TANPA nama material/warna (material bisa diganti): "Papan rak", bukan "Papan rak jati".
- Ukuran yang disebut user = ukuran LUAR total (termasuk pintu, top, kaki). Mis. lemari 100x60x200: pintu masuk dalam kedalaman 600, bukan menambah jadi 618.
- Harus stabil: bagian yang menyentuh lantai harus menyebar ≥ 50% panjang DAN ≥ 50% dalam furnitur (kaki di sudut-sudut, atau alas lebar).
- Pastikan bagian saling menempel (tidak melayang), tidak tembus lantai (y tengah = tinggi/2 untuk benda di lantai).
- Bagian struktur (rangka/papan penopang kayu) taruh DI BELAKANG atau DI BAWAH busa/jok, jangan menutupi sisi depan/atas yang terlihat. Bagian tidak boleh saling tembus; hitung posisi supaya hanya menempel.
- id bagian huruf/angka saja (mis. backframe, bukan back-frame).
CONTOH sofa 2 dudukan: params W(1600-2400, 1900), D(800-1000, 900), H(700-900, 800), seatH(380-480, 420);
derived: leg:"150", bt:"P.base.m.t", ct:"P.seat.m.t", arm:"180";
parts: base panel multiplek size {x:"W",y:"bt",z:"D"} at [{x:"0",y:"leg + bt/2",z:"0"}];
legs bar axis y length "leg" at 4 sudut {x:"W/2-60",y:"leg/2",z:"D/2-60"} dst (material jati50);
seat panel busa150 size {x:"W - 2*arm",y:"ct",z:"D - 200"} at [{x:"0",y:"leg+bt+ct/2",z:"100"}] (dudukan bisa 2 salinan: x "-(W-2*arm)/4" dan "(W-2*arm)/4", lebar "(W-2*arm)/2");
back panel busa150 size {x:"W - 2*arm",y:"H - leg - bt",z:"ct"} at [{x:"0",y:"leg+bt+(H-leg-bt)/2",z:"-D/2+ct/2"}];
arms panel busa150 size {x:"arm",y:"seatH + 180 - leg",z:"D"} at kiri {x:"-W/2+arm/2",...} kanan {x:"W/2-arm/2",...}.`
