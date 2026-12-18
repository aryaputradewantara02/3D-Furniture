// Tes validator template buatan AI: node scripts/ai-template.test.mjs
import { validateTemplate, checkExpr } from '../src/editor/ai-template.js'
import { MATERIALS } from '../src/editor/data.js'
import { applyToolCall, buildTools } from '../src/editor/ai-tools.js'
import { initialState, resolve } from '../src/editor/engine.js'
let fails = 0
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++ }

const sofa = {
  name: 'Sofa kotak 2 dudukan',
  params: { W: { label: 'Panjang', min: 1600, max: 2400, step: 10, value: 1900 }, D: { label: 'Dalam', min: 800, max: 1000, step: 10, value: 900 },
    H: { label: 'Tinggi', min: 700, max: 900, step: 10, value: 800 } },
  derived: { leg: '150', bt: 'P.base.m.t', ct: 'P.seat.m.t', arm: '180', sw: '(W - 2*arm)/2' },
  parts: [
    { id: 'base', name: 'Alas', kind: 'panel', material: 'mpl18', finish: 'natural', params: ['W', 'D'], size: { x: 'W', y: 'bt', z: 'D' }, at: [{ x: '0', y: 'leg + bt/2', z: '0' }] },
    { id: 'legs', name: 'Kaki', kind: 'bar', axis: 'y', material: 'jati50', length: 'leg', at: [
      { x: '-W/2+60', y: 'leg/2', z: '-D/2+60' }, { x: 'W/2-60', y: 'leg/2', z: '-D/2+60' }, { x: '-W/2+60', y: 'leg/2', z: 'D/2-60' }, { x: 'W/2-60', y: 'leg/2', z: 'D/2-60' }] },
    { id: 'seat', name: 'Dudukan', kind: 'panel', material: 'busa150', finish: 'linen-abu', size: { x: 'sw', y: 'ct', z: 'D - 200' },
      at: [{ x: '-sw/2', y: 'leg+bt+ct/2', z: '100' }, { x: 'sw/2', y: 'leg+bt+ct/2', z: '100' }] },
    { id: 'back', name: 'Sandaran', kind: 'panel', material: 'busa150', size: { x: 'W - 2*arm', y: 'H - leg - bt', z: '200' }, at: [{ x: '0', y: 'leg+bt+(H-leg-bt)/2', z: '-D/2+100' }] },
    { id: 'arms', name: 'Lengan', kind: 'panel', material: 'busa150', size: { x: 'arm', y: 'H - 150 - leg - bt', z: 'D' },
      at: [{ x: '-W/2+arm/2', y: 'leg+bt+(H-150-leg-bt)/2', z: '0', label: 'kiri' }, { x: 'W/2-arm/2', y: 'leg+bt+(H-150-leg-bt)/2', z: '0', label: 'kanan' }] },
  ],
}
const r = validateTemplate(sofa, MATERIALS)
ok(r.ok, 'sofa contoh lolos validasi ' + (r.error || ''))
if (r.ok) {
  const tools = buildTools(r.template, MATERIALS)
  ok(tools.some((t) => t.name === 'set_params'), 'tools dibangkitkan dari template AI')
  const st = initialState(r.template)
  const a = applyToolCall(r.template, MATERIALS, st, 'set_params', { W: 2200 })
  ok(a.ok && a.state.params.W === 2200, 'set_params jalan di template AI')
  const b = applyToolCall(r.template, MATERIALS, st, 'set_part_finish', { part: 'seat', finish: 'beludru-hijau' })
  ok(b.ok, 'ganti finishing kain dudukan')
  const c = applyToolCall(r.template, MATERIALS, st, 'set_part_material', { part: 'seat', material: 'hollow40' })
  ok(!c.ok, 'tolak besi untuk dudukan: ' + c.error)
}

const names = new Set(['W', 'D']), parts = new Set(['top'])
for (const bad of ['constructor', 'W; alert(1)', 'fetch(1)', 'W["x"]', '`x`', 'W = 3', 'this.x', 'P.top.constructor', 'Math.random()', 'window.location', 'W.toString()', '"a"']) {
  ok(checkExpr(bad, names, parts) !== null, `tolak rumus berbahaya: ${bad}`)
}
for (const good of ['W/2 - 30', 'W > 1000 ? 3 : 2', 'Math.max(W, D) - P.top.m.t', 'D === 600 ? 1 : 0', '0.5*W']) {
  ok(checkExpr(good, names, parts) === null, `terima rumus wajar: ${good}`)
}
const melayang = JSON.parse(JSON.stringify(sofa)); melayang.parts[1].at[0].y = '-500'
ok(!validateTemplate(melayang, MATERIALS).ok, 'tolak bagian tembus lantai')
const salahMat = JSON.parse(JSON.stringify(sofa)); salahMat.parts[0].material = 'marmer-x'
ok(/tidak ada di database/.test(validateTemplate(salahMat, MATERIALS).error), 'tolak material di luar database')
// stabilitas: 2 kaki segaris di tengah (meja oval) ditolak, 4 kaki di sudut diterima
const meja = (at) => ({ name: 'Meja oval', params: { W: { label: 'Panjang', min: 1000, max: 2000, step: 10, value: 1400 }, D: { label: 'Lebar', min: 600, max: 1000, step: 10, value: 800 }, H: { label: 'Tinggi', min: 700, max: 800, step: 10, value: 750 } },
  derived: { tt: 'P.top.m.t' },
  parts: [{ id: 'top', name: 'Top meja kaca oval', kind: 'panel', material: 'kaca10', shape: 'ellipse', size: { x: 'W', y: 'tt', z: 'D' }, at: [{ x: '0', y: 'H - tt/2', z: '0' }] },
    { id: 'legs', name: 'Kaki spiral besi hitam', kind: 'bar', axis: 'y', material: 'pejal16', shape: 'spiral', coil: '160', length: 'H - tt', at }] })
const dua = validateTemplate(meja([{ x: '-W/3', y: '(H-tt)/2', z: '0' }, { x: 'W/3', y: '(H-tt)/2', z: '0' }]), MATERIALS)
ok(!dua.ok && /tidak stabil/.test(dua.error), 'tolak meja 2 kaki segaris (bisa terguling): ' + (dua.error || '').slice(0, 90))
const empat = validateTemplate(meja([{ x: '-W/3', y: '(H-tt)/2', z: '-D/4' }, { x: 'W/3', y: '(H-tt)/2', z: '-D/4' }, { x: '-W/3', y: '(H-tt)/2', z: 'D/4' }, { x: 'W/3', y: '(H-tt)/2', z: 'D/4' }]), MATERIALS)
ok(empat.ok, 'terima meja 4 kaki menyebar ' + (empat.error || ''))
ok(empat.ok && empat.template.parts[0].name === 'Top meja oval' && empat.template.parts[1].name === 'Kaki spiral', `nama bagian tanpa material: "${empat.template?.parts.map((p) => p.name).join('", "')}"`)
// repeat: cover AC dengan kisi WPC yang jumlahnya ikut tinggi
const coverAC = { name: 'Cover AC outdoor', params: { W: { label: 'Panjang', min: 700, max: 1200, step: 10, value: 900 }, D: { label: 'Dalam', min: 300, max: 600, step: 10, value: 400 }, H: { label: 'Tinggi', min: 500, max: 900, step: 10, value: 700 } },
  derived: { p: 'P.tiang.m.p', gap: '70' },
  parts: [
    { id: 'tiang', name: 'Tiang', kind: 'bar', axis: 'y', material: 'hollow20', finish: 'hitam', length: 'H', at: [{ x: '-W/2+p/2', y: 'H/2', z: '-D/2+p/2' }, { x: 'W/2-p/2', y: 'H/2', z: '-D/2+p/2' }, { x: '-W/2+p/2', y: 'H/2', z: 'D/2-p/2' }, { x: 'W/2-p/2', y: 'H/2', z: 'D/2-p/2' }] },
    { id: 'atap', name: 'Atap', kind: 'panel', material: 'aluplat2', finish: 'hitam', size: { x: 'W', y: 'P.atap.m.t', z: 'D' }, at: [{ x: '0', y: 'H + P.atap.m.t/2', z: '0' }] },
    { id: 'kisi', name: 'Kisi depan', kind: 'panel', material: 'wpc20', finish: 'teak', size: { x: 'W - 2*p', y: '50', z: 'P.kisi.m.t' },
      repeat: { count: 'Math.floor((H - 40) / gap)', step: { x: '0', y: 'gap', z: '0' } }, at: [{ x: '0', y: '60', z: 'D/2 - p/2' }] },
  ] }
const cv = validateTemplate(coverAC, MATERIALS)
ok(cv.ok, 'cover AC dengan kisi berulang lolos ' + (cv.error || ''))
if (cv.ok) {
  const n = (H) => { const st = initialState(cv.template); st.params.H = H; return resolve(cv.template, st, Object.fromEntries(MATERIALS.map((m) => [m.id, m]))).parts.find((p) => p.id === 'kisi').instances.length }
  ok(n(700) === 9 && n(900) === 12, `jumlah kisi ikut tinggi: H700 → ${n(700)} bilah, H900 → ${n(900)} bilah`)
}
const kebanyakan = JSON.parse(JSON.stringify(coverAC)); kebanyakan.parts[2].repeat.count = '80'; kebanyakan.parts[2].at = Array.from({ length: 4 }, (_, i) => ({ x: '0', y: String(60 + i), z: `${i * 30}` }))
ok(!validateTemplate(kebanyakan, MATERIALS).ok, 'tolak potongan berlebihan (> 240)')
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS')
process.exitCode = fails ? 1 : 0
