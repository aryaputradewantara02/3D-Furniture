import { useEffect, useMemo, useRef, useState } from "react"
import { Download, FileText, Layers, Loader2, Minus, Plus, Ruler, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"
import { fmtLen, type LengthUnit } from "@/lib/units"
import { exportModel } from "./export-model.js"

/* Blueprint dari mesin ekspor (CadCraft untuk gambar 2D, build123d untuk STEP/GLB).
   Desain (hasil engine) dikirim ke server; server menjalankan engine/export.py di belakang
   dan menyimpan hasil per isi desain, jadi desain yang sama tidak dibuat dua kali. */

export type ExportResult = {
  ok: boolean; stage: "2d" | "done"; files: string[]; warnings: string[]
  overall: { W: number; D: number; H: number }; parts: number
  cutlist: { id: string; part: string; qty: number; material: string; shape: string; length_mm: number | ""; width_mm: number | ""; thickness_mm: number | ""; bar_length_mm: number | ""; finish: string }[]
  timing?: { cadcraft_s: number; solid3d_s: number }
  nesting?: { material: string; sheets: number; usage_pct: number }[]
}
export type ExportState = { status: "idle" | "waiting" | "running" | "done" | "error"; job?: string; result?: ExportResult; error?: string }

/** Kirim desain ke mesin ekspor setiap kali desain berhenti berubah (jeda 900 ms). */
export function useExport(enabled: boolean, model: any, meta: { name?: string; client?: string; template?: string }) {
  const payload = useMemo(() => exportModel(model, meta), [model, meta.name, meta.client, meta.template])
  const key = useMemo(() => JSON.stringify(payload), [payload])
  const [st, setSt] = useState<ExportState>({ status: "idle" })
  const seq = useRef(0)
  useEffect(() => {
    if (!enabled || !payload.parts.length) return
    const my = ++seq.current
    setSt((s) => ({ ...s, status: "waiting", error: undefined }))
    const t = window.setTimeout(async () => {
      try {
        const r = await fetch("/api/export", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: payload }) })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || "Mesin ekspor menolak desain ini.")
        while (my === seq.current) {
          const q = await fetch("/api/export/" + d.job).then((x) => x.json())
          if (my !== seq.current) return
          if (q.status === "error") throw new Error(q.error || "Mesin ekspor gagal.")
          setSt({ status: q.status === "done" ? "done" : "running", job: d.job, result: q.result })
          if (q.status === "done") return
          await new Promise((ok) => setTimeout(ok, 1000))
        }
      } catch (e: any) {
        if (my === seq.current) setSt((s) => ({ ...s, status: "error", error: e?.message || "Mesin ekspor gagal." }))
      }
    }, 900)
    return () => { clearTimeout(t) }
  }, [enabled, key])
  return st
}

const GROUPS: { label: string; files: { file: string; label: string; note: string }[] }[] = [
  { label: "Gambar kerja", files: [
    { file: "blueprint.pdf", label: "PDF", note: "Gambar kerja siap cetak" },
    { file: "blueprint.dwg", label: "DWG", note: "Gambar kerja untuk AutoCAD" },
    { file: "blueprint.dxf", label: "DXF", note: "Gambar kerja untuk CAD apa pun" }] },
  { label: "Potong", files: [
    { file: "cutlist.csv", label: "Daftar CSV", note: "Daftar potong untuk Excel/Sheets" },
    { file: "panels.dxf", label: "Lembar DXF", note: "Susunan papan di lembar stok (nesting) untuk CNC/panel saw" }] },
  { label: "3D", files: [
    { file: "model.step", label: "STEP", note: "Solid presisi untuk SolidWorks/Fusion" },
    { file: "model.glb", label: "GLB", note: "Model untuk Blender/web" }] },
]

/** tombol segmen dengan status aktif yang jelas */
export const segOn = "data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90"

export function BlueprintView({ exp, unit, className }: { exp: ExportState; unit: LengthUnit; className?: string }) {
  const [sheet, setSheet] = useState<"blueprint" | "panels">("blueprint")
  const [zoom, setZoom] = useState(1)
  const r = exp.result
  const has = (f: string) => !!r?.files.includes(f)
  const show = sheet === "panels" && has("panels.svg") ? "panels.svg" : "blueprint.svg"
  const src = exp.job && r && has(show) ? `/exports/${exp.job}/${show}` : undefined
  const busy = exp.status === "waiting" || exp.status === "running"
  const step3d = !!r && r.stage !== "done"
  const names = Object.fromEntries((r?.cutlist ?? []).map((c) => [c.id.toLowerCase().replace(/[^a-z0-9]+/g, "-"), c.part]))
  const partFiles = (r?.files ?? []).filter((f) => f.startsWith("parts/"))
  const status = exp.status === "error" ? "Gagal" : busy && !r ? "Menggambar…" : busy ? "Memperbarui…" : step3d ? "Model 3D STEP masih dibuat…" : r ? "Siap" : ""
  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border bg-background shadow-incad-float", className)} data-testid="blueprint">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {has("panels.svg") ? (
            <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={sheet} onValueChange={(v) => v && setSheet(v as any)} aria-label="Lembar">
              <ToggleGroupItem value="blueprint" className={cn("px-2.5 text-xs", segOn)}>Gambar kerja</ToggleGroupItem>
              <ToggleGroupItem value="panels" className={cn("px-2.5 text-xs", segOn)}>Lembar potong</ToggleGroupItem>
            </ToggleGroup>
          ) : <span className="text-sm font-medium">Gambar kerja</span>}
          <span className="ml-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground" data-testid="bp-status">
            {busy || step3d ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : r && exp.status === "done" && <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />}{status}
          </span>
        </div>
        <div className="ml-auto flex items-center rounded-lg border">
          <Button variant="ghost" size="icon" className="size-8 rounded-r-none" aria-label="Perkecil" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z / 1.5))}><Minus /></Button>
          <button type="button" className="h-8 border-x px-2 font-mono text-xs tabular-nums" onClick={() => setZoom(1)} aria-label="Pas layar" title="Pas layar">{zoom === 1 ? "Pas" : Math.round(zoom * 100) + "%"}</button>
          <Button variant="ghost" size="icon" className="size-8 rounded-l-none" aria-label="Perbesar" disabled={zoom >= 6} onClick={() => setZoom((z) => Math.min(6, z * 1.5))}><Plus /></Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto bg-white" data-testid="bp-canvas">
        {src ? (
          <img src={src} alt={sheet === "panels" ? "Lembar potong papan" : "Gambar kerja tampak depan, samping, atas"} draggable={false}
            className={cn("block select-none", zoom === 1 ? "h-auto w-full p-2 lg:size-full lg:object-contain" : "h-auto max-w-none")}
            style={zoom === 1 ? undefined : { width: `${zoom * 100}%` }} data-testid="bp-image" />
        ) : exp.status === "error" ? null : (
          <div className="grid h-full min-h-40 place-items-center text-sm text-muted-foreground"><span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> CadCraft lagi menggambar…</span></div>
        )}
        {exp.status === "error" && (
          <div className="m-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {exp.error}
          </div>
        )}
      </div>

      {r && (
        <div className="grid gap-2 border-t px-3 py-2.5">
          <div className="flex flex-wrap gap-x-4 gap-y-2" data-testid="bp-files">
            {GROUPS.map((g) => (
              <div key={g.label} className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">{g.label}</span>
                <div className="flex">
                  {g.files.map((f, i) => {
                    const ok = has(f.file)
                    if (!ok && !(step3d && f.file.startsWith("model."))) return null
                    const cls = cn("h-8 gap-1 px-2.5 text-xs", i > 0 && "-ml-px", "rounded-none first:rounded-l-md last:rounded-r-md")
                    return ok ? (
                      <Button key={f.file} variant="outline" size="sm" className={cls} asChild title={f.note}>
                        <a href={`/exports/${exp.job}/${f.file}?download`} download><Download className="size-3.5" />{f.label}</a>
                      </Button>
                    ) : (
                      <Button key={f.file} variant="outline" size="sm" className={cls} disabled title="Masih dibuat"><Loader2 className="size-3.5 animate-spin" />{f.label}</Button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Ruler className="mt-px size-3.5 shrink-0" /> <span>Luar {fmtLen(r.overall.W, unit)} × {fmtLen(r.overall.D, unit)} × {fmtLen(r.overall.H, unit)} {unit} · gambar kerja dalam mm · dibuat CadCraft</span>
          </p>
          {!!r.nesting?.length && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="bp-nesting">
              <Layers className="mt-px size-3.5 shrink-0" />
              <span>Butuh lembaran: {r.nesting.map((n, i) => (
                <span key={n.material}>{i > 0 && ", "}<b className="font-medium text-foreground">{n.material} × {n.sheets}</b> (terpakai {n.usage_pct}%)</span>
              ))}. Susunannya di tab Lembar potong.</span>
            </p>
          )}
          {partFiles.length > 0 && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <FileText className="mt-px size-3.5 shrink-0" />
              <span>DXF per papan (CNC):{" "}
                {partFiles.map((f, i) => (
                  <span key={f}>{i > 0 && ", "}<a href={`/exports/${exp.job}/${f}?download`} download className="text-foreground underline underline-offset-2">{names[f.slice(6, -4)] ?? f.slice(6, -4)}</a></span>
                ))}
              </span>
            </p>
          )}
          {r.warnings.length > 0 && <p className="text-xs text-amber-700">{r.warnings.join(" · ")}</p>}
        </div>
      )}
    </div>
  )
}
