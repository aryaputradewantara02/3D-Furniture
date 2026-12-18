// Buat model.json contoh dari desain tersimpan (state.json) lalu jalankan mesin ekspor:
//   node scripts/export-sample.mjs <state.json|meja> <outdir>
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MATERIALS, TEMPLATE } from '../src/editor/data.js'
import { initialState, resolve } from '../src/editor/engine.js'
import { exportModel } from '../src/editor/export-model.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const src = process.argv[2] || 'meja'
const out = path.resolve(process.argv[3] || (process.env.TMPDIR || '/tmp') + '/incad-export')
fs.mkdirSync(out, { recursive: true })
const mats = Object.fromEntries(MATERIALS.map((m) => [m.id, m]))
const state = src === 'meja' ? initialState(TEMPLATE) : JSON.parse(fs.readFileSync(src, 'utf8'))
const tpl = state.tpl ?? TEMPLATE
const model = resolve(tpl, state, mats)
fs.writeFileSync(path.join(out, 'model.json'), JSON.stringify(exportModel(model, { name: tpl.name, client: 'PT Contoh', template: tpl.id }), null, 1))
const t0 = Date.now()
const res = execFileSync(path.join(here, '../engine/.venv/bin/python'), [path.join(here, '../engine/export.py'), out], { encoding: 'utf8' })
console.log(res.trim(), `(${Date.now() - t0} ms)`)
console.log(fs.readdirSync(out).join(' '))
