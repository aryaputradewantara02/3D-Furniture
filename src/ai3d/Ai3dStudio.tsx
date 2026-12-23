import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Box, Check, Copy, Camera, Download, FolderOpen, Grid3x3, ImagePlus, KeyRound,
  Layers, Link2, Loader2, MessageSquare, Play, RotateCcw, RotateCw, Save, Send, Sparkles, Sun, Trash2, Wand2, X, Zap,
} from "lucide-react"
import { EditorNav } from "@/editor/EditorNav"
import { floating } from "@/app/AppShell"
import { getProject, newId, saveProject } from "@/app/store"
import { go } from "@/app/router"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { DEFAULT_EXPOSURE, GlbViewer, buildGlbFromSpec, generateDemoGlb, type CameraView, type ModelStats, type PartAction, type PartActionType, type Vision3dPart, type Vision3dSpec } from "./GlbViewer"
import { matchToPhoto, waitForJob } from "./photoCheck"

type ProviderId = "vision" | "demo" | "fal" | "meshy" | "tripo"

type ServerConfig = {
  defaultProvider: ProviderId
  configured: Record<"vision" | "fal" | "meshy" | "tripo", boolean>
  visionModel?: string
  /** Berapa kali AI boleh memperbaiki hasil setelah dibandingkan dengan foto (0 = tidak dibandingkan) */
  fixRounds?: number
}

type GeneratedItem = {
  id: string
  label: string
  provider: ProviderId | "local"
  mode: "image" | "text" | "local"
  prompt?: string
  thumb?: string
  modelUrl?: string       // URL server (/generated-3d/...) jika berasal dari API
  blob?: Blob             // Blob in-memory untuk mode demo / file lokal
  spec?: Vision3dSpec     // Spesifikasi per komponen (agar bisa klik 2x & edit per bagian)
  createdAt: string
}

type PartChatEntry = {
  id: string
  partLabel: string
  prompt: string
  reply: string
}

type RoomChatMsg = {
  id: string
  role: "user" | "assistant"
  text: string
  image?: string
  itemId?: string
  itemLabel?: string
  partsCount?: number
  error?: boolean
  time: string
}

const PROVIDER_META: Record<ProviderId, { name: string; desc: string; supportsText: boolean; envVar: string }> = {
  vision: { name: "AI Vision → 3D (Gateway Aktif)", desc: "Menganalisis foto/teks dengan AI (opus) lalu membangun model 3D .GLB sesuai bentuk, warna & bahan foto.", supportsText: true, envVar: "INCAD_AI_KEY" },
  fal: { name: "fal.ai (TRELLIS)", desc: "Image-to-3D mesh fotorealistis cepat & detail (butuh FAL_KEY).", supportsText: false, envVar: "FAL_KEY" },
  meshy: { name: "Meshy API", desc: "Foto ke 3D & Teks ke 3D mesh PBR (butuh MESHY_API_KEY).", supportsText: true, envVar: "MESHY_API_KEY" },
  tripo: { name: "Tripo3D API", desc: "Geometri & tekstur furnitur fotorealistis (butuh TRIPO_API_KEY).", supportsText: true, envVar: "TRIPO_API_KEY" },
  demo: { name: "Mode Demo (Contoh Statis)", desc: "Contoh cepat tanpa AI (hanya mengubah warna model contoh).", supportsText: true, envVar: "-" },
}

const MATERIAL_LABEL: Record<Vision3dPart["material"], string> = {
  wood: "Kayu",
  fabric: "Kain + Busa",
  leather: "Kulit + Busa",
  metal: "Logam / Besi",
  glass: "Kaca",
  marble: "Marmer / Batu",
  plastic: "Plastik / Akrilik",
}

// Massa jenis estimasi (kg/m³) untuk perkiraan berat komponen furnitur
const MATERIAL_DENSITY: Record<Vision3dPart["material"], number> = {
  wood: 650,
  fabric: 120,
  leather: 180,
  metal: 2400,
  glass: 2500,
  marble: 2700,
  plastic: 1100,
}

const SHAPE_LABEL: Record<Vision3dPart["shape"], string> = {
  rounded_box: "Kotak Halus",
  cushion: "Bantal Empuk",
  curved_arm: "Lengan Melengkung",
  tufted_back: "Sandaran Berkancing",
  splayed_leg: "Kaki Miring",
  box: "Kotak Tegas",
  cylinder: "Silinder / Bulat",
  sphere: "Bola / Oval",
  cone: "Kerucut",
}

// Bentuk empuk tidak mengisi penuh kotak ukurannya; dipakai untuk perkiraan volume & berat
const SOFT_FILL: Partial<Record<Vision3dPart["shape"], number>> = { cushion: 0.8, curved_arm: 0.46, tufted_back: 0.9 }

const ACTION_LABEL: Record<PartActionType, string> = {
  flip_open: "Buka Tutup (Flip-Open)",
  pop_up: "Naik / Pop-Up",
  slide_out: "Tarik Keluar (Laci)",
  hinge_left: "Pintu Engsel Kiri",
  hinge_right: "Pintu Engsel Kanan",
}

function calcPartSpec(part: Vision3dPart, scaleX: number, scaleY: number, scaleZ: number) {
  const wM = part.size[0] * scaleX
  const hM = part.size[1] * scaleY
  const dM = part.size[2] * scaleZ
  const wMm = Math.round(wM * 1000)
  const hMm = Math.round(hM * 1000)
  const dMm = Math.round(dM * 1000)

  let volumeM3 = wM * hM * dM
  let areaM2 = 2 * (wM * hM + wM * dM + hM * dM)
  if (part.shape === "cylinder") {
    const r = (wM + dM) / 4
    volumeM3 = Math.PI * r * r * hM
    areaM2 = 2 * Math.PI * r * (r + hM)
  } else if (part.shape === "sphere") {
    volumeM3 = (4 / 3) * Math.PI * (wM / 2) * (hM / 2) * (dM / 2)
    areaM2 = 4 * Math.PI * Math.pow((wM * hM + wM * dM + hM * dM) / 12, 1)
  } else if (part.shape === "cone") {
    const r = Math.max(wM, dM) / 2
    volumeM3 = (1 / 3) * Math.PI * r * r * hM
    areaM2 = Math.PI * r * (r + Math.hypot(r, hM))
  }

  volumeM3 *= SOFT_FILL[part.shape] ?? 1
  if (part.shape === "splayed_leg") {
    // Kotak ukurannya termasuk kemiringan, jadi volume dihitung dari batang kakinya saja
    const r = Math.min(part.radius || 0.025, wM / 2, dM / 2)
    volumeM3 = Math.PI * r * r * hM * 0.6
    areaM2 = 2 * Math.PI * r * hM * 0.76
  }

  const weightKg = volumeM3 * (MATERIAL_DENSITY[part.material] ?? 650)
  const floorClearanceMm = Math.max(0, Math.round((part.pos[1] * scaleY - hM / 2) * 1000))
  const rotDeg: [number, number, number] = [
    Math.round((part.rot[0] * 180) / Math.PI),
    Math.round((part.rot[1] * 180) / Math.PI),
    Math.round((part.rot[2] * 180) / Math.PI),
  ]
  return {
    wMm, dMm, hMm,
    areaM2,
    volumeDm3: volumeM3 * 1000,
    weightKg,
    floorClearanceMm,
    posMm: [Math.round(part.pos[0] * scaleX * 1000), Math.round(part.pos[1] * scaleY * 1000), Math.round(part.pos[2] * scaleZ * 1000)] as [number, number, number],
    radiusMm: Math.round((part.radius || 0) * 1000),
    rotDeg,
  }
}

const KEY_STORAGE_PREFIX = "incad.ai3d.key."

function readSessionKey(p: ProviderId): string {
  if (p === "demo" || p === "vision") return ""
  try { return sessionStorage.getItem(KEY_STORAGE_PREFIX + p) || "" } catch { return "" }
}

function writeSessionKey(p: ProviderId, val: string) {
  if (p === "demo" || p === "vision") return
  try {
    if (val.trim()) sessionStorage.setItem(KEY_STORAGE_PREFIX + p, val.trim())
    else sessionStorage.removeItem(KEY_STORAGE_PREFIX + p)
  } catch { /* ignore */ }
}

function compressImage(file: File, maxDim = 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const c = document.createElement("canvas")
        c.width = Math.max(1, Math.round(img.width * scale))
        c.height = Math.max(1, Math.round(img.height * scale))
        const ctx = c.getContext("2d")
        if (!ctx) return reject(new Error("Canvas tidak tersedia"))
        ctx.drawImage(img, 0, 0, c.width, c.height)
        resolve(c.toDataURL("image/jpeg", 0.88))
      }
      img.onerror = () => reject(new Error("Gagal membaca file gambar"))
      img.src = String(reader.result)
    }
    reader.onerror = () => reject(new Error("Gagal membaca file"))
    reader.readAsDataURL(file)
  })
}

export default function Ai3dStudio({
  projectId,
  projectName,
  isNew,
}: {
  projectId?: string
  projectName?: string
  isNew?: boolean
  backHref?: string
}) {
  const railRef = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<GlbViewer | null>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const glbInputRef = useRef<HTMLInputElement>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)

  const [pid, setPid] = useState<string>(() => projectId || newId())
  const [name, setName] = useState<string>(() => projectName || (isNew ? "Desain AI 3D Baru" : "Proyek 3D"))
  const [provider, setProvider] = useState<ProviderId>("vision")
  const [serverCfg, setServerCfg] = useState<ServerConfig>({
    defaultProvider: "vision",
    configured: { vision: false, fal: false, meshy: false, tripo: false },
  })
  const [apiKeys, setApiKeys] = useState<Record<"fal" | "meshy" | "tripo", string>>(() => ({
    fal: readSessionKey("fal"),
    meshy: readSessionKey("meshy"),
    tripo: readSessionKey("tripo"),
  }))
  const [keyDialogOpen, setKeyDialogOpen] = useState(false)

  const [refImage, setRefImage] = useState<string>("")
  const [prompt, setPrompt] = useState<string>("")
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [stageText, setStageText] = useState("")
  const [error, setError] = useState("")

  const [items, setItems] = useState<GeneratedItem[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [chatMsgs, setChatMsgs] = useState<RoomChatMsg[]>([])
  const [stats, setStats] = useState<ModelStats | null>(null)
  const [selectedPartIndices, setSelectedPartIndices] = useState<number[]>([])
  const [partChatInput, setPartChatInput] = useState("")
  const [partChatBusy, setPartChatBusy] = useState(false)
  const [partChatErr, setPartChatErr] = useState("")
  const [partChatLog, setPartChatLog] = useState<PartChatEntry[]>([])
  const [openActions, setOpenActions] = useState<Record<number, boolean>>({})
  const [specCopied, setSpecCopied] = useState(false)

  // Kontrol tampilan & ukuran 3D (Panjang X, Lebar Z, Tinggi Y dalam mm)
  const [dimW, setDimW] = useState<number>(3000)
  const [dimD, setDimD] = useState<number>(1200)
  const [dimH, setDimH] = useState<number>(775)
  const [origDims, setOrigDims] = useState<{ w: number; d: number; h: number }>({ w: 3000, d: 1200, h: 775 })
  const [lockRatio, setLockRatio] = useState(false)
  const [exposure, setExposure] = useState<number>(DEFAULT_EXPOSURE)
  const [wireframe, setWireframe] = useState(false)
  const [autoRotate, setAutoRotate] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [savedNotice, setSavedNotice] = useState("")

  const activeItem = useMemo(() => items.find((x) => x.id === activeId) || null, [items, activeId])
  const primaryPartIdx = selectedPartIndices.length > 0 ? selectedPartIndices[0] : null
  const selectedPart = useMemo(() => (
    primaryPartIdx != null && activeItem?.spec?.parts[primaryPartIdx] ? activeItem.spec.parts[primaryPartIdx] : null
  ), [activeItem, primaryPartIdx])
  const selectedPartsList = useMemo(() => (
    activeItem?.spec ? selectedPartIndices.map((idx) => ({ idx, part: activeItem.spec!.parts[idx] })).filter((x) => !!x.part) : []
  ), [activeItem, selectedPartIndices])
  const scaleFactors = useMemo(() => ({
    x: origDims.w > 0 ? dimW / origDims.w : 1,
    y: origDims.h > 0 ? dimH / origDims.h : 1,
    z: origDims.d > 0 ? dimD / origDims.d : 1,
  }), [dimW, dimD, dimH, origDims])
  const selectedSpecs = useMemo(() => (
    selectedPartsList.map(({ idx, part }) => ({
      idx,
      part,
      spec: calcPartSpec(part, scaleFactors.x, scaleFactors.y, scaleFactors.z),
    }))
  ), [selectedPartsList, scaleFactors])
  const interactiveCount = useMemo(() => (
    activeItem?.spec?.parts.filter((p) => !!p.action).length ?? 0
  ), [activeItem])
  const anyActionOpen = useMemo(() => Object.values(openActions).some(Boolean), [openActions])

  const dimsMm = useMemo(() => (stats ? { w: Math.round(dimW), d: Math.round(dimD), h: Math.round(dimH) } : null), [stats, dimW, dimD, dimH])

  // Muat konfigurasi server AI 3D
  useEffect(() => {
    fetch("/api/3d/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: ServerConfig | null) => {
        if (!d) return
        setServerCfg(d)
        if (d.defaultProvider && d.defaultProvider !== "demo") setProvider(d.defaultProvider)
      })
      .catch(() => { })
  }, [])

  // Inisialisasi Three.js GLB Viewer
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const v = new GlbViewer(el, {
      onPartSelect: (idx) => {
        setPartChatErr("")
        if (idx == null) {
          setSelectedPartIndices([])
        } else {
          // Klik 2x di 3D menambah/membatalkan komponen ke daftar pilihan (bisa 1 atau lebih)
          setSelectedPartIndices((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]))
        }
      },
      onActionToggle: (idx, isOpen) => {
        setOpenActions((prev) => ({ ...prev, [idx]: isOpen }))
      },
    })
    viewerRef.current = v

    // Muat proyek lama jika ada URL GLB atau spec tersimpan
    const stored = projectId ? getProject(projectId) : undefined
    const savedAi3d = (stored?.design as any)?.ai3d
    if (savedAi3d?.name) setName(savedAi3d.name)
    if (Array.isArray(savedAi3d?.chatMsgs)) setChatMsgs(savedAi3d.chatMsgs)
    if (savedAi3d?.dimW) setDimW(savedAi3d.dimW)
    if (savedAi3d?.dimD) setDimD(savedAi3d.dimD)
    if (savedAi3d?.dimH) setDimH(savedAi3d.dimH)
    if (savedAi3d?.spec) {
      const spec = savedAi3d.spec as Vision3dSpec
      buildGlbFromSpec(spec).then((blob) => {
        const it: GeneratedItem = {
          id: "saved",
          label: savedAi3d.label || spec.name || stored?.name || "Model 3D Tersimpan",
          provider: savedAi3d.provider || "vision",
          mode: savedAi3d.mode || "image",
          prompt: savedAi3d.prompt,
          blob,
          spec,
          createdAt: stored?.updated || "Tersimpan",
        }
        setItems([it])
        setActiveId(it.id)
        return v.loadBlob(blob).then((st) => {
          setStats(st)
          const baseW = savedAi3d.dimW || spec.widthMm || Math.round(st.width * 1000) || 1800
          const r = st.width > 0 ? baseW / st.width : 1000
          const bw = Math.round(st.width * r), bd = Math.round(st.depth * r), bh = Math.round(st.height * r)
          v.setBaseDimsMm(bw, bd, bh)
          setOrigDims({ w: bw, d: bd, h: bh })
          if (savedAi3d.dimW && savedAi3d.dimD && savedAi3d.dimH) v.setDimensions(savedAi3d.dimW, savedAi3d.dimD, savedAi3d.dimH)
          else { setDimW(bw); setDimD(bd); setDimH(bh) }
        })
      }).catch(() => { })
    } else if (savedAi3d?.modelUrl) {
      const it: GeneratedItem = {
        id: "saved",
        label: savedAi3d.label || stored?.name || "Model 3D Tersimpan",
        provider: savedAi3d.provider || "demo",
        mode: savedAi3d.mode || "image",
        prompt: savedAi3d.prompt,
        thumb: savedAi3d.thumb,
        modelUrl: savedAi3d.modelUrl,
        createdAt: stored?.updated || "Tersimpan",
      }
      setItems([it])
      setActiveId(it.id)
      v.loadUrl(savedAi3d.modelUrl).then((st) => {
        setStats(st)
        const baseW = savedAi3d.dimW || Math.round(st.width * 1000) || 1800
        const r = st.width > 0 ? baseW / st.width : 1000
        const bw = Math.round(st.width * r), bd = Math.round(st.depth * r), bh = Math.round(st.height * r)
        v.setBaseDimsMm(bw, bd, bh)
        setOrigDims({ w: bw, d: bd, h: bh })
        if (savedAi3d.dimW && savedAi3d.dimD && savedAi3d.dimH) {
          v.setDimensions(savedAi3d.dimW, savedAi3d.dimD, savedAi3d.dimH)
        } else {
          setDimW(bw); setDimD(bd); setDimH(bh)
        }
      }).catch(() => { })
    }

    return () => {
      v.dispose()
      viewerRef.current = null
    }
  }, [projectId])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [chatMsgs, busy])

  useEffect(() => { viewerRef.current?.setWireframe(wireframe) }, [wireframe])
  useEffect(() => { viewerRef.current?.setAutoRotate(autoRotate) }, [autoRotate])
  useEffect(() => { viewerRef.current?.setGrid(showGrid) }, [showGrid])
  useEffect(() => { viewerRef.current?.setExposure(exposure) }, [exposure])
  useEffect(() => { viewerRef.current?.setDimensions(dimW, dimD, dimH) }, [dimW, dimD, dimH])

  // Sinkronkan highlight pilihan & daftar aksi interaktif ke GlbViewer
  useEffect(() => {
    viewerRef.current?.selectParts(selectedPartIndices)
  }, [selectedPartIndices, stats])

  useEffect(() => {
    const v = viewerRef.current
    if (!v || !activeItem?.spec) return
    const map: Record<number, PartAction> = {}
    activeItem.spec.parts.forEach((p, idx) => {
      if (p.action) map[idx] = p.action
    })
    v.setPartActions(map)
  }, [activeItem, stats])

  const updateDim = (axis: "w" | "d" | "h", nextVal: number) => {
    const v = Math.max(100, Math.min(8000, Math.round(nextVal) || 100))
    if (!lockRatio) {
      if (axis === "w") setDimW(v)
      else if (axis === "d") setDimD(v)
      else setDimH(v)
      return
    }
    const base = axis === "w" ? dimW : axis === "d" ? dimD : dimH
    const factor = base > 0 ? v / base : 1
    setDimW(Math.max(100, Math.round(dimW * factor)))
    setDimD(Math.max(100, Math.round(dimD * factor)))
    setDimH(Math.max(100, Math.round(dimH * factor)))
  }

  const loadItemIntoViewer = useCallback(async (item: GeneratedItem, preferredWidthMm?: number) => {
    const v = viewerRef.current
    if (!v) return
    setError("")
    setSelectedPartIndices([])
    setPartChatErr("")
    try {
      const st = item.blob ? await v.loadBlob(item.blob) : item.modelUrl ? await v.loadUrl(item.modelUrl) : null
      if (st) {
        setStats(st)
        const baseW = preferredWidthMm || Math.max(400, Math.round(st.width * 1000))
        const ratio = st.width > 0 ? baseW / st.width : 1000
        const w = Math.max(100, Math.round(st.width * ratio))
        const d = Math.max(100, Math.round(st.depth * ratio))
        const h = Math.max(100, Math.round(st.height * ratio))
        v.setBaseDimsMm(w, d, h)
        setOrigDims({ w, d, h })
        setDimW(w); setDimD(d); setDimH(h)
      }
      setActiveId(item.id)
    } catch (e: any) {
      setError("Gagal memuat model 3D: " + String(e?.message || e))
    }
  }, [])

  const handleImageFile = async (file?: File | null) => {
    if (!file) return
    if (!file.type.startsWith("image/")) {
      setError("File harus berupa gambar (JPG, PNG, atau WebP).")
      return
    }
    setError("")
    try {
      const dataUrl = await compressImage(file)
      setRefImage(dataUrl)
    } catch (e: any) {
      setError(String(e?.message || e))
    }
  }

  const handleLocalGlb = async (file?: File | null) => {
    if (!file) return
    setError("")
    const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    const item: GeneratedItem = {
      id: "glb-" + Date.now().toString(36),
      label: file.name.replace(/\.(glb|gltf)$/i, ""),
      provider: "local",
      mode: "local",
      blob: file,
      createdAt: time,
    }
    setItems((prev) => [item, ...prev])
    setChatMsgs((prev) => [...prev, {
      id: "m-" + Date.now().toString(36),
      role: "assistant",
      text: `File lokal "${item.label}.glb" dimuat ke viewport 3D.`,
      itemId: item.id,
      itemLabel: item.label,
      time,
    }])
    await loadItemIntoViewer(item)
  }

  const handleGenerate = async () => {
    setError("")
    const trimmedPrompt = prompt.trim()
    const attachedImg = refImage
    const effectiveMode: "image" | "text" = attachedImg ? "image" : "text"

    if (!attachedImg && !trimmedPrompt && provider !== "demo") {
      setError("Tulis deskripsi/perubahan atau lampirkan foto referensi terlebih dahulu.")
      return
    }
    if (provider === "fal" && !attachedImg) {
      setError("fal.ai TRELLIS khusus untuk foto referensi. Lampirkan foto atau pilih AI Vision / Meshy / Tripo3D.")
      return
    }

    const nowTime = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    const userMsg: RoomChatMsg = {
      id: "u-" + Date.now().toString(36),
      role: "user",
      text: trimmedPrompt || (attachedImg ? "Buatkan model 3D sesuai foto referensi ini." : "Buat demo furnitur 3D."),
      image: attachedImg || undefined,
      time: nowTime,
    }
    const nextHistory = [...chatMsgs, userMsg]
    setChatMsgs(nextHistory)
    setPrompt("")
    setRefImage("")

    setBusy(true)
    setProgress(8)
    setStageText(provider === "demo" ? "Menganalisis warna & membentuk mesh 3D..." : `Menghubungi ${PROVIDER_META[provider].name}...`)

    try {
      if (provider === "demo") {
        await new Promise((r) => setTimeout(r, 250))
        setProgress(45)
        setStageText("Membangun bantal & tekstur kain 3D (.GLB)...")
        const { blob, label } = await generateDemoGlb({ prompt: trimmedPrompt, imageDataUrl: attachedImg || undefined })
        setProgress(90)
        const item: GeneratedItem = {
          id: "demo-" + Date.now().toString(36),
          label: trimmedPrompt ? trimmedPrompt.slice(0, 42) : label,
          provider: "demo",
          mode: effectiveMode,
          prompt: trimmedPrompt || undefined,
          thumb: attachedImg || undefined,
          blob,
          createdAt: nowTime,
        }
        setItems((prev) => [item, ...prev])
        await loadItemIntoViewer(item)
        if (isNew && name === "Desain AI 3D Baru") setName(item.label)
        setChatMsgs((prev) => [...prev, {
          id: "a-" + Date.now().toString(36),
          role: "assistant",
          text: `Model demo "${item.label}" siap dilihat di viewport 3D.`,
          itemId: item.id,
          itemLabel: item.label,
          time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        }])
        setProgress(100)
        setStageText("Selesai")
        return
      }

      // Panggil API backend /api/3d/generate (bawa currentSpec & chatHistory agar revisi teks nyambung!)
      const key = provider === "vision" ? "" : apiKeys[provider]
      const res = await fetch("/api/3d/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          mode: effectiveMode,
          prompt: trimmedPrompt,
          image: attachedImg || undefined,
          currentSpec: !attachedImg && activeItem?.spec ? activeItem.spec : undefined,
          chatHistory: nextHistory.slice(-8).map((m) => ({ role: m.role, text: m.text })),
          apiKey: key || undefined,
        }),
      })
      const startData = await res.json().catch(() => ({}))
      if (!res.ok || !startData.job) {
        throw new Error(startData.error || `Server menolak permintaan (${res.status})`)
      }

      const jobId = startData.job as string
      const fixRounds = provider === "vision" && attachedImg ? serverCfg?.fixRounds ?? 0 : 0
      // Kalau hasilnya masih akan dibandingkan dengan foto, sisakan ruang di progress bar
      const generateShare = fixRounds > 0 ? 0.6 : 1
      const st = await waitForJob(jobId, (tick) => {
        setProgress(Math.round((tick.progress ?? 50) * generateShare))
        setStageText(tick.stage || "Memproses 3D...")
      })
      if (!st.modelUrl && !st.spec) throw new Error("AI 3D selesai tanpa hasil model.")

      let blob: Blob | undefined
      let itemLabel = trimmedPrompt ? trimmedPrompt.slice(0, 42) : `AI 3D (${PROVIDER_META[provider].name})`
      let specWidthMm: number | undefined
      let savedSpec: Vision3dSpec | undefined
      let checkNote = ""
      if (st.spec) {
        savedSpec = st.spec
        if (fixRounds > 0) {
          const matched = await matchToPhoto({
            spec: st.spec,
            photo: attachedImg,
            prompt: trimmedPrompt,
            fixRounds,
            onCheck: (n, total) => {
              setProgress(60 + Math.round((35 * (n - 0.5)) / total))
              setStageText(n === 1 ? "Membandingkan hasil dengan foto..." : `Mengecek ulang setelah diperbaiki (${n}/${total})...`)
            },
          })
          savedSpec = matched.spec
          blob = matched.blob
          checkNote = matched.note
        } else {
          setStageText("Merender mesh .GLB di browser...")
          blob = await buildGlbFromSpec(st.spec)
        }
        if (savedSpec.name) itemLabel = savedSpec.name
        if (savedSpec.widthMm) specWidthMm = savedSpec.widthMm
      }
      const doneTime = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
      const item: GeneratedItem = {
        id: jobId,
        label: itemLabel,
        provider,
        mode: effectiveMode,
        prompt: trimmedPrompt || undefined,
        thumb: attachedImg || undefined,
        modelUrl: st.modelUrl || undefined,
        blob,
        spec: savedSpec,
        createdAt: doneTime,
      }
      setItems((prev) => [item, ...prev])
      await loadItemIntoViewer(item, specWidthMm)
      if (isNew && name === "Desain AI 3D Baru") setName(item.label)
      setChatMsgs((prev) => [...prev, {
        id: "a-" + jobId.slice(0, 8),
        role: "assistant",
        text: [st.reply || `Model "${itemLabel}" selesai dibuat.`, checkNote].filter(Boolean).join(" "),
        itemId: item.id,
        itemLabel,
        partsCount: savedSpec?.parts.length,
        time: doneTime,
      }])
    } catch (e: any) {
      const msg = String(e?.message || e)
      setError(msg)
      setChatMsgs((prev) => [...prev, {
        id: "e-" + Date.now().toString(36),
        role: "assistant",
        text: msg,
        error: true,
        time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      }])
    } finally {
      setBusy(false)
    }
  }

  const handleDownloadGlb = async () => {
    if (!activeItem) return
    const safeName = (name || activeItem.label || "model-incad").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model-incad"
    const resizedBlob = await viewerRef.current?.exportCurrentGlb(dimW, dimD, dimH).catch(() => null)
    const blobToSave = resizedBlob || activeItem.blob
    if (blobToSave) {
      const url = URL.createObjectURL(blobToSave)
      const a = document.createElement("a")
      a.href = url
      a.download = `${safeName}-${Math.round(dimW)}x${Math.round(dimD)}x${Math.round(dimH)}mm.glb`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } else if (activeItem.modelUrl) {
      const a = document.createElement("a")
      a.href = activeItem.modelUrl
      a.download = `${safeName}.glb`
      a.click()
    }
  }

  const applyPartUpdates = async (
    updates: { index: number; part: Vision3dPart }[],
    addParts: Vision3dPart[] = [],
    deleteIndices: number[] = []
  ) => {
    if (!activeItem?.spec || !viewerRef.current) return
    const delSet = new Set(deleteIndices)
    let nextParts = activeItem.spec.parts.map((p) => ({ ...p }))
    for (const u of updates) {
      if (u.index >= 0 && u.index < nextParts.length) nextParts[u.index] = u.part
    }
    if (delSet.size > 0) {
      nextParts = nextParts.filter((_, idx) => !delSet.has(idx))
    }
    const firstAddedIdx = addParts.length > 0 ? nextParts.length : null
    if (addParts.length > 0) {
      nextParts = [...nextParts, ...addParts.map((p) => ({ ...p, isAdded: true }))]
    }
    if (!nextParts.length) return
    const nextSelected = firstAddedIdx != null
      ? [firstAddedIdx]
      : selectedPartIndices.filter((idx) => !delSet.has(idx) && idx < nextParts.length)
    const nextSpec: Vision3dSpec = { ...activeItem.spec, parts: nextParts }
    const nextBlob = await buildGlbFromSpec(nextSpec)
    const st = await viewerRef.current.loadBlob(nextBlob, {
      preserveCamera: true,
      selectedPartIndices: nextSelected,
    })
    setStats(st)
    setSelectedPartIndices(nextSelected)
    setItems((prev) => prev.map((it) => (it.id === activeItem.id ? { ...it, spec: nextSpec, blob: nextBlob } : it)))
  }

  const handlePartChatSend = async () => {
    if (!activeItem?.spec || selectedPartIndices.length === 0 || !partChatInput.trim() || partChatBusy) return
    const instruction = partChatInput.trim()
    const partLabel = selectedPartIndices.length === 1
      ? (activeItem.spec.parts[selectedPartIndices[0]]?.label || `Komponen #${selectedPartIndices[0] + 1}`)
      : `${selectedPartIndices.length} Komponen`
    setPartChatBusy(true)
    setPartChatErr("")
    try {
      const res = await fetch("/api/3d/edit-part", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          spec: activeItem.spec,
          partIndices: selectedPartIndices,
          instruction,
          history: partChatLog.slice(0, 6).map((h) => ({ part: h.partLabel, prompt: h.prompt, reply: h.reply })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      const hasChanges = (Array.isArray(data.updates) && data.updates.length > 0)
        || (Array.isArray(data.addParts) && data.addParts.length > 0)
        || (Array.isArray(data.deleteIndices) && data.deleteIndices.length > 0)
      if (!res.ok || !hasChanges) {
        throw new Error(data.error || `Gagal mengubah komponen (${res.status})`)
      }
      await applyPartUpdates(data.updates || [], data.addParts || [], data.deleteIndices || [])
      setPartChatLog((prev) => [{ id: Date.now().toString(36), partLabel, prompt: instruction, reply: data.reply || "Komponen diperbarui." }, ...prev].slice(0, 12))
      setPartChatInput("")
    } catch (e: any) {
      setPartChatErr(String(e?.message || e))
    } finally {
      setPartChatBusy(false)
    }
  }

  const handleQuickPartPatch = async (patch: Partial<Vision3dPart>) => {
    if (!activeItem?.spec || selectedPartIndices.length === 0) return
    const updates = selectedPartIndices
      .map((idx) => {
        const orig = activeItem.spec!.parts[idx]
        return orig ? { index: idx, part: { ...orig, ...patch } } : null
      })
      .filter((x): x is { index: number; part: Vision3dPart } => !!x)
    if (updates.length) await applyPartUpdates(updates)
  }

  const handlePartAxisChange = async (field: "size" | "pos", axisIdx: 0 | 1 | 2, mmVal: number) => {
    if (!activeItem?.spec || selectedPartIndices.length === 0 || !Number.isFinite(mmVal)) return
    const scale = axisIdx === 0 ? scaleFactors.x : axisIdx === 1 ? scaleFactors.y : scaleFactors.z
    const unscaledM = (mmVal / 1000) / (scale > 0 ? scale : 1)
    const meters = field === "size" ? Math.max(0.002, Math.min(6, unscaledM)) : Math.max(-5, Math.min(5, unscaledM))
    const updates = selectedPartIndices
      .map((idx) => {
        const orig = activeItem.spec!.parts[idx]
        if (!orig) return null
        const nextTuple: [number, number, number] = [...orig[field]]
        nextTuple[axisIdx] = meters
        return { index: idx, part: { ...orig, [field]: nextTuple } }
      })
      .filter((x): x is { index: number; part: Vision3dPart } => !!x)
    if (updates.length) await applyPartUpdates(updates)
  }

  const handleDeleteSelectedPart = async () => {
    if (!activeItem?.spec || selectedPartIndices.length === 0 || activeItem.spec.parts.length <= selectedPartIndices.length) return
    await applyPartUpdates([], [], selectedPartIndices)
  }

  const handleCopyComponentSpec = async () => {
    if (!selectedSpecs.length) return
    const lines = selectedSpecs.map(({ idx, part, spec }) => [
      `#${idx + 1} ${part.label}`,
      `  Dimensi: ${spec.wMm} × ${spec.dMm} × ${spec.hMm} mm (P × L × T)`,
      `  Bahan: ${MATERIAL_LABEL[part.material]} (${part.color}) · Bentuk: ${SHAPE_LABEL[part.shape]}${spec.radiusMm > 0 ? ` (R ${spec.radiusMm} mm)` : ""}`,
      `  Luas: ${spec.areaM2.toFixed(2)} m² · Volume: ${spec.volumeDm3.toFixed(1)} dm³ · Est. Berat: ${spec.weightKg.toFixed(1)} kg`,
      `  Tinggi dari lantai: ${spec.floorClearanceMm} mm · Posisi pusat: (${spec.posMm.join(", ")}) mm`,
      ...(part.action ? [`  Aksi: ${ACTION_LABEL[part.action.type]}`] : []),
    ].join("\n"))
    try {
      await navigator.clipboard.writeText(lines.join("\n\n"))
      setSpecCopied(true)
      setTimeout(() => setSpecCopied(false), 1800)
    } catch { /* clipboard blocked */ }
  }

  const handleSaveProject = () => {
    const saved = saveProject({
      id: pid,
      name: name.trim() || "Desain AI 3D",
      template: activeItem ? `AI 3D (${activeItem.provider})` : "AI 3D",
      design: {
        ai3d: {
          name: name.trim() || "Desain AI 3D",
          provider: activeItem?.provider || provider,
          mode: activeItem?.mode || "text",
          label: activeItem?.label,
          prompt: activeItem?.prompt,
          modelUrl: activeItem?.modelUrl,
          spec: activeItem?.spec,
          chatMsgs: chatMsgs.slice(-30).map((m) => ({ ...m, image: undefined })),
          dimW, dimD, dimH,
        },
      },
    })
    setPid(saved.id)
    setSavedNotice("Tersimpan")
    setTimeout(() => setSavedNotice(""), 2000)
    if (isNew) go(`/proyek/${saved.id}`)
  }

  const providerReady = provider === "demo" || (provider === "vision" ? serverCfg.configured.vision : (serverCfg.configured[provider] || !!apiKeys[provider]))

  return (
    <TooltipProvider>
      <div className="relative h-dvh w-screen overflow-hidden bg-stage text-foreground select-none">
        {/* Navigasi kiri */}
        <EditorNav rail={railRef} />

        {/* Viewport 3D penuh */}
        <div ref={stageRef} className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing" />

        {/* Empty state overlay saat belum ada model */}
        {!activeItem && !busy && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className={cn(floating, "pointer-events-auto max-w-md p-6 text-center")}>
              <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-brand/12 text-brand">
                <Sparkles className="size-6" />
              </div>
              <h2 className="text-base font-semibold">AI 3D Generator InCAD</h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Unggah foto furnitur di panel kiri lalu klik <strong>Generate 3D</strong> untuk membuat model <code>.GLB</code> realistis, atau buka file <code>.GLB</code> lokal.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={() => imageInputRef.current?.click()}>
                  <ImagePlus className="mr-1.5 size-4" /> Pilih Foto Referensi
                </Button>
                <Button size="sm" variant="outline" onClick={handleGenerate}>
                  <Wand2 className="mr-1.5 size-4" /> Coba Demo Sofa 3D
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Loading overlay */}
        {busy && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-stage/45 backdrop-blur-[2px]">
            <div className={cn(floating, "w-80 p-5 text-center")}>
              <Loader2 className="mx-auto mb-3 size-7 animate-spin text-brand" />
              <p className="text-sm font-medium">{stageText || "Sedang membuat model 3D..."}</p>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-brand transition-all duration-300" style={{ width: `${Math.max(5, progress)}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{progress}%</p>
            </div>
          </div>
        )}

        {/* Pill dimensi & info di atas tengah */}
        {dimsMm && (
          <div className={cn(floating, "pointer-events-none absolute top-4 left-1/2 z-10 hidden -translate-x-1/2 items-center gap-3 px-3.5 py-1.5 text-xs font-medium lg:flex")}>
            <span>{dimsMm.w.toLocaleString("id-ID")} × {dimsMm.d.toLocaleString("id-ID")} × {dimsMm.h.toLocaleString("id-ID")} mm</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">{stats?.triangles.toLocaleString("id-ID")} segitiga</span>
            {activeItem && (
              <>
                <span className="text-muted-foreground">·</span>
                <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                  {activeItem.provider === "local" ? "GLB Lokal" : PROVIDER_META[activeItem.provider].name}
                </Badge>
              </>
            )}
          </div>
        )}

        {/* Panel Kiri: Ruang Chat Terpadu (Foto + Teks ke 3D + Riwayat Chat) */}
        <aside
          className={cn(floating, "absolute top-4 bottom-16 left-4 z-20 flex w-[340px] flex-col overflow-hidden lg:bottom-4 lg:left-[84px]")}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); handleImageFile(e.dataTransfer.files?.[0]) }}
        >
          {/* Header + Pilih Mesin */}
          <div className="space-y-2 border-b px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="grid size-7 place-items-center rounded-lg bg-brand text-brand-foreground">
                  <Sparkles className="size-4" />
                </div>
                <div>
                  <h1 className="text-sm font-semibold leading-tight">Chat AI 3D</h1>
                  <p className="text-[11px] text-muted-foreground">Foto & Teks dalam 1 ruang chat</p>
                </div>
              </div>

              <div className="flex items-center gap-0.5">
                <input
                  ref={glbInputRef}
                  type="file"
                  accept=".glb,.gltf"
                  className="hidden"
                  onChange={(e) => { handleLocalGlb(e.target.files?.[0]); e.target.value = "" }}
                />
                <Button size="icon" variant="ghost" className="size-7" title="Buka file .GLB lokal" onClick={() => glbInputRef.current?.click()}>
                  <FolderOpen className="size-3.5" />
                </Button>
                <Dialog open={keyDialogOpen} onOpenChange={setKeyDialogOpen}>
                  <DialogTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-7" title="Pengaturan API Key AI 3D">
                      <KeyRound className="size-3.5" />
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle>Pengaturan API Key AI 3D</DialogTitle>
                      <DialogDescription>
                        Key yang diisi di sini hanya disimpan sementara di tab browser (sessionStorage) dan tidak pernah disimpan ke disk. Kamu juga bisa menyetelnya lewat environment server (<code>FAL_KEY</code>, <code>MESHY_API_KEY</code>, atau <code>TRIPO_API_KEY</code>).
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 pt-2">
                      {(["fal", "meshy", "tripo"] as const).map((p) => (
                        <div key={p} className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Label htmlFor={`key-${p}`}>{PROVIDER_META[p].name}</Label>
                            {serverCfg.configured[p] && <Badge variant="secondary" className="text-[10px]">Aktif di Server</Badge>}
                          </div>
                          <Input
                            id={`key-${p}`}
                            type="password"
                            placeholder={`Tempel ${PROVIDER_META[p].envVar}...`}
                            value={apiKeys[p]}
                            onChange={(e) => {
                              const val = e.target.value
                              setApiKeys((prev) => ({ ...prev, [p]: val }))
                              writeSessionKey(p, val)
                            }}
                          />
                        </div>
                      ))}
                      <div className="flex justify-end">
                        <Button size="sm" onClick={() => setKeyDialogOpen(false)}>Selesai</Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Select value={provider} onValueChange={(v) => setProvider(v as ProviderId)}>
                <SelectTrigger className="h-7 flex-1 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PROVIDER_META) as ProviderId[]).map((id) => (
                    <SelectItem key={id} value={id} className="text-xs">
                      {PROVIDER_META[id].name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Badge variant={providerReady ? "secondary" : "outline"} className="h-6 shrink-0 px-1.5 text-[10px]">
                {provider === "demo" ? "Demo" : providerReady ? "Siap" : "No Key"}
              </Badge>
            </div>
          </div>

          {/* Riwayat Chat */}
          <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
            {chatMsgs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-3 text-center">
                <div className="mb-2.5 grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                  <MessageSquare className="size-5" />
                </div>
                <p className="text-xs font-medium text-foreground">Mulai desain furnitur 3D</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Kirim deskripsi teks, lampirkan foto referensi, atau gabungkan keduanya. Pesan lanjutan otomatis merevisi model yang sedang aktif.
                </p>
              </div>
            ) : (
              chatMsgs.map((m) => {
                const linkedItem = m.itemId ? items.find((x) => x.id === m.itemId) : null
                const isCurrent = !!m.itemId && m.itemId === activeId
                return (
                  <div key={m.id} className={cn("flex flex-col gap-1", m.role === "user" ? "items-end" : "items-start")}>
                    <div
                      className={cn(
                        "max-w-[90%] rounded-2xl px-3 py-2 text-xs leading-relaxed",
                        m.role === "user"
                          ? "rounded-br-sm bg-foreground text-background"
                          : m.error
                            ? "rounded-bl-sm border border-danger/30 bg-danger/10 text-danger"
                            : "rounded-bl-sm bg-muted/70 text-foreground"
                      )}
                    >
                      {m.image && (
                        <img
                          src={m.image}
                          alt="Foto referensi"
                          className="mb-1.5 max-h-36 w-full rounded-xl border border-white/15 object-cover"
                        />
                      )}
                      <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    </div>

                    {m.itemLabel && (
                      <button
                        type="button"
                        disabled={!linkedItem}
                        onClick={() => { if (linkedItem) loadItemIntoViewer(linkedItem) }}
                        className={cn(
                          "flex max-w-[90%] items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition",
                          isCurrent
                            ? "border-brand bg-brand/8 font-medium text-foreground"
                            : linkedItem
                              ? "border-border bg-background hover:bg-muted/60"
                              : "border-border/60 bg-muted/30 text-muted-foreground opacity-75"
                        )}
                      >
                        <Box className="size-3.5 shrink-0 text-brand" />
                        <span className="truncate">{m.itemLabel}</span>
                        {m.partsCount != null && <span className="shrink-0 text-[10px] text-muted-foreground">({m.partsCount})</span>}
                      </button>
                    )}

                    <span className="px-1 text-[10px] text-muted-foreground">{m.time}</span>
                  </div>
                )
              })
            )}

            {busy && (
              <div className="flex items-start gap-2 rounded-2xl rounded-bl-sm bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-brand" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{stageText || "Memproses 3D..."}</p>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-brand transition-all duration-300" style={{ width: `${Math.max(8, progress)}%` }} />
                  </div>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Composer Terpadu (Foto + Teks) */}
          <div className="space-y-2 border-t bg-background/60 p-3">
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => { handleImageFile(e.target.files?.[0]); e.target.value = "" }}
            />

            {refImage && (
              <div className="relative inline-block overflow-hidden rounded-xl border bg-muted/30">
                <img src={refImage} alt="Lampiran foto" className="h-16 w-24 object-cover" />
                <button
                  type="button"
                  onClick={() => setRefImage("")}
                  className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/70 text-white hover:bg-black"
                  title="Hapus foto"
                >
                  <X className="size-3" />
                </button>
              </div>
            )}

            {error && !busy && (
              <div className="rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger">
                {error}
              </div>
            )}

            {!providerReady && (
              <Button variant="outline" size="sm" className="h-7 w-full text-[11px]" onClick={() => setKeyDialogOpen(true)}>
                <KeyRound className="mr-1.5 size-3" /> Masukkan API Key {PROVIDER_META[provider].name}
              </Button>
            )}

            <div className="flex items-end gap-1.5 rounded-xl border bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring/40">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                title="Lampirkan foto referensi (atau seret foto ke panel ini)"
                disabled={busy}
                onClick={() => imageInputRef.current?.click()}
              >
                <ImagePlus className="size-4" />
              </Button>
              <Textarea
                id="ai3d-prompt"
                rows={2}
                className="min-h-[36px] max-h-28 flex-1 resize-none border-0 bg-transparent px-1 py-1.5 text-xs shadow-none focus-visible:ring-0"
                placeholder={activeItem?.spec ? "Tulis revisi (mis. sekatannya dibuat simetris) atau lampirkan foto baru..." : "Tulis deskripsi furnitur atau lampirkan foto..."}
                value={prompt}
                disabled={busy}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    handleGenerate()
                  }
                }}
              />
              <Button
                type="button"
                size="icon"
                className="size-8 shrink-0 rounded-lg"
                disabled={busy || (!prompt.trim() && !refImage && provider !== "demo")}
                onClick={handleGenerate}
                title="Kirim (Enter)"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              </Button>
            </div>
          </div>
        </aside>

        {/* Toolbar Kamera di bawah tengah */}
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-1.5 lg:flex">
          {activeItem?.spec && (
            <div className="rounded-full bg-background/80 px-3 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur">
              {interactiveCount > 0
                ? "Klik komponen interaktif (⚡) untuk buka/tutup · Klik 2× komponen untuk edit"
                : "Klik 2× pada komponen di 3D untuk mengedit atau tambah aksi interaktif"}
            </div>
          )}
          <div className={cn(floating, "pointer-events-auto flex items-center gap-1 p-1.5")}>
            {([
              ["persp", "3D"],
              ["front", "Depan"],
              ["side", "Samping"],
              ["top", "Atas"],
            ] as [CameraView, string][]).map(([v, label]) => (
              <Button key={v} size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => viewerRef.current?.setView(v)}>
                <Camera className="mr-1 size-3 opacity-60" /> {label}
              </Button>
            ))}
            {interactiveCount > 0 && (
              <>
                <Separator orientation="vertical" className="mx-1 h-4" />
                <Button
                  size="sm"
                  variant={anyActionOpen ? "secondary" : "default"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => viewerRef.current?.setAllActions(!anyActionOpen)}
                >
                  <Zap className="mr-1 size-3" /> {anyActionOpen ? "Tutup Semua" : `Buka Semua (${interactiveCount})`}
                </Button>
              </>
            )}
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Button size="icon" variant={autoRotate ? "secondary" : "ghost"} className="size-7" title="Putar otomatis" onClick={() => setAutoRotate((x) => !x)}>
              <RotateCw className="size-3.5" />
            </Button>
            <Button size="icon" variant={wireframe ? "secondary" : "ghost"} className="size-7" title="Wireframe" onClick={() => setWireframe((x) => !x)}>
              <Layers className="size-3.5" />
            </Button>
            <Button size="icon" variant={showGrid ? "secondary" : "ghost"} className="size-7" title="Grid lantai" onClick={() => setShowGrid((x) => !x)}>
              <Grid3x3 className="size-3.5" />
            </Button>
          </div>
        </div>

        {/* Panel Kanan: Edit Komponen Terpilih, Ukuran, Tampilan & Ekspor */}
        <aside className={cn(floating, "absolute top-4 right-4 bottom-4 z-20 hidden w-[310px] flex-col overflow-hidden xl:flex")}>
          <div className="border-b px-4 py-3">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-8 border-transparent px-1.5 text-sm font-semibold hover:border-border focus-visible:border-ring"
              aria-label="Nama proyek"
            />
            <p className="px-1.5 text-[11px] text-muted-foreground">AI 3D Studio · Mesh .GLB</p>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-4">
            {/* Panel Edit Komponen Terpilih (1 atau lebih komponen lewat klik 2x) */}
            {selectedPart && primaryPartIdx != null && (
              <>
                <div className="space-y-3 rounded-xl border border-selection/40 bg-selection/5 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge className="h-4 bg-selection px-1.5 text-[10px] text-white">
                          {selectedPartsList.length === 1 ? `Komponen #${primaryPartIdx + 1}` : `${selectedPartsList.length} Komponen Terpilih`}
                        </Badge>
                      </div>
                      {selectedPartsList.length === 1 ? (
                        <p className="mt-1 truncate text-xs font-semibold">{selectedPart.label}</p>
                      ) : (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {selectedPartsList.map(({ idx, part }) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setSelectedPartIndices((prev) => prev.filter((x) => x !== idx))}
                              className="inline-flex items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 text-[10px] hover:bg-muted"
                              title="Klik untuk keluarkan dari pilihan"
                            >
                              <span className="max-w-[110px] truncate">{part.label}</span>
                              <X className="size-2.5 opacity-60" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6 shrink-0"
                      title="Batal pilih semua komponen"
                      onClick={() => setSelectedPartIndices([])}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>

                  {/* Ringkasan Spesifikasi Detail Komponen */}
                  {selectedSpecs.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border bg-background/85 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">
                          {selectedSpecs.length === 1 ? "Spesifikasi Komponen" : `Spesifikasi Gabungan (${selectedSpecs.length})`}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-5 px-1.5 text-[10px] text-muted-foreground"
                          onClick={handleCopyComponentSpec}
                        >
                          {specCopied ? <Check className="mr-1 size-3 text-green-600" /> : <Copy className="mr-1 size-3" />}
                          {specCopied ? "Disalin" : "Salin"}
                        </Button>
                      </div>

                      {selectedSpecs.length === 1 ? (() => {
                        const { part, spec } = selectedSpecs[0]
                        const hasRot = spec.rotDeg.some((r) => r !== 0)
                        return (
                          <div className="space-y-1 text-[11px]">
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Dimensi (P×L×T)</span>
                              <span className="font-medium tabular-nums">{spec.wMm} × {spec.dMm} × {spec.hMm} mm</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Bahan & Warna</span>
                              <span className="flex items-center gap-1 font-medium">
                                <span className="inline-block size-2.5 rounded-sm border border-black/15" style={{ backgroundColor: part.color }} />
                                {MATERIAL_LABEL[part.material]}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Bentuk</span>
                              <span className="font-medium">
                                {SHAPE_LABEL[part.shape]}{spec.radiusMm > 0 && (part.shape === "rounded_box" || part.shape === "cushion") ? ` (R${spec.radiusMm})` : ""}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Luas / Volume</span>
                              <span className="font-medium tabular-nums">{spec.areaM2.toFixed(2)} m² · {spec.volumeDm3.toFixed(1)} dm³</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Estimasi Berat</span>
                              <span className="font-medium tabular-nums">~{spec.weightKg < 0.1 ? spec.weightKg.toFixed(2) : spec.weightKg.toFixed(1)} kg</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Tinggi dr Lantai</span>
                              <span className="font-medium tabular-nums">{spec.floorClearanceMm} mm</span>
                            </div>
                            {hasRot && (
                              <div className="flex justify-between gap-2">
                                <span className="text-muted-foreground">Kemiringan</span>
                                <span className="font-medium tabular-nums">{spec.rotDeg[0]}° / {spec.rotDeg[1]}° / {spec.rotDeg[2]}°</span>
                              </div>
                            )}
                            {part.action && (
                              <div className="flex justify-between gap-2">
                                <span className="text-muted-foreground">Aksi</span>
                                <span className="font-medium text-amber-600">{ACTION_LABEL[part.action.type]}</span>
                              </div>
                            )}
                          </div>
                        )
                      })() : (() => {
                        const totalArea = selectedSpecs.reduce((s, x) => s + x.spec.areaM2, 0)
                        const totalVol = selectedSpecs.reduce((s, x) => s + x.spec.volumeDm3, 0)
                        const totalKg = selectedSpecs.reduce((s, x) => s + x.spec.weightKg, 0)
                        return (
                          <div className="space-y-1.5 text-[11px]">
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Total Luas / Vol</span>
                              <span className="font-medium tabular-nums">{totalArea.toFixed(2)} m² · {totalVol.toFixed(1)} dm³</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">Total Est. Berat</span>
                              <span className="font-medium tabular-nums">~{totalKg.toFixed(1)} kg</span>
                            </div>
                            <div className="max-h-24 space-y-1 overflow-y-auto border-t pt-1">
                              {selectedSpecs.map(({ idx, part, spec }) => (
                                <div key={idx} className="flex justify-between gap-2 text-[10px]">
                                  <span className="truncate text-muted-foreground">#{idx + 1} {part.label}</span>
                                  <span className="shrink-0 tabular-nums font-medium">{spec.wMm}×{spec.dMm}×{spec.hMm}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )
                      })()}
                    </div>
                  )}

                  {/* Edit Ukuran Komponen (Panjang, Lebar, Tinggi — bisa untuk 1 atau banyak komponen) */}
                  {selectedSpecs.length > 0 && (() => {
                    const s0 = selectedSpecs[0].spec
                    const rows = [
                      ["Panjang", 0, s0.wMm, 10, 4000],
                      ["Lebar", 2, s0.dMm, 10, 4000],
                      ["Tinggi", 1, s0.hMm, 5, 3000],
                    ] as const
                    return (
                      <div className="space-y-2 rounded-lg border bg-background/80 p-2.5">
                        <Label className="text-[11px] font-semibold">
                          {selectedSpecs.length === 1 ? "Ubah Ukuran Komponen (mm)" : `Ubah Ukuran ${selectedSpecs.length} Komponen (mm)`}
                        </Label>
                        {rows.map(([lbl, axisIdx, val, min, max]) => (
                          <div key={lbl} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-muted-foreground">{lbl}</span>
                              <div className="flex items-center gap-1">
                                <Input
                                  type="number"
                                  min={2}
                                  max={6000}
                                  step={5}
                                  value={val}
                                  onChange={(e) => handlePartAxisChange("size", axisIdx, Number(e.target.value))}
                                  className="h-6 w-20 bg-background px-1.5 text-right text-[11px] tabular-nums"
                                />
                                <span className="text-[10px] text-muted-foreground">mm</span>
                              </div>
                            </div>
                            <Slider
                              min={min}
                              max={max}
                              step={5}
                              value={[Math.min(max, Math.max(min, val))]}
                              onValueChange={([v]) => handlePartAxisChange("size", axisIdx, v)}
                            />
                          </div>
                        ))}
                      </div>
                    )
                  })()}

                  {/* Chat khusus komponen terpilih */}
                  <div className="space-y-1.5">
                    <Label htmlFor="part-chat" className="flex items-center gap-1.5 text-[11px] font-medium">
                      <MessageSquare className="size-3 text-selection" />
                      {selectedPartsList.length === 1 ? "Ubah komponen ini via Chat AI" : `Ubah ${selectedPartsList.length} komponen via Chat AI`}
                    </Label>
                    <div className="flex gap-1.5">
                      <Input
                        id="part-chat"
                        className="h-8 bg-background text-xs"
                        placeholder="Mis: ganti warna emas, tebalkan 2x..."
                        value={partChatInput}
                        disabled={partChatBusy}
                        onChange={(e) => setPartChatInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handlePartChatSend() } }}
                      />
                      <Button size="icon" className="size-8 shrink-0" disabled={partChatBusy || !partChatInput.trim()} onClick={handlePartChatSend}>
                        {partChatBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                      </Button>
                    </div>
                    {partChatErr && <p className="text-[11px] text-danger">{partChatErr}</p>}
                  </div>

                  {/* Edit cepat warna, bahan & bentuk untuk komponen ini */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Warna</Label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="color"
                          value={selectedPart.color}
                          onChange={(e) => handleQuickPartPatch({ color: e.target.value })}
                          className="h-7 w-8 cursor-pointer rounded border bg-transparent p-0.5"
                        />
                        <span className="font-mono text-[10px] text-muted-foreground">{selectedPart.color}</span>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Bahan</Label>
                      <Select value={selectedPart.material} onValueChange={(v) => handleQuickPartPatch({ material: v as Vision3dPart["material"] })}>
                        <SelectTrigger className="h-7 bg-background text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="wood" className="text-xs">Kayu</SelectItem>
                          <SelectItem value="fabric" className="text-xs">Kain</SelectItem>
                          <SelectItem value="leather" className="text-xs">Kulit</SelectItem>
                          <SelectItem value="metal" className="text-xs">Logam</SelectItem>
                          <SelectItem value="glass" className="text-xs">Kaca</SelectItem>
                          <SelectItem value="marble" className="text-xs">Marmer</SelectItem>
                          <SelectItem value="plastic" className="text-xs">Plastik</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {/* Bentuk & Hapus komponen */}
                  <div className="flex items-end gap-2">
                    <div className="flex-1 space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Bentuk</Label>
                      <Select value={selectedPart.shape} onValueChange={(v) => handleQuickPartPatch({ shape: v as Vision3dPart["shape"] })}>
                        <SelectTrigger className="h-7 bg-background text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="rounded_box" className="text-xs">Kotak Halus</SelectItem>
                          <SelectItem value="cushion" className="text-xs">Bantal Empuk</SelectItem>
                          <SelectItem value="curved_arm" className="text-xs">Lengan Melengkung</SelectItem>
                          <SelectItem value="tufted_back" className="text-xs">Sandaran Berkancing</SelectItem>
                          <SelectItem value="splayed_leg" className="text-xs">Kaki Miring</SelectItem>
                          <SelectItem value="box" className="text-xs">Kotak Tegas</SelectItem>
                          <SelectItem value="cylinder" className="text-xs">Silinder / Bulat</SelectItem>
                          <SelectItem value="sphere" className="text-xs">Bola / Oval</SelectItem>
                          <SelectItem value="cone" className="text-xs">Kerucut</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      size="icon"
                      variant="outline"
                      className="size-7 shrink-0 text-danger hover:bg-danger/10 hover:text-danger"
                      title={selectedPartsList.length === 1 ? "Hapus komponen ini" : `Hapus ${selectedPartsList.length} komponen`}
                      disabled={(activeItem?.spec?.parts.length ?? 0) <= selectedPartsList.length}
                      onClick={handleDeleteSelectedPart}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>

                  {/* Aksi Interaktif (Simulasi buka/tutup, pop-up, laci, pintu) */}
                  <div className="space-y-1.5 rounded-lg border bg-background/70 p-2">
                    <div className="flex items-center justify-between">
                      <Label className="flex items-center gap-1 text-[10px] font-medium">
                        <Zap className="size-3 text-amber-500" /> Aksi Interaktif (Simulasi)
                      </Label>
                    </div>
                    <Select
                      value={selectedPart.action?.type || "none"}
                      onValueChange={(v) => {
                        if (v === "none") handleQuickPartPatch({ action: undefined })
                        else {
                          const type = v as PartActionType
                          const defaultAmount = type === "pop_up" ? 0.1 : type === "slide_out" ? 0.28 : type === "flip_open" ? 80 : 95
                          handleQuickPartPatch({ action: { type, amount: defaultAmount } })
                        }
                      }}
                    >
                      <SelectTrigger className="h-7 bg-background text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none" className="text-xs">Tidak ada (statis)</SelectItem>
                        <SelectItem value="flip_open" className="text-xs">Buka Tutup (Flip-Open / Charging)</SelectItem>
                        <SelectItem value="pop_up" className="text-xs">Naik / Pop-Up</SelectItem>
                        <SelectItem value="slide_out" className="text-xs">Tarik Keluar (Laci / Slide)</SelectItem>
                        <SelectItem value="hinge_left" className="text-xs">Buka Pintu (Engsel Kiri)</SelectItem>
                        <SelectItem value="hinge_right" className="text-xs">Buka Pintu (Engsel Kanan)</SelectItem>
                      </SelectContent>
                    </Select>
                    {selectedPart.action && (
                      <Button
                        size="sm"
                        variant={openActions[primaryPartIdx] ? "secondary" : "default"}
                        className="h-7 w-full text-xs"
                        onClick={() => {
                          const nextOpen = !openActions[primaryPartIdx]
                          for (const idx of selectedPartIndices) viewerRef.current?.togglePartAction(idx, nextOpen)
                        }}
                      >
                        <Play className="mr-1.5 size-3" />
                        {openActions[primaryPartIdx] ? "Tutup Komponen" : "Coba Buka Komponen"}
                      </Button>
                    )}
                  </div>

                  {/* Adjust Posisi Komponen (khusus saat 1 komponen terpilih) */}
                  {selectedPartsList.length === 1 && (
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Posisi Komponen (mm)</Label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {([
                          ["Kiri/Kanan", 0, selectedSpecs[0]?.spec.posMm[0] ?? Math.round(selectedPart.pos[0] * 1000)],
                          ["Depan/Blkg", 2, selectedSpecs[0]?.spec.posMm[2] ?? Math.round(selectedPart.pos[2] * 1000)],
                          ["Naik/Turun", 1, selectedSpecs[0]?.spec.posMm[1] ?? Math.round(selectedPart.pos[1] * 1000)],
                        ] as const).map(([lbl, idx, val]) => (
                          <div key={lbl} className="space-y-0.5">
                            <span className="block text-[9px] text-muted-foreground">{lbl}</span>
                            <Input
                              type="number"
                              min={-5000}
                              max={5000}
                              step={10}
                              value={val}
                              onChange={(e) => handlePartAxisChange("pos", idx, Number(e.target.value))}
                              className="h-7 bg-background px-1.5 text-right text-[11px] tabular-nums"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {partChatLog.length > 0 && (
                    <div className="max-h-28 space-y-1.5 overflow-y-auto border-t pt-2">
                      {partChatLog.slice(0, 3).map((entry) => (
                        <div key={entry.id} className="rounded-lg bg-background/80 px-2 py-1.5 text-[11px]">
                          <p className="font-medium text-foreground">“{entry.prompt}”</p>
                          <p className="text-muted-foreground">{entry.reply}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <Separator />
              </>
            )}
            {/* Dimensi Panjang, Lebar, Tinggi */}
            <div className="space-y-3.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Ukuran Furnitur (mm)</Label>
                <div className="flex items-center gap-1">
                  <Button
                    size="icon"
                    variant={lockRatio ? "secondary" : "ghost"}
                    className="size-6"
                    title={lockRatio ? "Proporsi terkunci" : "Ubah bebas per sisi"}
                    onClick={() => setLockRatio((x) => !x)}
                  >
                    <Link2 className="size-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    title="Reset ke ukuran awal"
                    disabled={!stats}
                    onClick={() => { setDimW(origDims.w); setDimD(origDims.d); setDimH(origDims.h) }}
                  >
                    <RotateCcw className="size-3.5" />
                  </Button>
                </div>
              </div>

              {stats ? (
                <div className="space-y-3">
                  {([
                    ["Panjang", "w", dimW, 300, 6000],
                    ["Lebar", "d", dimD, 300, 5000],
                    ["Tinggi", "h", dimH, 200, 3000],
                  ] as const).map(([label, axis, val, min, max]) => (
                    <div key={axis} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-xs text-muted-foreground">{label}</Label>
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            min={100}
                            max={8000}
                            step={10}
                            value={val}
                            onChange={(e) => updateDim(axis, Number(e.target.value))}
                            className="h-7 w-20 px-2 text-right text-xs tabular-nums"
                          />
                          <span className="text-[11px] text-muted-foreground">mm</span>
                        </div>
                      </div>
                      <Slider
                        min={min}
                        max={max}
                        step={10}
                        value={[Math.min(max, Math.max(min, val))]}
                        onValueChange={([v]) => updateDim(axis, v)}
                      />
                    </div>
                  ))}
                  <p className="text-[11px] text-muted-foreground">
                    {lockRatio ? "Proporsi terkunci: mengubah satu sisi akan menyesuaikan sisi lain." : "Mode bebas: kamu bisa ubah Panjang, Lebar, dan Tinggi secara terpisah."}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Generate atau buka model 3D untuk mengatur ukuran.</p>
              )}
            </div>

            <Separator />

            {/* Pencahayaan & Tampilan */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-1.5 text-xs font-semibold">
                  <Sun className="size-3.5" /> Pencahayaan Studio
                </Label>
                <span className="text-xs tabular-nums text-muted-foreground">{exposure.toFixed(2)}</span>
              </div>
              <Slider min={0.5} max={2.0} step={0.05} value={[exposure]} onValueChange={([v]) => setExposure(v)} />

              <div className="flex items-center justify-between pt-1">
                <Label htmlFor="sw-rot" className="text-xs">Putar otomatis</Label>
                <Switch id="sw-rot" checked={autoRotate} onCheckedChange={setAutoRotate} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-wire" className="text-xs">Mode wireframe</Label>
                <Switch id="sw-wire" checked={wireframe} onCheckedChange={setWireframe} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-grid" className="text-xs">Tampilkan grid lantai</Label>
                <Switch id="sw-grid" checked={showGrid} onCheckedChange={setShowGrid} />
              </div>
            </div>

            {/* Daftar Semua Komponen (memudahkan memilih komponen baru/kecil) */}
            {activeItem?.spec && activeItem.spec.parts.length > 0 && (
              <>
                <Separator />
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">Daftar Komponen ({activeItem.spec.parts.length})</Label>
                    <span className="text-[10px] text-muted-foreground">Klik untuk edit</span>
                  </div>
                  <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                    {activeItem.spec.parts
                      .map((p, idx) => ({ p, idx }))
                      .sort((a, b) => Number(!!b.p.isAdded) - Number(!!a.p.isAdded) || a.idx - b.idx)
                      .map(({ p, idx }) => (
                        <button
                          key={`${idx}-${p.label}`}
                          type="button"
                          onClick={() => {
                            setSelectedPartIndices([idx])
                            setPartChatErr("")
                          }}
                          onDoubleClick={() => {
                            setPartChatErr("")
                            setSelectedPartIndices((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]))
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition hover:bg-muted/60",
                            selectedPartIndices.includes(idx) ? "border-selection bg-selection/10 font-medium" : "border-transparent bg-muted/25"
                          )}
                        >
                          <span className="size-3 shrink-0 rounded-sm border border-black/15" style={{ backgroundColor: p.color }} />
                          <span className="min-w-0 flex-1 truncate">{p.label}</span>
                          {p.action && <span title="Komponen interaktif (bisa diklik di 3D)"><Zap className="size-3 shrink-0 text-amber-500" /></span>}
                          {p.isAdded && <Badge variant="secondary" className="h-4 px-1 text-[9px]">Baru</Badge>}
                          <span className="shrink-0 text-[10px] text-muted-foreground">#{idx + 1}</span>
                        </button>
                      ))}
                  </div>
                </div>
              </>
            )}

            {stats && (
              <>
                <Separator />
                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold">Statistik Mesh</div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Jumlah bagian (mesh)</span>
                    <span className="font-medium text-foreground">{stats.meshes}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Total segitiga</span>
                    <span className="font-medium text-foreground">{stats.triangles.toLocaleString("id-ID")}</span>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="space-y-2 border-t p-4">
            <Button className="w-full" disabled={!activeItem} onClick={handleDownloadGlb}>
              <Download className="mr-1.5 size-4" /> Unduh Model .GLB
            </Button>
            <Button variant="outline" className="w-full" onClick={handleSaveProject}>
              <Save className="mr-1.5 size-4" /> {savedNotice || "Simpan ke Proyek"}
            </Button>
          </div>
        </aside>
      </div>
    </TooltipProvider>
  )
}
