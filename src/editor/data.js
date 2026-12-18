// Contoh isi "DB material". Angka teknis = perkiraan umum, harga = contoh, bukan harga asli.
// kind "panel" = bahan lembaran, kind "bar" = bahan batangan.

import { buildCatalog, readMaterialRecords, sanitizeRecord, toEngineMaterial, upsertRecord, usedMaterialIds, writeMaterialRecords } from './material-catalog.js'
export const BASE_MATERIALS = [
  {
    id: 'hmr18', kind: 'panel', name: 'HMR 18 mm',
    t: 18, sheet: [2440, 1220], E: 2800, rho: 750,
    price: { value: 420000, unit: 'lembar' },
    fields: [
      { key: 'listTepi', label: 'List tepi', type: 'select', value: 'pvc1',
        options: [{ value: 'pvc1', label: 'PVC 1 mm' }, { value: 'pvc2', label: 'PVC 2 mm' }, { value: 'solid', label: 'Kayu solid 5 mm' }] },
    ],
    finishes: [
      { id: 'putih', name: 'HPL putih doff', color: '#eceae4', rough: 0.7 },
      { id: 'oak', name: 'HPL oak muda', color: '#c9a678', rough: 0.6 },
      { id: 'walnut', name: 'HPL walnut', color: '#6b4a33', rough: 0.55 },
      { id: 'beton', name: 'HPL abu beton', color: '#9a9893', rough: 0.85 },
    ],
  },
  {
    id: 'mpl18', kind: 'panel', name: 'Multiplek 18 mm',
    t: 18, sheet: [2440, 1220], E: 7000, rho: 600,
    price: { value: 380000, unit: 'lembar' },
    finishes: [
      { id: 'natural', name: 'Natural clear coat', color: '#d8b98c', rough: 0.5 },
      { id: 'putih', name: 'HPL putih doff', color: '#eceae4', rough: 0.7 },
      { id: 'hitam', name: 'HPL hitam doff', color: '#2b2b2b', rough: 0.7 },
    ],
  },
  {
    id: 'fjl30', kind: 'panel', name: 'Jati finger joint 30 mm',
    t: 30, sheet: [2440, 1220], E: 9000, rho: 650,
    price: { value: 1850000, unit: 'lembar' },
    finishes: [
      { id: 'natural', name: 'Natural melamik', color: '#b98a55', rough: 0.45 },
      { id: 'gelap', name: 'Stain jati gelap', color: '#7a5232', rough: 0.45 },
    ],
  },
  {
    id: 'kaca10', kind: 'panel', name: 'Kaca tempered 10 mm',
    t: 10, sheet: [2440, 1830], E: 70000, rho: 2500,
    price: { value: 1500000, unit: 'lembar' },
    // isian tambahan khusus material ini (muncul sendiri di panel kanan)
    fields: [
      { key: 'tepi', label: 'Jenis tepi', type: 'segmented', value: 'poles',
        options: [{ value: 'poles', label: 'Poles' }, { value: 'facet', label: 'Facet' }, { value: 'bevel', label: 'Bevel' }] },
      { key: 'sudut', label: 'Sudut dibulatkan', type: 'boolean', value: true },
    ],
    finishes: [
      { id: 'bening', name: 'Bening', color: '#cfe6e6', rough: 0.05, opacity: 0.4 },
      { id: 'riben', name: 'Riben gelap', color: '#3d4646', rough: 0.05, opacity: 0.7 },
    ],
  },
  {
    id: 'hollow40', kind: 'bar', name: 'Besi hollow 40×40 tebal 1,6',
    p: 40, wall: 1.6, E: 200000, rho: 7850, stock: 6000,
    price: { value: 145000, unit: 'batang 6 m' },
    finishes: [
      { id: 'hitam', name: 'Cat hitam doff', color: '#46464a', rough: 0.55, metal: 0.25 },
      { id: 'putih', name: 'Cat putih', color: '#e7e7e4', rough: 0.55, metal: 0.2 },
      { id: 'gold', name: 'Gold brushed', color: '#b8955a', rough: 0.35, metal: 0.8 },
    ],
  },
  {
    id: 'hollow20', kind: 'bar', name: 'Besi hollow 20×20 tebal 1,2',
    p: 20, wall: 1.2, E: 200000, rho: 7850, stock: 6000,
    price: { value: 65000, unit: 'batang 6 m' },
    finishes: [
      { id: 'hitam', name: 'Cat hitam doff', color: '#46464a', rough: 0.55, metal: 0.25 },
      { id: 'putih', name: 'Cat putih', color: '#e7e7e4', rough: 0.55, metal: 0.2 },
    ],
  },
  {
    id: 'pejal16', kind: 'bar', name: 'Besi pejal bulat Ø16 (bisa ditekuk/spiral)',
    p: 16, wall: null, E: 200000, rho: 7850, stock: 6000,
    price: { value: 120000, unit: 'batang 6 m' },
    finishes: [
      { id: 'hitam', name: 'Cat hitam doff', color: '#46464a', rough: 0.55, metal: 0.25 },
      { id: 'gold', name: 'Gold brushed', color: '#b8955a', rough: 0.35, metal: 0.8 },
      { id: 'putih', name: 'Cat putih', color: '#e7e7e4', rough: 0.55, metal: 0.2 },
    ],
  },
  {
    id: 'alu40', kind: 'bar', name: 'Aluminium hollow 40×40 tebal 1,5',
    p: 40, wall: 1.5, E: 69000, rho: 2700, stock: 6000,
    price: { value: 260000, unit: 'batang 6 m' },
    finishes: [
      { id: 'silver', name: 'Anodize silver', color: '#b9bcbf', rough: 0.35, metal: 0.85 },
      { id: 'hitam', name: 'Anodize hitam', color: '#2f3134', rough: 0.4, metal: 0.7 },
    ],
  },
  // bahan luar ruang (contoh untuk cover AC, kisi-kisi, pagar)
  {
    id: 'wpc20', kind: 'panel', name: 'Papan WPC 20 mm (kisi outdoor)', t: 20, sheet: [2900, 140], E: 3500, rho: 1250,
    price: { value: 185000, unit: 'batang 2,9 m' },
    finishes: [
      { id: 'teak', name: 'WPC teak', color: '#9a6b45', rough: 0.7 },
      { id: 'coffee', name: 'WPC coffee', color: '#5b4334', rough: 0.7 },
      { id: 'abu', name: 'WPC abu', color: '#8d8b86', rough: 0.75 },
    ],
  },
  {
    id: 'aluplat2', kind: 'panel', name: 'Plat aluminium 2 mm', t: 2, sheet: [2440, 1220], E: 69000, rho: 2700,
    price: { value: 1450000, unit: 'lembar' },
    finishes: [
      { id: 'putih', name: 'Powder coat putih', color: '#ebebe8', rough: 0.5, metal: 0.3 },
      { id: 'hitam', name: 'Powder coat hitam', color: '#2e2f31', rough: 0.5, metal: 0.3 },
      { id: 'kayu', name: 'Powder coat motif kayu', color: '#8a5f3c', rough: 0.55, metal: 0.15 },
    ],
  },
  {
    id: 'perfo12', kind: 'panel', name: 'Plat besi berlubang 1,2 mm (perforated)', t: 1.2, sheet: [2440, 1220], E: 200000, rho: 5500,
    price: { value: 980000, unit: 'lembar' },
    finishes: [
      { id: 'hitam', name: 'Powder coat hitam', color: '#3a3b3d', rough: 0.55, metal: 0.4 },
      { id: 'putih', name: 'Powder coat putih', color: '#e5e5e2', rough: 0.55, metal: 0.3 },
    ],
  },
  {
    id: 'acp4', kind: 'panel', name: 'ACP 4 mm', t: 4, sheet: [2440, 1220], E: 30000, rho: 1400,
    price: { value: 620000, unit: 'lembar' },
    finishes: [
      { id: 'silver', name: 'Silver metalik', color: '#b5b8bb', rough: 0.35, metal: 0.7 },
      { id: 'putih', name: 'Putih glossy', color: '#f0f0ee', rough: 0.25, metal: 0.1 },
      { id: 'hitam', name: 'Hitam doff', color: '#2b2c2e', rough: 0.6, metal: 0.2 },
    ],
  },
  // bahan jok: busa dilapis kain, dihitung per lembar busa (contoh untuk sofa/kursi)
  {
    id: 'busa150', kind: 'panel', name: 'Busa jok 150 mm + kain', t: 150, sheet: [2000, 1000], E: 1, rho: 35,
    price: { value: 950000, unit: 'lembar' },
    finishes: [
      { id: 'linen-abu', name: 'Kain linen abu', color: '#9c9a94', rough: 0.95 },
      { id: 'kanvas-krem', name: 'Kain kanvas krem', color: '#d9cfbd', rough: 0.95 },
      { id: 'beludru-hijau', name: 'Beludru hijau botol', color: '#3f5b4a', rough: 0.8 },
      { id: 'kulit-coklat', name: 'Kulit sintetis coklat', color: '#6b4430', rough: 0.55 },
    ],
  },
  {
    id: 'busa80', kind: 'panel', name: 'Busa jok 80 mm + kain', t: 80, sheet: [2000, 1000], E: 1, rho: 35,
    price: { value: 560000, unit: 'lembar' },
    finishes: [
      { id: 'linen-abu', name: 'Kain linen abu', color: '#9c9a94', rough: 0.95 },
      { id: 'kanvas-krem', name: 'Kain kanvas krem', color: '#d9cfbd', rough: 0.95 },
      { id: 'beludru-hijau', name: 'Beludru hijau botol', color: '#3f5b4a', rough: 0.8 },
      { id: 'kulit-coklat', name: 'Kulit sintetis coklat', color: '#6b4430', rough: 0.55 },
    ],
  },
  {
    id: 'jati50', kind: 'bar', name: 'Kayu jati 50×50',
    p: 50, wall: null, E: 10000, rho: 650, stock: 3000,
    price: { value: 210000, unit: 'batang 3 m' },
    finishes: [
      { id: 'natural', name: 'Natural melamik', color: '#a87445', rough: 0.5 },
      { id: 'gelap', name: 'Stain jati gelap', color: '#6e4528', rough: 0.5 },
    ],
  },
];

// Template meja: cuma DATA. Mesin (engine.js) tidak tahu ini meja.
// Rumus memakai parameter (W, D, H, ...), nilai turunan (derived), dan material tiap bagian (P.<id>.m).
export const MATERIALS = []
export const MATERIAL_MAP = Object.create(null)
export function refreshCatalog() {
  const records = readMaterialRecords()
  const pinned = usedMaterialIds()
  const catalog = buildCatalog(BASE_MATERIALS, records, { pinned })
  MATERIALS.splice(0, MATERIALS.length, ...catalog.materials.filter(m => !m.retired))
  for (const key of Object.keys(MATERIAL_MAP)) delete MATERIAL_MAP[key]
  Object.assign(MATERIAL_MAP, catalog.byId)
  return records
}
refreshCatalog()

export function saveMaterial(input) {
  const rec = sanitizeRecord(input)
  if (!rec) throw new Error('Nama atau kategori material tidak valid.')
  const base = BASE_MATERIALS.find(m => m.id === rec.id)
  const prev = MATERIAL_MAP[rec.id]
  const result = toEngineMaterial(rec, base)
  if (rec.active && ['sheet','bar'].includes(rec.calc) && !result.ok) throw new Error(result.reason)
  if (prev && (!result.ok || prev.kind !== result.material.kind)) throw new Error(result.reason || 'Buat material baru untuk mengganti jenis stok.')
  if (usedMaterialIds().has(rec.id) && prev && prev.finishes.some(f => !result.material.finishes.some(x => x.id === f.id))) throw new Error('Finishing ini masih dipakai proyek. Tambahkan finishing baru tanpa menghapus yang lama.')
  const records = upsertRecord(readMaterialRecords(), rec, base)
  if (!writeMaterialRecords(records)) throw new Error('Penyimpanan browser penuh atau tidak tersedia.')
  refreshCatalog()
  return rec
}

export const TEMPLATE = {
  id: 'meja-kerja',
  name: 'Meja kerja',
  params: {
    W: { label: 'Panjang', unit: 'mm', min: 600, max: 3000, step: 10, value: 1200 },
    D: { label: 'Lebar', unit: 'mm', min: 400, max: 1000, step: 10, value: 600 },
    H: { label: 'Tinggi', unit: 'mm', min: 450, max: 1100, step: 10, value: 750 },
    inset: { label: 'Jarak kaki dari tepi', unit: 'mm', min: 0, max: 150, step: 5, value: 30 },
    rangka: { label: 'Rangka di bawah papan', type: 'bool', value: true },
    kakiTengah: { label: 'Kaki tengah', type: 'bool', value: false },
  },
  derived: {
    tT: 'P.top.m.t',
    kp: 'P.kaki.m.p',
    rp: 'P.rangkaX.m.p',
    lx: 'W/2 - inset - kp/2',
    lz: 'D/2 - inset - kp/2',
    legLen: 'H - tT',
  },
  parts: [
    {
      id: 'top', name: 'Papan meja', kind: 'panel', material: 'hmr18', finish: 'putih', load: 25,
      size: { x: 'W', y: 'tT', z: 'D' },
      at: [{ x: '0', y: 'H - tT/2', z: '0' }],
      fields: [
        { label: 'Panjang', param: 'W' },
        { label: 'Lebar', param: 'D' },
        { label: 'Tebal', value: 'tT', note: 'ikut material' },
      ],
    },
    {
      id: 'kaki', name: 'Kaki', kind: 'bar', axis: 'y', material: 'hollow40', finish: 'hitam',
      length: 'legLen',
      at: [
        { x: '-lx', y: 'legLen/2', z: '-lz', label: 'kiri belakang' },
        { x: 'lx', y: 'legLen/2', z: '-lz', label: 'kanan belakang' },
        { x: '-lx', y: 'legLen/2', z: 'lz', label: 'kiri depan' },
        { x: 'lx', y: 'legLen/2', z: 'lz', label: 'kanan depan' },
      ],
      fields: [
        { label: 'Tinggi kaki', param: 'H', offset: 'tT' },
        { label: 'Jarak dari tepi', param: 'inset' },
        // isian pilihan milik bagian ini (bukan ukuran): disimpan di state bagian
        { key: 'ujung', label: 'Ujung bawah kaki', type: 'radio', value: 'karet',
          options: [{ value: 'karet', label: 'Dop karet' }, { value: 'adjuster', label: 'Adjuster (tinggi bisa disetel)' }] },
      ],
    },
    {
      id: 'kakiTengah', name: 'Kaki tengah', kind: 'bar', axis: 'y', material: 'hollow40', finish: 'hitam',
      when: 'kakiTengah',
      length: 'rangka ? legLen - rp : legLen',
      at: [
        { x: '0', y: '(rangka ? legLen - rp : legLen)/2', z: '-lz', label: 'belakang' },
        { x: '0', y: '(rangka ? legLen - rp : legLen)/2', z: 'lz', label: 'depan' },
      ],
      fields: [{ label: 'Tinggi', value: 'rangka ? legLen - rp : legLen', note: 'ikut tinggi meja' }],
    },
    {
      id: 'rangkaX', name: 'Rangka panjang', kind: 'bar', axis: 'x', material: 'hollow40', finish: 'hitam',
      when: 'rangka',
      length: 'W - 2*inset - 2*kp',
      at: [
        { x: '0', y: 'H - tT - rp/2', z: '-lz', label: 'belakang' },
        { x: '0', y: 'H - tT - rp/2', z: 'lz', label: 'depan' },
      ],
      fields: [{ label: 'Panjang', param: 'W', offset: '2*inset + 2*kp' }],
    },
    {
      id: 'rangkaZ', name: 'Rangka samping', kind: 'bar', axis: 'z', material: 'hollow40', finish: 'hitam',
      when: 'rangka',
      length: 'D - 2*inset - 2*kp',
      at: [
        { x: '-lx', y: 'H - tT - P.rangkaZ.m.p/2', z: '0', label: 'kiri' },
        { x: 'lx', y: 'H - tT - P.rangkaZ.m.p/2', z: '0', label: 'kanan' },
      ],
      fields: [{ label: 'Panjang', param: 'D', offset: '2*inset + 2*kp' }],
    },
  ],
};
