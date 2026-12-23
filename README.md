# InCAD

Prototipe desain furnitur parametrik: Chat AI, editor 3D, estimasi material, dan ekspor gambar kerja. Proyek dan katalog tersimpan lokal di browser. Belum ada login atau database bersama.

## Jalankan lokal

Gunakan Node.js 22.12+ (seri 22) atau versi 24+. Dari direktori repo:

```sh
npm ci
npm run build
node scripts/serve-dist.mjs 4520
```

Buka `http://127.0.0.1:4520`. Untuk Chat AI, isi `INCAD_AI_KEY` dan `INCAD_AI_MODEL` di environment server sebelum menjalankan proses. `INCAD_AI_URL` opsional; default-nya endpoint Chat Completions OpenAI. Gunakan kredensial sendiri, jangan commit nilainya. Gunakan model yang mendukung tool calling dan, jika memakai foto, input gambar.

Di AI 3D Studio, hasil dari foto dibandingkan lagi dengan foto aslinya sebelum ditampilkan. `INCAD_3D_FIX_ROUNDS` mengatur berapa kali AI boleh memperbaiki hasilnya (default 1, maksimal 4). Tiap perbaikan dicek ulang, jadi satu foto memakai paling banyak nilai itu + 2 panggilan AI. Isi `0` untuk mematikan perbandingan.

Untuk ekspor, jalankan `bash engine/setup.sh` (Linux x86-64, Python 3.12 dan venv). Setup ini memasang CadCraft dan dependensi Python di folder proyek. Server ini untuk penggunaan lokal, bukan deployment publik.

Stack: Vite 8, React 19, TypeScript, Tailwind v4, dan shadcn/ui.
Tambah komponen shadcn lain: `npx shadcn@latest add <nama>` (config di `components.json`, alias `@/`).

## Isi
- `src/components/ui/` — 31 komponen shadcn: button, input, label, slider, select, checkbox, switch, radio-group,
  toggle-group, card, tabs, accordion, collapsible, separator, scroll-area, badge, tooltip, popover, dialog, sheet,
  dropdown-menu, command, alert, sonner, skeleton, table, resizable, kbd, textarea, input-group, toggle.
- `src/index.css` — token shadcn + **token InCAD**: `selection` (biru, bagian terpilih), `success`, `warning`,
  `danger`, `stage` (latar viewport 3D). Pakai sebagai kelas Tailwind: `ring-selection`, `text-danger`, `bg-stage`, dst.
- `src/lib/fields.ts` — skema isian dinamis (`FieldDef`): `number` (input+slider), `text`, `boolean` (switch),
  `select`, `segmented` (toggle-group), `radio`, plus `showIf` dan `mergeFields(template, bagian, material)`.
- `src/components/incad/dynamic-fields.tsx` — `<DynamicFields>`: render panel kanan dari data, tanpa tahu jenis furnitur.
- `src/components/incad/check-status.tsx` — `<CheckBadge>` / `<CheckMessage>` untuk hasil cek (aman / perlu dicek / bermasalah / belum bisa dicek).
- `src/App.tsx` — contoh panel: ganti material ke **Kaca** → isian "Jenis tepi" & "Warna kaca" muncul sendiri;
  **Marmer** → status "Belum bisa dicek". Buka lewat `#library`.

## Editor InCAD (halaman utama)
Prototipe editor per bagian yang dipindah ke library ini. Klik bagian di 3D → panel kanan pakai komponen di atas.
- `src/editor/Editor.tsx` — editor (tab Bagian / Ukuran / Bahan, batalkan/ulangi, spec JSON). Semua isian panel dibangun dari data
  lewat `<DynamicFields>`: lapis **template** (ukuran keseluruhan) → **bagian** (ukuran + pilihan bagian, mis. ujung kaki)
  → **material** (isian khusus material, mis. kaca: jenis tepi & sudut; HMR: list tepi).
- `src/editor/viewer.ts` — viewer three.js generik (klik/hover per bagian, garis tepi pilihan pakai token `selection`).
- `src/editor/engine.js` + `data.js` — mesin generik & contoh data (sama dengan `../incad-prototype`, plus `fields` per material).
- Pemeriksaan produksi disembunyikan sementara: `SHOW_CHECKS = false` di `Editor.tsx` (mesinnya tetap jalan).

Preview publik: `npm run build && node scripts/serve-dist.mjs 4520` (loopback) + tunnel cloudflared ke port itu.
Tes browser: `node scripts/editor-qa.mjs <url> [folder-screenshot]`.

## Cek visual tanpa server
`bash scripts/shot.sh` → build + screenshot headless ke `$TMPDIR/incad-ui.png`.
