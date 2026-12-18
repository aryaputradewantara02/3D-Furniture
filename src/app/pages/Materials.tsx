import { useMemo, useState } from "react"
import { Plus, Search, Trash2 } from "lucide-react"
import { DynamicFields } from "@/components/incad/dynamic-fields"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import type { FieldDef, Values } from "@/lib/fields"
import { CALC, MATS, rp, type Calc, type Mat, type Spec } from "../mock"
import { PageHeader } from "../AppShell"
import { refreshCatalog, saveMaterial } from "@/editor/data.js"

function catalogItems(): Mat[] {
  const rows = new Map<string, Mat>(MATS.map(m => [m.id, m]))
  const custom: Mat[] = []
  for (const item of refreshCatalog()) {
    if (rows.has(item.id)) rows.set(item.id, { ...rows.get(item.id), ...item })
    else custom.push(item)
  }
  return [...custom, ...rows.values()]
}

/* Material dinamis:
   - Kategori = teks bebas (saran dari kategori yang sudah ada). Filter tabel dibangun dari data.
   - "Dihitung per" = satu-satunya pilihan tetap; isian ukuran ikut pilihan ini (dipakai BOM, harga, 3D).
   - Spesifikasi tambahan = baris bebas nama / nilai / satuan. */

const CALC_FIELDS: Record<Calc, FieldDef[]> = {
  sheet: [
    { key: "t", label: "Tebal", type: "number", unit: "mm", min: 1, max: 100, slider: false },
    { key: "sheetL", label: "Panjang lembar", type: "number", unit: "mm", min: 100, max: 4000, step: 10, slider: false },
    { key: "sheetW", label: "Lebar lembar", type: "number", unit: "mm", min: 100, max: 2000, step: 10, slider: false },
  ],
  bar: [
    { key: "p", label: "Profil", type: "text", placeholder: "mis. 40×40 atau Ø25", help: "Ukuran penampang batang." },
    { key: "wall", label: "Tebal dinding", type: "number", unit: "mm", min: 0, max: 10, step: 0.1, slider: false, help: "Isi 0 untuk batang pejal (kayu)." },
    { key: "stock", label: "Panjang batang", type: "number", unit: "mm", min: 500, max: 12000, step: 100, slider: false },
  ],
  piece: [{ key: "size", label: "Ukuran / tipe", type: "text", placeholder: "mis. 35 mm, 45 cm full extension" }],
  meter: [{ key: "roll", label: "Lebar gulungan", type: "number", unit: "cm", min: 10, max: 400, slider: false }],
}
const COMMON: FieldDef[] = [
  { key: "price", label: "Harga", type: "number", unit: "Rp", min: 0, max: 100_000_000, step: 1000, slider: false },
  { key: "active", label: "Aktif di editor", type: "boolean" },
]

const n = (x: number) => x.toLocaleString("id-ID")
/** ringkasan ukuran stok sesuai cara hitung, data kosong ditulis "–" */
function size(m: Mat) {
  switch (m.calc) {
    case "sheet": return m.sheet ? `${n(m.sheet[0])} × ${n(m.sheet[1])} · tebal ${m.t ?? "–"} mm` : "–"
    case "bar": {
      const prof = typeof m.p === "number" ? `${m.p} × ${m.p}` : (m.p ?? "–")
      return `${prof}${m.wall ? ` · dinding ${n(m.wall)}` : ""} mm · ${m.stock ? n(m.stock / 1000) : "–"} m`
    }
    case "piece": return m.size ?? "–"
    case "meter": return m.roll ? `gulungan ${m.roll} cm` : "–"
  }
}

const blank = (): Values => ({ name: "", category: "", calc: "sheet", t: 18, sheetL: 2440, sheetW: 1220, wall: 0, stock: 6000, roll: 140, price: 0, active: true, specs: [], finishes: [] })
const toForm = (m: Mat): Values => ({ ...m, sheetL: m.sheet?.[0], sheetW: m.sheet?.[1], price: m.price.value, active: m.active !== false, specs: m.specs.map((s) => ({ ...s })) })

export default function Materials() {
  const [items, setItems] = useState<Mat[]>(catalogItems)
  const [cat, setCat] = useState("semua")
  const [q, setQ] = useState("")
  const [edit, setEdit] = useState<Values | null>(null)
  const categories = useMemo(() => [...new Set(items.map((m) => m.category))].sort((a, b) => a.localeCompare(b, "id")), [items])
  const list = useMemo(() => items.filter((m) => (cat === "semua" || m.category === cat) &&
    (m.name + " " + m.category).toLowerCase().includes(q.toLowerCase())), [items, cat, q])

  const save = (v: Values) => {
    const calc = v.calc as Calc
    const m: Mat = {
      active: v.active !== false,
      id: String(v.id ?? "m-" + Date.now()), name: String(v.name).trim(), category: String(v.category).trim(), calc,
      price: { value: Number(v.price) || 0, unit: CALC[calc].unit },
      t: v.t as number, sheet: calc === "sheet" ? [Number(v.sheetL), Number(v.sheetW)] : undefined,
      p: v.p as string, wall: v.wall as number, stock: v.stock as number, size: v.size as string, roll: v.roll as number,
      finishes: (v.finishes as Mat["finishes"]) ?? [], fields: v.fields as unknown[],
      specs: ((v.specs as Spec[]) ?? []).filter((s) => s.name.trim()),
    }
    try { saveMaterial(m) } catch (error) {
      window.alert(error instanceof Error ? error.message : "Material gagal disimpan.")
      return
    }
    setItems(catalogItems())
    setEdit(null)
  }

  return (
    <>
      <PageHeader title="Material" desc="Database material. Kategori dan spesifikasi bebas, material baru langsung bisa dipakai di editor."
        actions={<Button aria-label="Material baru" onClick={() => setEdit(blank())}><Plus /> <span className="hidden sm:inline">Material baru</span></Button>} />
      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <Tabs value={cat} onValueChange={setCat} className="-mx-1 max-w-full min-w-0 overflow-x-auto px-1">
            <TabsList>
              <TabsTrigger value="semua">Semua <span className="text-muted-foreground tabular-nums">{items.length}</span></TabsTrigger>
              {categories.map((c) => (
                <TabsTrigger key={c} value={c}>{c} <span className="text-muted-foreground tabular-nums">{items.filter((m) => m.category === c).length}</span></TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="relative ml-auto w-full sm:w-56">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Cari material" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari material" />
          </div>
        </div>
        <Table>
          <TableHeader><TableRow>
            <TableHead className="pl-4">Material</TableHead><TableHead className="hidden sm:table-cell">Kategori</TableHead>
            <TableHead className="hidden md:table-cell">Ukuran stok</TableHead><TableHead className="hidden lg:table-cell">Spesifikasi</TableHead>
            <TableHead className="pr-4 text-right">Harga</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {list.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
              Nggak ada material yang cocok. Tambah lewat tombol Material baru.</TableCell></TableRow>}
            {list.map((m) => (
              <TableRow key={m.id} className="cursor-pointer" onClick={() => setEdit(toForm(m))}>
                <TableCell className="pl-4">
                  <span className="flex min-w-0 items-center gap-2.5 whitespace-normal">
                    <span className="size-8 shrink-0 rounded-lg border border-black/10" style={{ background: m.finishes[0]?.color }} />
                    <span><span className="font-medium">{m.name}</span>
                      <span className="block text-xs text-muted-foreground"><span className="sm:hidden">{m.category} · </span>dihitung per {CALC[m.calc].unit}</span></span>
                  </span>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{m.category}</TableCell>
                <TableCell className="hidden text-xs text-muted-foreground tabular-nums md:table-cell">{size(m)}</TableCell>
                <TableCell className="hidden max-w-56 truncate text-xs text-muted-foreground lg:table-cell">
                  {m.specs.length ? m.specs.map((s) => `${s.name}: ${s.value}${s.unit ? " " + s.unit : ""}`).join(" · ") : "–"}
                </TableCell>
                <TableCell className="pr-4 text-right"><span className="font-medium tabular-nums">{rp(m.price.value)}</span><span className="block text-xs text-muted-foreground">per {m.price.unit}</span></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {edit && <MaterialSheet key={String(edit.id ?? "new")} initial={edit} categories={categories} onClose={() => setEdit(null)} onSave={save} />}
    </>
  )
}

function MaterialSheet({ initial, categories, onClose, onSave }: {
  initial: Values; categories: string[]; onClose: () => void; onSave: (v: Values) => void
}) {
  const [v, setV] = useState<Values>(initial)
  const set = (k: string, x: unknown) => setV((p) => ({ ...p, [k]: x }))
  const calc = v.calc as Calc
  const specs = (v.specs as Spec[]) ?? []
  const setSpec = (i: number, patch: Partial<Spec>) => set("specs", specs.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const valid = String(v.name ?? "").trim() !== "" && String(v.category ?? "").trim() !== ""

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{initial.id ? String(initial.name) : "Material baru"}</SheetTitle>
          <SheetDescription>Kategori dan spesifikasi bebas. Cuma cara hitung yang dipilih, karena itu yang dipakai buat hitung bahan dan harga.</SheetDescription>
        </SheetHeader>
        <form id="mat-form" className="grid min-w-0 flex-1 content-start gap-5 overflow-x-hidden overflow-y-auto px-4 pb-4 [&>*]:min-w-0"
          onSubmit={(e) => { e.preventDefault(); if (valid) onSave(v) }}>
          <div className="grid gap-2">
            <Label htmlFor="mname">Nama material</Label>
            <Input id="mname" required value={String(v.name ?? "")} onChange={(e) => set("name", e.target.value)} placeholder="mis. Marmer Carrara 20 mm" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="mcat">Kategori</Label>
            <Input id="mcat" required list="mat-categories" autoComplete="off" value={String(v.category ?? "")}
              onChange={(e) => set("category", e.target.value)} placeholder="Ketik bebas, mis. Batu alam, Rotan, Akrilik" />
            <datalist id="mat-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <div className="flex flex-wrap gap-1.5" aria-label="Kategori yang sudah ada">
              {categories.map((c) => (
                <button key={c} type="button" onClick={() => set("category", c)}
                  className="h-7 rounded-full border px-2.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-foreground aria-pressed:text-foreground"
                  aria-pressed={v.category === c}>{c}</button>
              ))}
            </div>
          </div>

          <Separator />
          <div className="grid gap-2">
            <span id="calc-label" className="text-sm font-medium">Dihitung per</span>
            <div role="radiogroup" aria-labelledby="calc-label" className="grid grid-cols-2 gap-2">
              {(Object.keys(CALC) as Calc[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={calc === k} onClick={() => set("calc", k)}
                  className={cn("min-w-0 rounded-lg border px-3 py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50",
                    calc === k && "border-foreground bg-muted/60")}>
                  <span className="block font-medium">{CALC[k].label}</span>
                  <span className="block text-xs text-muted-foreground">harga per {CALC[k].unit}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{CALC[calc].hint}</p>
          </div>
          <DynamicFields fields={CALC_FIELDS[calc]} values={v} onChange={set} />

          <Separator />
          <DynamicFields fields={[{ ...COMMON[0], label: `Harga per ${CALC[calc].unit}` } as FieldDef, COMMON[1]]} values={v} onChange={set} />

          <Separator />
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Spesifikasi tambahan</legend>
            {specs.length === 0 && <p className="text-xs text-muted-foreground">Belum ada. Contoh: Kekerasan 3 Mohs, Berat 1,9 kg/m.</p>}
            {specs.length > 0 && (
              <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_64px_36px] gap-2 text-xs text-muted-foreground" aria-hidden>
                <span>Nama</span><span>Nilai</span><span>Satuan</span><span />
              </div>
            )}
            {specs.map((s, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_64px_36px] gap-2">
                <Input aria-label={`Nama spesifikasi ${i + 1}`} value={s.name} placeholder="Kekerasan" onChange={(e) => setSpec(i, { name: e.target.value })} />
                <Input aria-label={`Nilai spesifikasi ${i + 1}`} value={s.value} placeholder="3" onChange={(e) => setSpec(i, { value: e.target.value })} />
                <Input aria-label={`Satuan spesifikasi ${i + 1}`} value={s.unit} placeholder="Mohs" onChange={(e) => setSpec(i, { unit: e.target.value })} />
                <Button type="button" variant="ghost" size="icon" aria-label={`Hapus spesifikasi ${i + 1}`}
                  onClick={() => set("specs", specs.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="justify-self-start"
              onClick={() => set("specs", [...specs, { name: "", value: "", unit: "" }])}><Plus /> Tambah spesifikasi</Button>
          </fieldset>

          {Array.isArray(v.finishes) && (v.finishes as any[]).length > 0 && (
            <div className="grid gap-2">
              <span className="text-sm font-medium">Finishing</span>
              <div className="flex flex-wrap gap-1.5">{(v.finishes as any[]).map((f) => (
                <span key={f.id} className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-xs"><span className="size-3.5 rounded-sm border" style={{ background: f.color }} />{f.name}</span>))}
              </div>
            </div>
          )}
        </form>
        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="outline" onClick={onClose}>Batal</Button>
          <Button type="submit" form="mat-form" disabled={!valid}>Simpan material</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
