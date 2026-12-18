// Lapisan "tools" untuk chatbot AI InCAD.
//
// Prinsip: AI tidak menggambar 3D dan tidak menulis state bebas. AI hanya memanggil tools,
// dan daftar tools + batasannya DIBANGKITKAN DARI CONFIG yang sama dengan panel kanan:
//   template.params  → set_params        (ukuran keseluruhan, min/max/step, on/off)
//   template.parts   → bagian yang boleh disentuh + isian pilihan per bagian (field.type)
//   MATERIALS        → material per jenis bahan, finishing, dan isian khusus material
// Jadi kalau admin menambah material / isian / template, AI otomatis "tahu" tanpa ubah kode.
//
// Format tools mengikuti JSON Schema (dipakai OpenAI/Anthropic/Gemini function calling).
// Setiap panggilan divalidasi di sini sebelum menyentuh state → hasilnya selalu sama dengan
// yang bisa dilakukan user lewat panel. Kunci state sama dengan Editor.tsx:
//   parts[id].opts['o_'+key], parts[id].mopts[materialId]['m_'+key], overrides[idx].opts['m_'+key]

const clone = (o) => JSON.parse(JSON.stringify(o))

function fieldSchema(f) {
  switch (f.type) {
    case 'number': return { type: 'number', minimum: f.min, maximum: f.max, description: f.label + (f.unit ? ` (${f.unit})` : '') }
    case 'boolean': return { type: 'boolean', description: f.label }
    case 'text': return { type: 'string', description: f.label }
    default: return { type: 'string', enum: f.options.map((o) => o.value), description: `${f.label}: ` + f.options.map((o) => `${o.value}=${o.label}`).join(', ') }
  }
}

function checkField(f, v) {
  if (f.type === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v)) return `${f.label} harus angka`
    if (v < f.min || v > f.max) return `${f.label} harus ${f.min}–${f.max}${f.unit ? ' ' + f.unit : ''}`
    return null
  }
  if (f.type === 'boolean') return typeof v === 'boolean' ? null : `${f.label} harus ya/tidak`
  if (f.type === 'text') return typeof v === 'string' ? null : `${f.label} harus teks`
  return f.options.some((o) => o.value === v) ? null : `${f.label} harus salah satu dari: ${f.options.map((o) => o.value).join(', ')}`
}

const paramField = (k, p) => p.type === 'bool'
  ? { key: k, label: p.label, type: 'boolean' }
  : { key: k, label: p.label, type: 'number', unit: p.unit, min: p.min, max: p.max, step: p.step }
const partOptionFields = (def) => (def.fields ?? []).filter((f) => f.type && f.key)

/** Ringkasan config + desain saat ini untuk prompt AI (teks pendek, bukan seluruh data). */
export function describeForAI(template, materials, state) {
  const mats = Object.fromEntries(materials.map((m) => [m.id, m]))
  const lines = [`Furnitur: ${template.name} (template ${template.id})`, 'Ukuran keseluruhan:']
  for (const [k, p] of Object.entries(template.params)) {
    lines.push(p.type === 'bool'
      ? `- ${k} "${p.label}": ${state.params[k] ? 'ya' : 'tidak'}`
      : `- ${k} "${p.label}": ${state.params[k]} ${p.unit} (boleh ${p.min}–${p.max}, kelipatan ${p.step})`)
  }
  lines.push('Bagian:')
  for (const def of template.parts) {
    const st = state.parts[def.id], m = mats[st.material]
    const fin = m.finishes.find((x) => x.id === st.finish) ?? m.finishes[0]
    const n = def.at.length
    let s = `- ${def.id} "${def.name}"${n > 1 ? ` ×${n}` : ''} [${def.kind === 'panel' ? 'lembaran' : 'batangan'}${def.shape ? ', bentuk ' + def.shape : ''}]: ${m.name}, finishing ${fin.name}`
    if (def.when) s += ` (aktif jika ${def.when})`
    const ov = Object.entries(st.overrides)
    if (ov.length) s += `; dipisah: ${ov.map(([i, o]) => `${def.at[i].label ?? '#' + i}=${mats[o.material].name}`).join(', ')}`
    lines.push(s)
    if (n > 1) lines.push(`  posisi: ${def.at.map((a, i) => `${i}=${a.label ?? '#' + i}`).join(', ')}`)
  }
  lines.push('Material tersedia di database (hanya boleh pakai ini):')
  for (const m of materials) {
    lines.push(`- ${m.id} "${m.name}" [${m.kind === 'panel' ? 'lembaran' : 'batangan'}], finishing: ${m.finishes.map((f) => f.id).join('/')}` +
      ((m.fields ?? []).length ? `, isian khusus: ${m.fields.map((f) => f.key).join('/')}` : ''))
  }
  return lines.join('\n')
}

/** Tools (JSON Schema) yang dibangkitkan dari config. */
export function buildTools(template, materials) {
  const params = {}
  for (const [k, p] of Object.entries(template.params)) params[k] = fieldSchema(paramField(k, p))
  const partIds = template.parts.map((p) => p.id)
  const multi = template.parts.filter((p) => p.at.length > 1).map((p) => p.id)

  const tools = [
    {
      name: 'set_params',
      description: 'Ubah ukuran/pengaturan keseluruhan furnitur. Semua bagian ikut menyesuaikan. Isi hanya yang mau diubah.',
      parameters: { type: 'object', properties: params, additionalProperties: false },
    },
    {
      name: 'set_part_material',
      description: 'Ganti material satu kelompok bagian. Material harus dari database dan jenis bahannya cocok (lembaran untuk papan, batangan untuk kaki/rangka). finish opsional.',
      parameters: {
        type: 'object', required: ['part', 'material'], additionalProperties: false,
        properties: {
          part: { type: 'string', enum: partIds },
          material: { type: 'string', enum: materials.map((m) => m.id) },
          finish: { type: 'string', description: 'id finishing milik material itu' },
        },
      },
    },
    {
      name: 'set_part_finish',
      description: 'Ganti finishing (warna/lapisan) satu kelompok bagian, sesuai pilihan finishing material yang dipakai.',
      parameters: {
        type: 'object', required: ['part', 'finish'], additionalProperties: false,
        properties: { part: { type: 'string', enum: partIds }, finish: { type: 'string' } },
      },
    },
  ]

  // isian pilihan per bagian (mis. ujung kaki), hanya bagian yang punya
  const partOpts = template.parts.filter((d) => partOptionFields(d).length)
  if (partOpts.length) {
    tools.push({
      name: 'set_part_option',
      description: 'Ubah isian pilihan milik bagian. Isian per bagian: ' +
        partOpts.map((d) => `${d.id}: ` + partOptionFields(d).map((f) => `${f.key} (${fieldSchema(f).description})`).join('; ')).join(' | '),
      parameters: {
        type: 'object', required: ['part', 'key', 'value'], additionalProperties: false,
        properties: {
          part: { type: 'string', enum: partOpts.map((d) => d.id) },
          key: { type: 'string', enum: [...new Set(partOpts.flatMap((d) => partOptionFields(d).map((f) => f.key)))] },
          value: { type: ['string', 'number', 'boolean'] },
        },
      },
    })
  }

  // isian khusus material (mis. jenis tepi kaca), dari MATERIALS[].fields
  const withFields = materials.filter((m) => (m.fields ?? []).length)
  if (withFields.length) {
    tools.push({
      name: 'set_material_option',
      description: 'Ubah isian khusus material pada bagian yang memakai material itu. Isian per material: ' +
        withFields.map((m) => `${m.id}: ` + m.fields.map((f) => `${f.key} (${fieldSchema(f).description})`).join('; ')).join(' | '),
      parameters: {
        type: 'object', required: ['part', 'key', 'value'], additionalProperties: false,
        properties: {
          part: { type: 'string', enum: partIds },
          key: { type: 'string', enum: [...new Set(withFields.flatMap((m) => m.fields.map((f) => f.key)))] },
          value: { type: ['string', 'number', 'boolean'] },
          index: { type: 'integer', minimum: 0, description: 'isi kalau yang dimaksud satu bagian yang sudah dipisah' },
        },
      },
    })
  }

  if (multi.length) {
    tools.push({
      name: 'split_part',
      description: 'Pisahkan satu bagian dari kelompok kembarnya supaya material/finishing-nya bisa beda sendiri, lalu (opsional) langsung ganti materialnya.',
      parameters: {
        type: 'object', required: ['part', 'index'], additionalProperties: false,
        properties: {
          part: { type: 'string', enum: multi },
          index: { type: 'integer', minimum: 0, description: 'nomor posisi bagian, lihat daftar posisi di ringkasan' },
          material: { type: 'string', enum: materials.map((m) => m.id) },
          finish: { type: 'string' },
        },
      },
    }, {
      name: 'merge_part',
      description: 'Gabungkan lagi bagian yang sudah dipisah ke kelompoknya.',
      parameters: {
        type: 'object', required: ['part', 'index'], additionalProperties: false,
        properties: { part: { type: 'string', enum: multi }, index: { type: 'integer', minimum: 0 } },
      },
    })
  }
  return tools
}

/**
 * Jalankan satu panggilan tool. Tidak mengubah state asli.
 * @returns {{ ok: boolean, state: object, summary?: string, error?: string }}
 */
export function applyToolCall(template, materials, state, name, args = {}) {
  const mats = Object.fromEntries(materials.map((m) => [m.id, m]))
  const s = clone(state)
  const fail = (error) => ({ ok: false, state, error })
  const def = args.part != null ? template.parts.find((p) => p.id === args.part) : null
  if (args.part != null && !def) return fail(`Bagian "${args.part}" tidak ada. Pilihan: ${template.parts.map((p) => p.id).join(', ')}`)
  const kindOk = (m) => m.kind === def.kind
  const pickFinish = (m, fid) => {
    if (fid == null) return m.finishes[0].id
    return m.finishes.some((f) => f.id === fid) ? fid : null
  }

  switch (name) {
    case 'set_params': {
      const changed = []
      for (const [k, v] of Object.entries(args)) {
        const p = template.params[k]
        if (!p) return fail(`Ukuran "${k}" tidak ada. Pilihan: ${Object.keys(template.params).join(', ')}`)
        const err = checkField(paramField(k, p), v)
        if (err) return fail(err)
        s.params[k] = p.type === 'bool' ? v : Math.round(v / p.step) * p.step
        changed.push(`${p.label} ${p.type === 'bool' ? (v ? 'ya' : 'tidak') : s.params[k] + ' ' + p.unit}`)
      }
      if (!changed.length) return fail('Tidak ada ukuran yang diubah')
      return { ok: true, state: s, summary: changed.join(', ') }
    }
    case 'set_part_material': {
      const m = mats[args.material]
      if (!m) return fail(`Material "${args.material}" tidak ada di database`)
      if (!kindOk(m)) return fail(`${m.name} adalah bahan ${m.kind === 'panel' ? 'lembaran' : 'batangan'}, tidak cocok untuk ${def.name}`)
      const fid = pickFinish(m, args.finish)
      if (!fid) return fail(`Finishing "${args.finish}" tidak tersedia untuk ${m.name}. Pilihan: ${m.finishes.map((f) => f.id).join(', ')}`)
      Object.assign(s.parts[def.id], { material: m.id, finish: fid })
      return { ok: true, state: s, summary: `${def.name} → ${m.name} (${m.finishes.find((f) => f.id === fid).name})` }
    }
    case 'set_part_finish': {
      const m = mats[s.parts[def.id].material]
      const fid = pickFinish(m, args.finish)
      if (!fid) return fail(`Finishing "${args.finish}" tidak tersedia untuk ${m.name}. Pilihan: ${m.finishes.map((f) => f.id).join(', ')}`)
      s.parts[def.id].finish = fid
      return { ok: true, state: s, summary: `${def.name} finishing → ${m.finishes.find((f) => f.id === fid).name}` }
    }
    case 'set_part_option': {
      const f = partOptionFields(def).find((x) => x.key === args.key)
      if (!f) return fail(`${def.name} tidak punya isian "${args.key}"`)
      const err = checkField(f, args.value)
      if (err) return fail(err)
      ;(s.parts[def.id].opts ??= {})['o_' + f.key] = args.value
      return { ok: true, state: s, summary: `${def.name}: ${f.label} → ${labelOf(f, args.value)}` }
    }
    case 'set_material_option': {
      const ps = s.parts[def.id]
      const single = args.index != null
      if (single && !ps.overrides[args.index]) return fail(`${def.name} posisi ${args.index} belum dipisah`)
      const matId = single ? ps.overrides[args.index].material : ps.material
      const f = (mats[matId].fields ?? []).find((x) => x.key === args.key)
      if (!f) return fail(`${mats[matId].name} tidak punya isian "${args.key}"`)
      const err = checkField(f, args.value)
      if (err) return fail(err)
      if (single) (ps.overrides[args.index].opts ??= {})['m_' + f.key] = args.value
      else ((ps.mopts ??= {})[matId] ??= {})['m_' + f.key] = args.value
      return { ok: true, state: s, summary: `${def.name}: ${f.label} → ${labelOf(f, args.value)}` }
    }
    case 'split_part': {
      const i = args.index
      if (!Number.isInteger(i) || i < 0 || i >= def.at.length) return fail(`${def.name} hanya punya posisi 0–${def.at.length - 1}`)
      const ps = s.parts[def.id]
      let mid = ps.material, fid = ps.finish
      if (args.material != null) {
        const m = mats[args.material]
        if (!m) return fail(`Material "${args.material}" tidak ada di database`)
        if (!kindOk(m)) return fail(`${m.name} tidak cocok untuk ${def.name}`)
        mid = m.id
        fid = pickFinish(m, args.finish)
        if (!fid) return fail(`Finishing "${args.finish}" tidak tersedia untuk ${m.name}`)
      }
      ps.overrides[i] = { material: mid, finish: fid }
      return { ok: true, state: s, summary: `${def.name} ${def.at[i].label ?? '#' + i} dipisah → ${mats[mid].name}` }
    }
    case 'merge_part': {
      const ps = s.parts[def.id]
      if (!ps.overrides[args.index]) return fail(`${def.name} posisi ${args.index} tidak sedang dipisah`)
      delete ps.overrides[args.index]
      return { ok: true, state: s, summary: `${def.name} ${def.at[args.index].label ?? '#' + args.index} digabung lagi` }
    }
    default:
      return fail(`Tool "${name}" tidak dikenal`)
  }
}

/** Jalankan beberapa panggilan berurutan. Semua-atau-tidak: kalau satu gagal, state tidak berubah. */
export function applyToolCalls(template, materials, state, calls) {
  let cur = state
  const summaries = []
  for (const c of calls) {
    const r = applyToolCall(template, materials, cur, c.name, c.args)
    if (!r.ok) return { ok: false, state, error: r.error, failed: c, summaries }
    cur = r.state
    summaries.push(r.summary)
  }
  return { ok: true, state: cur, summaries }
}

function labelOf(f, v) {
  if (f.type === 'boolean') return v ? 'ya' : 'tidak'
  if (f.options) return f.options.find((o) => o.value === v)?.label ?? v
  return String(v) + (f.unit ? ' ' + f.unit : '')
}
