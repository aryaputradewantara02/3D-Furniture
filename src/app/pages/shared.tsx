import { useEffect, useRef, useState } from "react"
import { FilePlus2, ImageUp, LayoutTemplate, Rotate3d } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { MiniSpecViewer, renderSpecThumbnail } from "@/ai3d/GlbViewer"
import { STATUS, type Status } from "../mock"
import { updateProjectThumb } from "../store"
import { go } from "../router"

export function StatusBadge({ s }: { s: Status }) {
  return <span className={cn("inline-flex h-6 items-center rounded-md px-2 text-xs font-medium", STATUS[s].cls)}>{STATUS[s].label}</span>
}

/** Thumbnail proyek: mendukung 3D interaktif langsung di dalam kartu (drag putar, scroll zoom) atau snapshot 3D */
export function Thumb({
  color,
  project,
  interactive,
  onOpen,
  className,
}: {
  color: string
  project?: { id: string; thumb?: string; design?: any }
  interactive?: boolean
  onOpen?: () => void
  className?: string
}) {
  const spec = project?.design?.ai3d?.spec
  const initialImg = project?.thumb?.startsWith("data:image/") ? project.thumb : color?.startsWith("data:image/") ? color : ""
  const [imgUrl, setImgUrl] = useState<string>(initialImg)
  const [inView, setInView] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const miniRef = useRef<MiniSpecViewer | null>(null)
  const downPos = useRef<{ x: number; y: number } | null>(null)

  // Pantau visibilitas kartu agar WebGL hanya aktif saat kartu tampil di layar
  useEffect(() => {
    if (!interactive || !spec || !wrapRef.current) return
    const io = new IntersectionObserver(
      (entries) => setInView(entries.some((e) => e.isIntersecting)),
      { rootMargin: "120px" }
    )
    io.observe(wrapRef.current)
    return () => io.disconnect()
  }, [interactive, spec])

  // Jalankan MiniSpecViewer 3D interaktif
  useEffect(() => {
    if (!interactive || !inView || !spec || !stageRef.current) return
    const viewer = new MiniSpecViewer(stageRef.current, spec)
    miniRef.current = viewer
    return () => {
      viewer.dispose()
      miniRef.current = null
    }
  }, [interactive, inView, spec])

  // Fallback snapshot statis untuk tampilan tabel/kecil
  useEffect(() => {
    const existing = project?.thumb?.startsWith("data:image/") ? project.thumb : color?.startsWith("data:image/") ? color : ""
    if (existing) {
      setImgUrl(existing)
      return
    }
    if (!spec || !project?.id) return
    const snap = renderSpecThumbnail(spec)
    if (snap) {
      setImgUrl(snap)
      updateProjectThumb(project.id, snap)
    }
  }, [color, project, spec])

  if (interactive && spec) {
    return (
      <div
        ref={wrapRef}
        onMouseEnter={() => miniRef.current?.setAutoRotate(true)}
        onMouseLeave={() => miniRef.current?.setAutoRotate(false)}
        onPointerDown={(e) => {
          downPos.current = { x: e.clientX, y: e.clientY }
          miniRef.current?.setAutoRotate(false)
        }}
        onPointerUp={(e) => {
          if (!downPos.current || !onOpen) return
          const dx = e.clientX - downPos.current.x
          const dy = e.clientY - downPos.current.y
          downPos.current = null
          // Klik singkat (< 5px) tetap membuka editor proyek; drag (> 5px) hanya memutar 3D
          if (dx * dx + dy * dy < 25) onOpen()
        }}
        className={cn("group/thumb relative cursor-grab overflow-hidden rounded-xl bg-stage select-none active:cursor-grabbing", className)}
      >
        {!inView && imgUrl && <img src={imgUrl} alt="" className="h-full w-full object-cover" />}
        <div ref={stageRef} className="h-full w-full" />
        <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-background/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground opacity-80 shadow-sm backdrop-blur transition-opacity group-hover/thumb:opacity-100">
          <Rotate3d className="size-3" /> 3D Interaktif
        </span>
      </div>
    )
  }

  if (imgUrl) {
    return (
      <div onClick={onOpen} className={cn("overflow-hidden rounded-xl bg-stage", onOpen && "cursor-pointer", className)}>
        <img src={imgUrl} alt="" className="h-full w-full object-cover" />
      </div>
    )
  }

  return (
    <div onClick={onOpen} className={cn("grid place-items-center overflow-hidden rounded-xl bg-stage", onOpen && "cursor-pointer", className)}>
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
