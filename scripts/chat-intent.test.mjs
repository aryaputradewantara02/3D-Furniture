// Tes penjaga maksud chat AI (runTurn) dengan model palsu: node scripts/chat-intent.test.mjs
// Membuktikan: permintaan senjata ("katana Jepang") dijawab jujur tanpa desain/proyek, template meja tidak jadi
// bawaan untuk benda lain, nama proyek tidak diisi diam-diam tanpa desain, dan alur furnitur/foto/edit tetap jalan.
import assert from 'node:assert/strict'
import { MATERIALS, TEMPLATE } from '../src/editor/data.js'
import { initialState } from '../src/editor/engine.js'
import { runTurn, requestIntent, WEAPON_REPLY } from '../src/editor/chat.ts'

let fails = 0
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++ }

// ---------- model palsu: tiap ronde dijawab oleh fungsi skrip, permintaan dicatat ----------
let script = [], seen = []
globalThis.fetch = async (url, init) => {
  const u = String(url)
  if (u === '/api/client-log') return new Response('', { status: 204 })
  if (u === '/api/chat') {
    const body = JSON.parse(init.body)
    seen.push(body)
    const step = script.shift()
    if (!step) throw new Error('model dipanggil lebih dari skrip')
    const out = step(body)
    globalThis.__last = out
    return new Response(JSON.stringify({ job: '00000000-0000-0000-0000-000000000000' }), { status: 202 })
  }
  if (u.startsWith('/api/chat/')) return new Response(JSON.stringify({ status: 'done', ...globalThis.__last }), { status: 200 })
  throw new Error('fetch tak terduga ' + u)
}
// polling runTurn menunggu 1,2 dtk per ronde; percepat setTimeout supaya tes cepat
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms ?? 0, 5), ...a)

const call = (name, args, id = name) => ({ id, name, arguments: JSON.stringify(args) })
const reply = (content, ...calls) => () => ({ content, tool_calls: calls })
const toolNames = (b) => b.tools.map((t) => t.name)
const s0 = initialState(TEMPLATE)
const meta = { name: '', client: '' }
const run = async (text, steps, { state = s0, started = false, project = meta, api = [], image } = {}) => {
  script = [...steps]; seen = []
  const r = await runTurn(api, text, state, started, project, undefined, image)
  ok(script.length === 0, `skrip model "${text}" habis terpakai (${steps.length} ronde)`)
  return r
}
const rack = {
  name: 'Rak buku 3 susun',
  params: { W: { label: 'Lebar', min: 600, max: 1200, step: 10, value: 800 }, H: { label: 'Tinggi', min: 600, max: 1800, step: 10, value: 1000 } },
  derived: { t: 'P.shelf.m.t' },
  parts: [
    { id: 'side', name: 'Sisi', kind: 'panel', material: 'mpl18', finish: 'natural', size: { x: 't', y: 'H', z: '300' }, at: [{ x: '-W/2', y: 'H/2', z: '0' }, { x: 'W/2', y: 'H/2', z: '0' }] },
    { id: 'shelf', name: 'Papan rak', kind: 'panel', material: 'mpl18', finish: 'natural', params: ['W'], size: { x: 'W - 2*t', y: 't', z: '300' },
      at: [{ x: '0', y: 't/2', z: '0' }, { x: '0', y: 'H/2', z: '0' }, { x: '0', y: 'H - t/2', z: '0' }] },
  ],
}

// 1. klasifikasi teks (tanpa model)
for (const [t, want] of [
  ['katana Jepang', 'weapon'], ['buatkan pedang samurai', 'weapon'], ['desain pistol mainan', 'weapon'], ['bikin pisau dapur', 'weapon'],
  ['rak pajang katana 3 susun', 'weapon-holder'], ['dudukan katana dari jati', 'weapon-holder'], ['rak pisau dapur', 'weapon-holder'],
  ['meja kerja 140x70', 'other'], ['sofa 2 dudukan linen', 'other'], ['rak buku 80 cm', 'other'], ['Pak Gunawan minta bangku gunung', 'other'],
  ['lemari bombay', 'other'], ['papan bilah kayu untuk kisi-kisi', 'other'],
]) ok(requestIntent(t) === want, `requestIntent("${t}") = ${requestIntent(t)} (harus ${want})`)

// 2. reproduksi bug: "katana Jepang" → jawaban jujur, tidak memanggil model, tidak ada desain/proyek
{
  const r = await run('katana Jepang', [])
  ok(seen.length === 0, 'model tidak dipanggil untuk permintaan senjata')
  ok(r.started === false && r.state === s0 && r.changes.length === 0 && r.errors.length === 0, 'desain tidak dimulai (bukan meja, bukan apa pun)')
  ok(r.project.name === '' && r.project.client === '', 'nama/klien proyek tidak diisi')
  ok(r.text === WEAPON_REPLY && /tidak bisa merancang katana/.test(r.text) && /Belum ada desain/.test(r.text), 'jawaban jujur: ' + r.text)
  ok(!/\d+\s*(mm|cm)|baja|tempa|asah/i.test(r.text), 'tidak ada ukuran/bahan/cara membuat senjata di jawaban')
  ok(r.api.length === 2 && r.api[1].role === 'assistant' && r.api[1].content === WEAPON_REPLY, 'riwayat chat berisi jawaban penolakan')
  // juga saat desain meja sudah berjalan: desain tidak disentuh
  const r2 = await run('ganti jadi pedang samurai', [], { started: true, project: { name: 'Meja rapat', client: 'PT X' } })
  ok(seen.length === 0 && r2.state === s0 && r2.started === true && r2.project.name === 'Meja rapat', 'senjata saat desain berjalan: desain & proyek tetap')
}

// 3. template meja bukan bawaan: start_design tidak ditawarkan dan ditolak kalau dipanggil untuk non-meja
{
  const r = await run('bikin rak buku 80 cm', [
    (b) => { ok(!toolNames(b).includes('start_design'), 'start_design tidak ditawarkan untuk rak buku: ' + toolNames(b).join(',')); return { content: '', tool_calls: [call('start_design', { template: TEMPLATE.id, name: 'Meja' })] } },
    (b) => { ok(/ERROR: start_design hanya untuk meja/.test(b.messages.at(-1).content), 'model menerima ERROR start_design'); return { content: '', tool_calls: [call('create_design', { template: rack, name: 'Rak buku 80 cm' })] } },
    reply('Rak buku 3 susun sudah dibuat.'),
  ])
  ok(r.started && r.state.tpl?.name === 'Rak buku 3 susun' && !r.changes.some((c) => /Meja/i.test(c)), 'hasil rak buku, bukan meja: ' + r.changes.join(' | '))
  ok(r.project.name === 'Rak buku 80 cm', 'nama proyek dari create_design')
}
{
  // benda bukan furnitur, model menjawab jujur tanpa tool → tidak ada perubahan
  const r = await run('mobil sport merah', [
    (b) => { ok(!toolNames(b).includes('start_design'), 'start_design tidak ditawarkan untuk mobil'); ok(/BATAS: InCAD hanya untuk furnitur/.test(b.context), 'konteks memuat aturan BATAS'); return { content: 'Maaf, mobil tidak bisa dibuat di InCAD; belum ada desain yang dibuat.', tool_calls: [] } },
  ])
  ok(!r.started && r.changes.length === 0 && r.state === s0, 'mobil: tidak ada desain')
}

// 4. tidak ada proyek diam-diam: nama dari set_project_info tanpa desain dibuang kalau user tidak menamai proyek
{
  const r = await run('mobil sport merah', [
    () => ({ content: '', tool_calls: [call('set_project_info', { name: 'Mobil sport merah' })] }),
    (b) => { ok(/ERROR: belum ada desain, nama proyek tidak diisi/.test(b.messages.at(-1).content), 'set_project_info tanpa desain dibalas ERROR ke model'); return { content: 'Maaf, mobil tidak bisa dibuat di InCAD.', tool_calls: [] } },
  ])
  ok(!r.started && r.project.name === '' && r.project.client === '', 'set_project_info tanpa desain tidak mengisi nama proyek: ' + JSON.stringify(r.project))
  const r2 = await run('nama proyeknya Lobby A, klien PT Intek', [
    () => ({ content: '', tool_calls: [call('set_project_info', { name: 'Lobby A', client: 'PT Intek' })] }),
    reply('Nama proyek Lobby A untuk PT Intek sudah dicatat.'),
  ])
  ok(r2.project.name === 'Lobby A' && r2.project.client === 'PT Intek', 'user memang menamai proyek → nama tetap dipakai')
  // model mencoba create_design / set_project_info bernama senjata
  const r3 = await run('bikin pajangan dinding', [
    () => ({ content: '', tool_calls: [call('create_design', { template: { ...rack, name: 'Katana dekoratif' }, name: 'Katana dekoratif' })] }),
    (b) => { ok(/tidak merancang senjata/.test(b.messages.at(-1).content), 'create_design bernama senjata ditolak'); return { content: 'Maaf, aku tidak bisa membuat senjata.', tool_calls: [] } },
  ])
  ok(!r3.started && r3.changes.length === 0, 'desain senjata tidak dibuat')
}

// 5. rak pajang katana: furnitur boleh, senjatanya tidak dimodelkan
{
  const holder = { ...rack, name: 'Rak pajang katana', parts: [...rack.parts] }
  const r = await run('rak pajang katana 3 susun', [
    (b) => { ok(/PERMINTAAN SAH/.test(b.context) && !/BATAS:/.test(b.context), 'konteks memberi catatan furnitur saja'); ok(!toolNames(b).includes('start_design'), 'start_design tidak ditawarkan');
      return { content: '', tool_calls: [call('create_design', { template: { ...holder, parts: [...holder.parts, { ...rack.parts[1], id: 'blade', name: 'Katana' }] }, name: 'Rak pajang katana' })] } },
    (b) => { ok(/ERROR: InCAD tidak merancang senjata/.test(b.messages.at(-1).content), 'bagian bernama "Katana" ditolak'); return { content: '', tool_calls: [call('create_design', { template: holder, name: 'Rak pajang katana' })] } },
    reply('Rak pajang katana 3 susun sudah dibuat.'),
  ])
  ok(r.started && r.state.tpl.name === 'Rak pajang katana' && r.state.tpl.parts.every((p) => p.name !== 'Katana'), 'rak pajang dibuat tanpa bagian katana')
}

// 6. regresi: meja kerja, edit, foto
{
  const r = await run('Bikin meja kerja 140x70 cm, papan HMR putih', [
    (b) => { ok(toolNames(b).includes('start_design'), 'start_design ditawarkan untuk meja'); return { content: '', tool_calls: [call('start_design', { template: TEMPLATE.id, name: 'Meja kerja 140×70' })] } },
    (b) => { ok(toolNames(b).includes('set_params'), 'tools desain aktif setelah mulai'); return { content: '', tool_calls: [call('set_params', { W: 1400, D: 700 })] } },
    reply('Meja kerja 140×70 cm sudah dibuat.'),
  ])
  ok(r.started && r.state.params.W === 1400 && r.state.params.D === 700 && r.project.name === 'Meja kerja 140×70', 'meja kerja 140×70 jadi: ' + r.changes.join(' | '))
  const e = await run('lebarin jadi 160 cm', [
    (b) => { ok(toolNames(b).includes('start_design'), 'edit meja berjalan: start_design tetap tersedia'); return { content: '', tool_calls: [call('set_params', { W: 1600 })] } },
    reply('Panjang jadi 160 cm.'),
  ], { state: r.state, started: true, project: r.project, api: r.api })
  ok(e.state.params.W === 1600 && e.project.name === 'Meja kerja 140×70', 'edit lewat chat tetap jalan')
  const swap = await run('ganti jadi rak buku', [
    () => ({ content: '', tool_calls: [call('create_design', { template: rack, name: 'Rak' })] }),
    reply('Sudah.'),
  ], { state: e.state, started: true, project: e.project, api: e.api })
  ok(swap.state.tpl?.name === 'Rak buku 3 susun', 'ganti ke desain susunan AI dari desain meja')
  const img = 'data:image/png;base64,iVBORw0KGgo='
  const p = await run('buat seperti foto ini', [
    (b) => { ok(toolNames(b).includes('start_design'), 'foto: start_design boleh (foto bisa meja)'); ok(Array.isArray(b.messages.at(-1).content), 'foto dikirim ke model'); return { content: '', tool_calls: [call('start_design', { template: TEMPLATE.id, name: 'Meja dari foto' })] } },
    reply('Meja dari foto sudah dibuat.'),
  ], { image: img })
  ok(p.started && p.project.name === 'Meja dari foto' && typeof p.api[0].content === 'string' && /foto referensi dilampirkan/.test(p.api[0].content), 'foto: desain jadi, riwayat tanpa gambar')
}

console.log(fails ? `\n${fails} FAIL` : '\nALL PASS')
process.exitCode = fails ? 1 : 0
