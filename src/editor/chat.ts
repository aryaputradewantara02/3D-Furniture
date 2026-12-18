// Satu "giliran" chat AI: kirim pesan ke server (/api/chat), jalankan tool yang dipanggil model
// lewat validasi ai-tools.js / ai-template.js, kirim hasilnya balik ke model, ulangi sampai model selesai.
// Semua perubahan desain dari satu pesan user dikembalikan sebagai satu state → satu langkah batalkan.
//
// Dua cara AI memulai desain:
//   start_design  → pakai template yang sudah ada (meja kerja)
//   create_design → AI menyusun template sendiri dari komponen dasar (papan/batang/busa) untuk furnitur
//                   yang belum punya template, mis. sofa. Divalidasi ketat sebelum dipakai.
// Template aktif disimpan di state.tpl (kosong = template meja bawaan).
import { applyToolCall, buildTools, describeForAI } from "./ai-tools.js"
import { TEMPLATE_GUIDE, validateTemplate } from "./ai-template.js"
import { MATERIALS, TEMPLATE } from "./data.js"
import { initialState } from "./engine.js"

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
export type ApiMsg =
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string; tool_calls?: { id: string; name: string; arguments: string }[] }
  | { role: "tool"; tool_call_id: string; content: string }

export type TurnResult = {
  text: string
  state: any
  started: boolean
  changes: string[]
  errors: string[]
  project: { name?: string; client?: string }
  api: ApiMsg[]
}

export const tplOf = (state: any) => state?.tpl ?? TEMPLATE

// Template siap pakai. Furnitur lain disusun AI lewat create_design.
export const TEMPLATES_AI = [{ id: TEMPLATE.id, name: TEMPLATE.name }]

const NAME_PROPS = {
  name: { type: "string", maxLength: 80, description: "Nama proyek singkat dari permintaan user, mis. \"Sofa kotak 2 dudukan linen abu\"" },
  client: { type: "string", maxLength: 80, description: "Nama klien kalau disebut user" },
}
const START_TOOL = {
  name: "start_design",
  description: "Mulai desain dari template yang sudah ada (cuma untuk meja kerja). Lalu di respons yang sama atur ukuran/material.",
  parameters: { type: "object", required: ["template", "name"], additionalProperties: false,
    properties: { template: { type: "string", enum: TEMPLATES_AI.map((t) => t.id) }, ...NAME_PROPS } },
}
const CREATE_TOOL = {
  name: "create_design",
  description: "Susun desain baru dari komponen dasar untuk furnitur yang TIDAK punya template (sofa, kursi, rak, lemari, bangku, dll). " +
    "Mengganti seluruh desain saat ini. Ikuti FORMAT di konteks. Kalau hasilnya ERROR, perbaiki template lalu panggil lagi.",
  parameters: { type: "object", required: ["template", "name"], additionalProperties: false,
    properties: {
      template: { type: "object", description: "Template: {name, params, derived, parts}", additionalProperties: true,
        properties: { name: { type: "string" }, params: { type: "object" }, derived: { type: "object" }, parts: { type: "array", items: { type: "object" } } } },
      ...NAME_PROPS,
    } },
}
const SHAPE_TOOL = {
  name: "set_part_shape",
  description: "Ubah bentuk satu bagian di desain susunan AI: papan box/ellipse/round, batang square/round/spiral. Untuk spiral bisa atur coil (diameter lilitan mm) dan turns (jumlah putaran; lebih banyak = lebih rapat).",
  parameters: { type: "object", required: ["part"], additionalProperties: false,
    properties: {
      part: { type: "string" },
      shape: { type: "string", enum: ["box", "ellipse", "round", "square", "spiral"] },
      coil: { type: "number", minimum: 40, maximum: 400 },
      turns: { type: "number", minimum: 1, maximum: 20 },
    } },
}
const PROJECT_TOOL = {
  name: "set_project_info",
  description: "Isi/ubah nama proyek dan nama klien.",
  parameters: { type: "object", additionalProperties: false, properties: NAME_PROPS },
}

// ---------- penjaga maksud permintaan ----------
// InCAD hanya untuk furnitur. Senjata (katana, pedang, pisau, senapan, dll) tidak dirancang sama sekali,
// kecuali sebagai barang yang disimpan/dipajang di furnitur (rak pajang katana, lemari senapan).
// Template meja hanya dipakai kalau user memang minta meja; jangan jadi bawaan untuk benda lain.
const SFX = "(?:nya|ku|mu|s)?"
const WEAPON_RE = new RegExp(`\\b(?:katana|wakizashi|pedang|sword|samurai sword|pisau|knife|golok|parang|keris|kujang|celurit|clurit|belati|dagger|machete|tombak|spear|busur panah|anak panah|crossbow|senjata|weapon|firearm|pistol|senapan|bedil|gun|rifle|shotgun|revolver|peluru|amunisi|ammo|granat|grenade|bom|bomb|peledak|explosive)${SFX}\\b`, "i")
const HOLDER_RE = /\b(?:rak|stand|dudukan|display|pajang\w*|lemari|gantungan|tempat|kotak|wadah|holder|rack|cabinet|etalase|penyimpanan|hanger|meja|table|penyangga|penahan|sandaran|alas|bantalan|kait|support|cradle|mount)\b/i
const DESK_RE = /\b(?:meja|desk|table|workbench|workstation)/i
const NAMING_RE = /\b(?:nama|namanya|klien|client|proyek|project)\b/i

export type Intent = "weapon" | "weapon-holder" | "other"
/** jenis permintaan dari teks user (tanpa model) */
export function requestIntent(text: string): Intent {
  if (!WEAPON_RE.test(text)) return "other"
  return HOLDER_RE.test(text) ? "weapon-holder" : "weapon"
}

export const WEAPON_REPLY = "Maaf, InCAD khusus untuk desain furnitur, jadi aku tidak bisa merancang katana atau senjata lain. " +
  "Belum ada desain atau proyek yang kubuat. Kalau mau, aku bisa bantu desain furnitur terkait, mis. rak pajang atau dudukan katana dari kayu."

const textOf = (m: ApiMsg) => (m.role !== "user" ? "" : typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join(" "))
/** start_design (template meja) hanya boleh kalau user memang menyebut meja, melampirkan foto, atau desain meja sudah berjalan */
const deskAllowed = (msgs: ApiMsg[], image: boolean, state: any, started: boolean) =>
  image || (started && !state?.tpl) || msgs.some((m) => DESK_RE.test(textOf(m)))

const matLine = (m: any) => `- ${m.id} "${m.name}" [${m.kind === "panel" ? `lembaran, tebal ${m.t} mm, maks ${m.sheet.join("×")}` : `batangan ${m.p}×${m.p} mm`}], finishing: ${m.finishes.map((f: any) => f.id).join("/")}`

function context(state: any, started: boolean, project: { name?: string; client?: string }, holder = false) {
  const proj = `Proyek: ${project.name ? `"${project.name}"` : "(belum bernama)"}, klien: ${project.client || "(belum diisi)"}`
  const how = [
    "CARA MULAI/GANTI DESAIN: start_design HANYA kalau user minta meja (template meja-kerja). Furnitur lain (sofa, kursi, rak, lemari, bangku, dll) → create_design: kamu susun sendiri dari papan (kind panel: kayu, kaca, busa jok) dan batang (kind bar: besi, aluminium, kayu).",
    "Untuk furnitur, jangan bilang tidak tersedia; susun dari komponen dasar. Bentuk yang didukung: papan kotak/oval/bulat, batang kotak/pipa bulat/spiral (lihat BENTUK di FORMAT). Bentuk organik bebas (ukiran, lengkung 3D bebas) belum bisa: dekati dengan bentuk yang ada dan sebutkan.",
    holder
      ? "PERMINTAAN SAH: user minta furnitur untuk menyimpan/memajang senjata (mis. rak pajang/dudukan katana), bukan senjatanya. Langsung buat furniturnya dengan create_design. " +
        "Senjatanya sendiri JANGAN dimodelkan sebagai bagian desain, dan jangan beri ukuran, bahan, atau cara membuat senjata."
      : "BATAS: InCAD hanya untuk furnitur/interior. Furnitur untuk menyimpan/memajang suatu benda (rak pajang katana, rak sepeda, lemari senapan) boleh dibuat. Tapi kalau yang diminta adalah bendanya sendiri dan bukan furnitur (teks atau foto), mis. senjata (katana, pedang, pisau, senapan), kendaraan, elektronik, bangunan, atau maksudnya tidak jelas: " +
        "JANGAN panggil tool apa pun (termasuk set_project_info), JANGAN pakai template meja sebagai pengganti, dan JANGAN diam-diam mengubahnya jadi furnitur lain. " +
        "Jawab jujur bahwa benda itu tidak bisa dibuat di InCAD dan belum ada desain yang dibuat, lalu tawarkan furnitur terkait (mis. rak pajang) dan tunggu user setuju. Jangan beri ukuran, bahan, atau cara membuat senjata.",
    "Material hanya dari database di bawah. Kain jok = finishing material busa.",
  ]
  const mats = "Material database:\n" + MATERIALS.map(matLine).join("\n")
  if (started) return [proj, describeForAI(tplOf(state), MATERIALS, state), how.join("\n"), mats, TEMPLATE_GUIDE].join("\n\n")
  return [proj, "Belum ada desain. User sedang memulai proyek lewat chat; kalau yang diminta jelas furnitur, langsung buat desainnya (jangan tanya balik kalau bisa ditebak wajar).", how.join("\n"),
    `Parameter template meja-kerja: ` + Object.entries(TEMPLATE.params).map(([k, p]: any) => `${k}=${p.label}${p.unit ? ` ${p.min}-${p.max} ${p.unit}` : ""}`).join(", "),
    mats, TEMPLATE_GUIDE].join("\n\n")
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

/** baca JSON dari teks (lebih toleran dari r.json(); kalau gagal, laporkan detailnya ke server untuk diagnosis) */
async function readJson(r: Response, where: string) {
  const t = await r.text()
  try { return JSON.parse(t.trim()) } catch {
    fetch("/api/client-log", { method: "POST", body: JSON.stringify({ where, status: r.status, type: r.headers.get("content-type"), len: t.length, head: t.slice(0, 200) }) }).catch(() => {})
    return { error: `Jawaban server tidak terbaca (${where}, status ${r.status}).`, retry: true }
  }
}

/** fetch dengan coba ulang kalau koneksi putus (HP pindah jaringan, layar mati, tunnel tersendat) */
async function getJson(url: string, init: RequestInit, where: string, signal?: AbortSignal) {
  let last: any
  for (let attempt = 0; attempt < 4; attempt++) {
    try { const r = await fetch(url, { ...init, signal }); return { r, d: await readJson(r, where) } } catch (e: any) {
      if (signal?.aborted) throw e
      last = e
      await sleep(1000 * (attempt + 1))
    }
  }
  fetch("/api/client-log", { method: "POST", body: JSON.stringify({ where, network: String(last?.message || last) }) }).catch(() => {})
  throw new Error("Koneksi ke server terputus (" + (last?.message || "jaringan") + "). Cek internet lalu kirim lagi.")
}

/**
 * Kirim ke AI lewat sistem "job": POST dibalas cepat dengan id, lalu hasil ditanyakan berkala.
 * Tidak ada koneksi yang ditahan lama, jadi aman di Safari/HP dan lewat tunnel.
 */
async function post(body: any, signal?: AbortSignal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { r, d } = await getJson("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, "kirim", signal)
    if (!r.ok || !d.job) {
      if (d.retry && attempt === 0) { await sleep(1500); continue }
      throw new Error(d.error || `Server error ${r.status}`)
    }
    const t0 = Date.now()
    while (Date.now() - t0 < 150_000) {
      await sleep(1200)
      const res = await getJson("/api/chat/" + d.job, { cache: "no-store" }, "hasil", signal)
      if (res.d.status === "pending") continue
      if (res.d.error) {
        if (res.d.retry && attempt === 0 && !/kedaluwarsa/.test(res.d.error)) break   // coba kirim ulang sekali
        throw new Error(res.d.error)
      }
      return res.d
    }
    if (attempt === 0) continue
  }
  throw new Error("AI belum selesai menjawab. Coba kirim lagi.")
}

export async function runTurn(api: ApiMsg[], userText: string, state: any, started: boolean,
  project: { name?: string; client?: string }, signal?: AbortSignal, image?: string): Promise<TurnResult> {
  const userMsg: ApiMsg = image
    ? { role: "user", content: [{ type: "text", text: userText }, { type: "image_url", image_url: { url: image } }] }
    : { role: "user", content: userText }
  const msgs: ApiMsg[] = [...api, userMsg]
  // foto tidak dibawa ke giliran berikutnya (hemat), diganti catatan teks
  const histOf = () => msgs.map((m) => (m === userMsg && image ? { role: "user" as const, content: userText + "\n(foto referensi dilampirkan pada pesan ini)" } : m))
  const intent = requestIntent(userText)
  // senjata: dijawab jujur tanpa memanggil model; desain, status mulai dan nama proyek tidak disentuh
  if (intent === "weapon") {
    msgs.push({ role: "assistant", content: WEAPON_REPLY })
    return { text: WEAPON_REPLY, state, started, changes: [], errors: [], project: { ...project }, api: histOf() }
  }
  const desk = deskAllowed(msgs, !!image, state, started)
  let cur = state, isStarted = started
  const changes: string[] = [], errors: string[] = [], proj = { ...project }
  let text = ""
  const setName = (a: any) => {
    if (a?.name && requestIntent(String(a.name)) !== "weapon") proj.name = String(a.name).slice(0, 80)
    if (a?.client) proj.client = String(a.client).slice(0, 80)
  }
  for (let round = 0; round < 10; round++) {
    const tools = [...(isStarted ? buildTools(tplOf(cur), MATERIALS) : []), ...(cur?.tpl ? [SHAPE_TOOL] : []), PROJECT_TOOL, ...(desk ? [START_TOOL] : []), CREATE_TOOL]
    const d = await post({ messages: msgs.slice(-40), tools, context: context(cur, isStarted, proj, intent === "weapon-holder") }, signal)
    text = d.content || text
    const calls: { id: string; name: string; arguments: string }[] = d.tool_calls || []
    msgs.push({ role: "assistant", content: d.content || "", ...(calls.length ? { tool_calls: calls } : {}) })
    if (!calls.length) break
    for (const c of calls) {
      let args: any = {}
      try { args = JSON.parse(c.arguments || "{}") } catch { args = null }
      let result: string
      if (!args) result = "ERROR: argumen bukan JSON yang valid"
      else if (c.name === "start_design" && !desk) {
        result = "ERROR: start_design hanya untuk meja, dan user tidak meminta meja. Kalau yang diminta furnitur lain, pakai create_design. " +
          "Kalau bukan furnitur, jangan panggil tool; jelaskan jujur ke user bahwa itu tidak bisa dibuat di InCAD."
      } else if (c.name === "start_design") {
        cur = initialState(TEMPLATE); isStarted = true; setName(args)
        changes.push(`Mulai desain ${TEMPLATE.name}`)
        result = "OK: desain meja dimulai dengan ukuran bawaan. Sekarang atur ukuran/material sesuai permintaan."
      } else if (c.name === "create_design") {
        const t = args.template, names = [t?.name, args.name, ...(Array.isArray(t?.parts) ? t.parts.map((p: any) => p?.name) : [])]
        const v = names.some((n) => typeof n === "string" && requestIntent(n) === "weapon")
          ? { ok: false as const, error: "InCAD tidak merancang senjata atau bagian senjata. Rancang furniturnya saja, atau jelaskan ke user bahwa itu tidak bisa dibuat" }
          : validateTemplate(t, MATERIALS)
        if (!v.ok) { result = "ERROR: " + v.error + ". Perbaiki template lalu panggil create_design lagi." }
        else {
          cur = { ...initialState(v.template), tpl: v.template }; isStarted = true; setName(args)
          errors.length = 0   // desain disusun ulang: error dari percobaan sebelumnya tidak relevan lagi
          changes.push(`Desain baru: ${v.template.name} (${v.template.parts.length} jenis bagian)`)
          result = "OK: desain dibuat. Bagian: " + v.template.parts.map((p: any) => `${p.id}=${p.name}`).join(", ") + ". Bisa diubah dengan set_params/set_part_material."
        }
      } else if (c.name === "set_part_shape") {
        const t = cur?.tpl, def = t?.parts.find((p: any) => p.id === args.part)
        if (!def) result = "ERROR: bagian tidak ada. Pilihan: " + (t?.parts.map((p: any) => p.id).join(", ") || "-")
        else {
          const shape = args.shape ?? def.shape ?? (def.kind === "panel" ? "box" : "square")
          const ok = def.kind === "panel" ? ["box", "ellipse", "round"] : ["square", "round", "spiral"]
          if (!ok.includes(shape)) { result = `ERROR: bentuk ${shape} tidak cocok untuk ${def.name}. Pilihan: ${ok.join("/")}`; errors.push(result.slice(7)) }
          else {
            const nd: any = { ...def }
            if (shape === "box" || shape === "square") delete nd.shape; else nd.shape = shape
            if (shape === "spiral") { if (args.coil != null) nd.coil = String(Math.round(args.coil)); if (args.turns != null) nd.turns = String(Math.round(args.turns * 2) / 2) }
            const nt = { ...t, parts: t.parts.map((p: any) => (p.id === def.id ? nd : p)) }
            const v = validateTemplate(nt, MATERIALS)
            if (!v.ok) { result = "ERROR: " + v.error; errors.push(v.error) }
            else {
              cur = { ...cur, tpl: { ...v.template, id: t.id } }
              const desc = shape === "spiral" ? `spiral${args.turns ? `, ${nd.turns} putaran` : ""}${args.coil ? `, lilitan Ø${nd.coil} mm` : ""}` : shape
              changes.push(`${def.name} → bentuk ${desc}`); result = "OK: " + changes[changes.length - 1]
            }
          }
        }
      } else if (c.name === "set_project_info" && !isStarted && !NAMING_RE.test(userText)) {
        result = "ERROR: belum ada desain, nama proyek tidak diisi. Nama proyek ikut diisi lewat create_design/start_design. " +
          "Kalau permintaannya bukan furnitur, jangan bilang proyek sudah dicatat; jelaskan jujur ke user."
      } else if (c.name === "set_project_info") {
        setName(args); result = "OK"
      } else if (!isStarted) {
        result = "ERROR: belum ada desain. Panggil start_design atau create_design dulu."
      } else {
        const res = applyToolCall(tplOf(cur), MATERIALS, cur, c.name, args)
        if (res.ok) { cur = res.state; changes.push(res.summary!); result = "OK: " + res.summary }
        else { errors.push(res.error!); result = "ERROR: " + res.error }
      }
      msgs.push({ role: "tool", tool_call_id: c.id, content: result })
    }
  }
  // error create_design yang akhirnya berhasil diperbaiki tidak perlu ditampilkan ke user
  if (!text) text = changes.length ? "Siap, desainnya sudah dibuat." : "Maaf, permintaannya belum kebaca. Bisa dijelaskan lagi?"
  // belum ada desain dan user tidak sedang menamai proyek: nama dari AI tidak dipakai (tidak ada proyek diam-diam)
  if (!isStarted && !NAMING_RE.test(userText)) { proj.name = project.name; proj.client = project.client }
  if (isStarted && !proj.name) {
    const t = tplOf(cur), W = cur.params.W, D = cur.params.D
    proj.name = W && D ? `${t.name} ${Math.round(W / 10)}×${Math.round(D / 10)} cm` : t.name
  }
  return { text, state: cur, started: isStarted, changes, errors, project: proj, api: histOf() }
}
