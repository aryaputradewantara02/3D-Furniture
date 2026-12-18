// Tes lapisan tools AI: node scripts/ai-tools.test.mjs
// Membuktikan: (1) tools dibangkitkan dari config, (2) panggilan divalidasi, (3) config baru langsung terbaca.
import assert from 'node:assert/strict'
import { MATERIALS, TEMPLATE } from '../src/editor/data.js'
import { initialState, resolve } from '../src/editor/engine.js'
import { applyToolCall, applyToolCalls, buildTools, describeForAI } from '../src/editor/ai-tools.js'

const mats = Object.fromEntries(MATERIALS.map((m) => [m.id, m]))
const s0 = initialState(TEMPLATE)
const tools = buildTools(TEMPLATE, MATERIALS)
const byName = Object.fromEntries(tools.map((t) => [t.name, t]))

// 1. tools dari config
assert.deepEqual(Object.keys(byName).sort(), ['merge_part', 'set_material_option', 'set_params', 'set_part_finish', 'set_part_material', 'set_part_option', 'split_part'])
assert.deepEqual(Object.keys(byName.set_params.parameters.properties), Object.keys(TEMPLATE.params))
assert.equal(byName.set_params.parameters.properties.W.maximum, 3000)
assert.ok(byName.set_material_option.parameters.properties.key.enum.includes('tepi'), 'isian kaca "tepi" terbaca')
assert.ok(byName.set_part_option.description.includes('ujung'), 'isian kaki "ujung" terbaca')
for (const t of tools) JSON.stringify(t) // harus bisa diserialisasi untuk API LLM
console.log('tools:', tools.map((t) => t.name).join(', '))

// 2. skenario chat: "lebarin 20 cm, papannya ganti kaca facet, kaki pakai adjuster, kaki kanan depan kayu jati"
const r = applyToolCalls(TEMPLATE, MATERIALS, s0, [
  { name: 'set_params', args: { W: s0.params.W + 200 } },
  { name: 'set_part_material', args: { part: 'top', material: 'kaca10' } },
  { name: 'set_material_option', args: { part: 'top', key: 'tepi', value: 'facet' } },
  { name: 'set_part_option', args: { part: 'kaki', key: 'ujung', value: 'adjuster' } },
  { name: 'split_part', args: { part: 'kaki', index: 3, material: 'jati50' } },
])
assert.ok(r.ok, r.error)
console.log('chat 1 →', r.summaries.join(' | '))
assert.equal(r.state.params.W, 1400)
assert.equal(r.state.parts.top.material, 'kaca10')
assert.equal(r.state.parts.top.mopts.kaca10.m_tepi, 'facet')
assert.equal(r.state.parts.kaki.opts.o_ujung, 'adjuster')
assert.equal(r.state.parts.kaki.overrides[3].material, 'jati50')
assert.equal(s0.params.W, 1200, 'state asli tidak berubah')
const model = resolve(TEMPLATE, r.state, mats)
assert.equal(model.parts.find((p) => p.id === 'top').instances[0].size.x, 1400, '3D ikut berubah')

// 3. permintaan yang tidak sah ditolak dengan alasan yang bisa diteruskan AI ke user
const bad = [
  ['set_params', { W: 5000 }, /600–3000/],
  ['set_part_material', { part: 'top', material: 'hollow40' }, /batangan, tidak cocok/],
  ['set_part_material', { part: 'top', material: 'marmer' }, /tidak ada di database/],
  ['set_material_option', { part: 'top', key: 'tepi', value: 'facet' }, /tidak punya isian/], // top masih HMR
  ['set_part_finish', { part: 'kaki', finish: 'pink' }, /Pilihan: hitam, putih, gold/],
  ['split_part', { part: 'kaki', index: 9 }, /posisi 0–3/],
]
for (const [n, a, re] of bad) {
  const x = applyToolCall(TEMPLATE, MATERIALS, s0, n, a)
  assert.ok(!x.ok && re.test(x.error), `${n} ${JSON.stringify(a)} → ${x.error}`)
  console.log('ditolak:', x.error)
}
// semua-atau-tidak
const atomic = applyToolCalls(TEMPLATE, MATERIALS, s0, [{ name: 'set_params', args: { W: 1500 } }, { name: 'set_params', args: { H: 9999 } }])
assert.ok(!atomic.ok && atomic.state === s0)

// 4. config baru → AI langsung tahu, tanpa ubah kode
const MARMER = { id: 'marmer20', kind: 'panel', name: 'Marmer 20 mm', t: 20, sheet: [2400, 1200], E: 50000, rho: 2700,
  price: { value: 2500000, unit: 'slab' }, finishes: [{ id: 'carrara', name: 'Carrara putih', color: '#eee' }],
  fields: [{ key: 'poles', label: 'Permukaan', type: 'select', value: 'glossy', options: [{ value: 'glossy', label: 'Glossy' }, { value: 'honed', label: 'Honed (doff)' }] }] }
const M2 = [...MATERIALS, MARMER]
const t2 = buildTools(TEMPLATE, M2)
assert.ok(t2.find((t) => t.name === 'set_part_material').parameters.properties.material.enum.includes('marmer20'))
assert.ok(t2.find((t) => t.name === 'set_material_option').parameters.properties.key.enum.includes('poles'))
const r2 = applyToolCalls(TEMPLATE, M2, s0, [
  { name: 'set_part_material', args: { part: 'top', material: 'marmer20' } },
  { name: 'set_material_option', args: { part: 'top', key: 'poles', value: 'honed' } },
])
assert.ok(r2.ok, r2.error)
console.log('material baru →', r2.summaries.join(' | '))

const desc = describeForAI(TEMPLATE, MATERIALS, r.state)
assert.ok(desc.includes('kanan depan=Kayu jati 50×50') && desc.includes('kaca10'))
console.log('\n--- ringkasan untuk AI ---\n' + desc)
console.log('\nALL PASS')
