import { BASE_MATERIALS as MATERIALS } from "@/editor/data.js"

/* DATA CONTOH. Strukturnya mengikuti rencana (project, design_version, material, template).
   Nanti diganti API; layar menampilkan label "Data contoh" selama sumbernya masih file ini. */

export type Status = "draft" | "review" | "final"
export type Project = {
  id: string; name: string; client: string; template: string; status: Status
  version: number; updated: string; owner: string; total: number; thumb: string
}

export const PROJECTS: Project[] = [
  { id: "p-01", name: "Meja kerja Ruang Rapat Lt. 3", client: "PT Intek", template: "Meja kerja", status: "review", version: 4, updated: "Hari ini, 15:20", owner: "Luthfi", total: 2_840_000, thumb: "#c9a678" },
  { id: "p-02", name: "Meja resepsionis lobby", client: "Klinik Sehat", template: "Meja kerja", status: "draft", version: 2, updated: "Kemarin", owner: "Rina", total: 4_120_000, thumb: "#eceae4" },
  { id: "p-03", name: "Meja makan kaca 6 kursi", client: "Bu Sari", template: "Meja kerja", status: "final", version: 7, updated: "14 Des", owner: "Luthfi", total: 6_950_000, thumb: "#cfe3e3" },
  { id: "p-04", name: "Meja belajar anak", client: "Pak Dimas", template: "Meja kerja", status: "draft", version: 1, updated: "12 Des", owner: "Andi", total: 1_310_000, thumb: "#d8b98c" },
  { id: "p-05", name: "Workstation open space (8 unit)", client: "Startup Kopi", template: "Meja kerja", status: "review", version: 3, updated: "10 Des", owner: "Rina", total: 22_400_000, thumb: "#46464a" },
  { id: "p-06", name: "Meja kopi walnut", client: "Cafe Senja", template: "Meja kerja", status: "final", version: 5, updated: "8 Des", owner: "Andi", total: 1_980_000, thumb: "#6b4a33" },
]

export const STATUS: Record<Status, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "bg-muted text-muted-foreground" },
  review: { label: "Review", cls: "bg-warning/15 text-[color-mix(in_oklch,var(--incad-warning),black_35%)]" },
  final: { label: "Final", cls: "bg-success/12 text-[color-mix(in_oklch,var(--incad-success),black_25%)]" },
}

/** Cara hitung = satu-satunya pilihan tetap: dipakai sistem untuk BOM, harga, dan bentuk 3D. Kategori bebas. */
export type Calc = "sheet" | "bar" | "piece" | "meter"
export const CALC: Record<Calc, { label: string; unit: string; hint: string }> = {
  sheet: { label: "Luas lembar", unit: "lembar", hint: "Papan, kaca, marmer, plat. Kebutuhan dihitung dari luas." },
  bar: { label: "Panjang batang", unit: "batang", hint: "Hollow, kaso, aluminium. Kebutuhan dihitung per potongan." },
  piece: { label: "Per buah", unit: "pcs", hint: "Engsel, rel laci, adjuster, handle." },
  meter: { label: "Per meter", unit: "meter", hint: "Kain, list tepi, rotan gulung." },
}
/** kompatibel dengan kind lama di editor (panel/bar) */
export const KINDS: Record<string, { label: string }> = { panel: { label: "Lembaran" }, bar: { label: "Batangan" } }

export type Spec = { name: string; value: string; unit: string }
export type Mat = {
  active?: boolean
  id: string; name: string; category: string; calc: Calc; price: { value: number; unit: string }
  t?: number; sheet?: number[]; p?: number | string; wall?: number; stock?: number; size?: string; roll?: number
  finishes: { id: string; name: string; color: string }[]; fields?: unknown[]; specs: Spec[]; kind?: string
}

const CAT: Record<string, string> = {
  hmr18: "Kayu olahan", mpl18: "Kayu olahan", fjl30: "Kayu solid", kaca10: "Kaca",
  hollow40: "Besi", hollow20: "Besi", pejal16: "Besi", alu40: "Aluminium", jati50: "Kayu solid", busa150: "Busa & kain jok", busa80: "Busa & kain jok",
  wpc20: "Outdoor", aluplat2: "Aluminium", perfo12: "Besi", acp4: "Panel komposit",
}
const SPECS: Record<string, Spec[]> = {
  hmr18: [{ name: "Ketahanan air", value: "MR (tahan lembap)", unit: "" }],
  kaca10: [{ name: "Standar", value: "SNI 15-0048", unit: "" }],
  hollow40: [{ name: "Berat", value: "1,9", unit: "kg/m" }],
}

export const MATS: Mat[] = [
  ...(MATERIALS as any[]).map((m) => ({
    ...m, category: CAT[m.id] ?? "Lainnya", calc: (m.kind === "panel" ? "sheet" : "bar") as Calc, specs: SPECS[m.id] ?? [],
  })),
  { id: "marmer20", name: "Marmer Carrara 20 mm", category: "Batu alam", calc: "sheet", t: 20, sheet: [2400, 1200],
    price: { value: 3_200_000, unit: "lembar" }, finishes: [{ id: "poles", name: "Poles glossy", color: "#ecebe7" }],
    specs: [{ name: "Kekerasan", value: "3", unit: "Mohs" }, { name: "Asal", value: "Italia", unit: "" }] },
  { id: "kain-linen", name: "Kain linen abu", category: "Kain jok", calc: "meter", roll: 140,
    price: { value: 95_000, unit: "meter" }, finishes: [{ id: "abu", name: "Abu muda", color: "#b9b6ae" }],
    specs: [{ name: "Gramasi", value: "280", unit: "g/m²" }] },
  { id: "engsel-sc", name: "Engsel sendok soft-close", category: "Hardware", calc: "piece", size: "35 mm",
    price: { value: 28_000, unit: "pcs" }, finishes: [{ id: "nikel", name: "Nikel", color: "#c9cbcd" }], specs: [] },
]

export const TEMPLATES = [
  { id: "meja-kerja", name: "Meja kerja", category: "Meja", parts: 5, params: 6, version: 3, status: "aktif", used: 6 },
  { id: "rak-buku", name: "Rak buku terbuka", category: "Rak", parts: 4, params: 5, version: 1, status: "draf", used: 0 },
  { id: "lemari-2p", name: "Lemari 2 pintu", category: "Lemari", parts: 9, params: 7, version: 1, status: "draf", used: 0 },
]

export const USERS = [
  { name: "Luthfi Erlambang", email: "luthfi@intek.co.id", role: "Admin sistem" },
  { name: "Rina Pratiwi", email: "rina@intek.co.id", role: "Desainer" },
  { name: "Andi Saputra", email: "andi@intek.co.id", role: "Desainer" },
  { name: "Wawan", email: "wawan@intek.co.id", role: "Admin material" },
  { name: "Workshop Cikarang", email: "workshop@intek.co.id", role: "Produksi" },
]

export const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID")
