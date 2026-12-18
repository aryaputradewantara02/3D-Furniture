import { useState } from "react"
import { FilePlus2, ImageUp, LayoutTemplate } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { STATUS, type Status } from "../mock"
import { go } from "../router"

export function StatusBadge({ s }: { s: Status }) {
  return <span className={cn("inline-flex h-6 items-center rounded-md px-2 text-xs font-medium", STATUS[s].cls)}>{STATUS[s].label}</span>
}

/** Thumbnail proyek: siluet meja dari warna material utama (pengganti render 3D sampai ekspor gambar tersedia) */
export function Thumb({ color, className }: { color: string; className?: string }) {
  return (
    <div className={cn("grid place-items-center overflow-hidden rounded-xl bg-stage", className)}>
      <svg viewBox="0 0 120 80" className="w-3/4" aria-hidden>
        <ellipse cx="60" cy="70" rx="44" ry="4" fill="rgb(0 0 0 / 0.06)" />
        <rect x="58.5" y="26" width="3" height="22" rx="1" fill="#46464a" opacity="0.55" />
        <path d="M18 30 L60 18 L102 30 L60 42 Z" fill={color} stroke="rgb(0 0 0 / 0.28)" />
        <path d="M18 30 L60 42 L60 46 L18 34 Z" fill={color} style={{ filter: "brightness(0.85)" }} />
        <path d="M60 42 L102 30 L102 34 L60 46 Z" fill={color} style={{ filter: "brightness(0.72)" }} />
        {[[21, 34], [60, 46], [99, 34]].map(([x, y], i) => <rect key={i} x={x - 1.5} y={y - 1} width="3" height="27" rx="1" fill="#46464a" />)}
      </svg>
    </div>
  )
}

const STARTS = [
  { id: "ref", icon: ImageUp, title: "Dari foto referensi", desc: "AI membaca foto, lalu menyusun desain per bagian.", badge: "Tahap 6" },
  { id: "tpl", icon: LayoutTemplate, title: "Dari template", desc: "Pilih meja, rak, atau lemari, lalu isi ukurannya." },
  { id: "blank", icon: FilePlus2, title: "Kosong", desc: "Mulai dari komponen dasar: papan, batang, kaki." },
]

export function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [start, setStart] = useState("tpl")
  const [name, setName] = useState("")
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Proyek baru</DialogTitle>
          <DialogDescription>Mau mulai dari mana? Semua jalur berakhir di editor yang sama.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2" role="radiogroup" aria-label="Cara mulai">
          {STARTS.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={start === s.id} onClick={() => setStart(s.id)}
              className={cn("flex items-start gap-3 rounded-xl border p-3 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50",
                start === s.id && "border-brand bg-brand/5 hover:bg-brand/5")}>
              <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg bg-muted", start === s.id && "bg-brand text-white")}><s.icon className="size-5" /></span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-medium">{s.title}
                  {s.badge && <span className="rounded border px-1 text-[10px] text-muted-foreground">{s.badge}</span>}</span>
                <span className="block text-xs text-muted-foreground">{s.desc}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="pname">Nama proyek</Label>
          <Input id="pname" placeholder="mis. Meja kerja ruang rapat" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button onClick={() => { onOpenChange(false); go("/proyek/p-01") }}>Buat & buka editor</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
