import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, Box, Download, FileJson, Maximize2, MessageSquare, MousePointerClick, Redo2, RotateCcw, ScanLine, Sparkles, Undo2, X } from "lucide-react"
import { CheckBadge, CheckMessage } from "@/components/incad/check-status"
import { DynamicFields } from "@/components/incad/dynamic-fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { mergeFields, type FieldDef, type Values } from "@/lib/fields"
import { cn } from "@/lib/utils"
import { MATERIALS, TEMPLATE, MATERIAL_MAP as mats } from "./data.js"
import { billOfMaterials, ev, initialState, resolve, rupiah, validate } from "./engine.js"
import { Viewer, type Selection } from "./viewer"
import { EditorNav } from "./EditorNav"
import { ChatPanel } from "./ChatPanel"
import { runTurn, tplOf, type ApiMsg } from "./chat"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { getProject, newId, saveProject, type ChatMsg } from "@/app/store"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fmtLen, UnitProvider, useUnit, type LengthUnit } from "@/lib/units"
import { BlueprintView, segOn, useExport } from "./Blueprint"

/* Editor InCAD versi shadcn. Semua isian panel kanan dibangun dari data:
   template (ukuran keseluruhan) → bagian (ukuran + pilihan bagian) → material (isian khusus material).
   Editor tidak punya kode khusus "meja". */

// Pemeriksaan produksi disembunyikan sementara (permintaan Luthfi 17 Des). Mesinnya tetap jalan.
const SHOW_CHECKS = false

type State = { params: Record<string, any>; parts: Record<string, any>; tpl?: any }
// template aktif (meja bawaan atau desain susunan AI). Disetel Editor tiap render; dibaca fungsi isian di bawah.
let TPL: any = TEMPLATE

const fmt = (n: number) => Math.round(n).toLocaleString("id-ID")
const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o))
const isMobile = () => window.matchMedia("(max-width: 1023px)").matches

/** satu baris riwayat per "gerakan": geser slider berkali-kali = 1 langkah batalkan */
function useHistory(initial: State) {
  const [state, setState] = useState<State>(initial)
  const cur = useRef<State>(initial)
  const past = useRef<State[]>([])
  const future = useRef<State[]>([])
  const last = useRef({ key: "", t: 0 })

  const set = (next: State) => { cur.current = next; setState(next) }
  const commit = useCallback((fn: (s: State) => void, key = "") => {
    const now = performance.now()
    const burst = key && last.current.key === key && now - last.current.t < 700
    last.current = { key, t: now }
    if (!burst) { past.current.push(cur.current); if (past.current.length > 100) past.current.shift(); future.current = [] }
    const next = clone(cur.current)
    fn(next)
    set(next)
  }, [])
  const undo = useCallback(() => {
    const p = past.current.pop()
    if (!p) return
    future.current.push(cur.current); last.current = { key: "", t: 0 }; set(p)
  }, [])
  const redo = useCallback(() => {
    const f = future.current.pop()
    if (!f) return
    past.current.push(cur.current); last.current = { key: "", t: 0 }; set(f)
  }, [])
  return { state, commit, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 }
}

export default function Editor(props: { projectId?: string; isNew?: boolean; projectName?: string; backHref?: string } = {}) {
  return <UnitProvider><EditorInner {...props} /></UnitProvider>
}

function EditorInner({ projectId, isNew = false, projectName, backHref }:
  { projectId?: string; isNew?: boolean; projectName?: string; backHref?: string }) {
  const stored = useMemo(() => (projectId ? getProject(projectId) : undefined), [projectId])
  const { state, commit, undo, redo, canUndo, canRedo } = useHistory((stored as any)?.design ?? initialState(TEMPLATE))
  const id = useRef(projectId ?? newId())
  const [started, setStarted] = useState(stored?.local ? !!stored.design : !isNew)
  const [meta, setMeta] = useState({ name: projectName ?? stored?.name ?? "", client: stored?.client && stored.client !== "-" ? stored.client : "" })
  const [messages, setMessages] = useState<ChatMsg[]>((stored as any)?.chat ?? [])
  const api = useRef<ApiMsg[]>(((stored as any)?.chat ?? []).map((m: ChatMsg) => ({ role: m.role, content: m.text })))
  const [busy, setBusy] = useState(false)
  const [chatOpen, setChatOpen] = useState(true)
  const [chatSheet, setChatSheet] = useState(() => isNew && isMobile())
  const aiState = useRef<{ msgId: string; state: State } | null>(null)
  const railRef = useRef<HTMLElement>(null)
  const chatRef = useRef<HTMLElement>(null)
  const [sel, setSel] = useState<Selection>(null)
  const [tab, setTab] = useState("bagian")
  const [specOpen, setSpecOpen] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inspectorRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const { unit, setUnit } = useUnit()
  const [view, setView] = useState<"3d" | "blueprint">("3d")

  const tpl = tplOf(state)
  TPL = tpl
  const model = useMemo(() => resolve(tpl, state, mats), [state, tpl])
  const allIssues = useMemo(() => validate(model), [model])
  const issues: any[] = useMemo(() => (SHOW_CHECKS ? allIssues : []), [allIssues])
  const bom = useMemo(() => billOfMaterials(model), [model])

  // pilihan yang sudah tidak berlaku (bagian dimatikan / digabung lagi) dibereskan
  const part = sel ? model.parts.find((p: any) => p.id === sel.partId) : null
  const selValid = !!(sel && part?.active && (!sel.single || state.parts[sel.partId].overrides[sel.idx!]))
  const activeSel: Selection = selValid ? sel : null

  const select = useCallback((s: Selection, fromCanvas = false) => {
    setSel(s)
    if (s) setTab("bagian")
    if (s && fromCanvas && isMobile()) {
      requestAnimationFrame(() => inspectorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }))
    }
  }, [])

  // viewer dibuat sekali
  useEffect(() => {
    const v = new Viewer(canvasRef.current!, (p) => select(p ? { partId: p.partId, idx: p.idx, single: p.overridden } : null, true))
    viewer.current = v
    return () => v.dispose()
  }, [select])

  // chat (kiri) dan panel (kanan) melayang di atas kanvas: pusat tampilan 3D digeser ke area yang terlihat
  useEffect(() => { viewer.current?.setInsets(chatOpen ? chatRef.current : railRef.current, started ? panelRef.current : null) }, [chatOpen, started])

  const firstFrame = useRef(true)
  const fitTimer = useRef(0)
  useEffect(() => {
    const v = viewer.current
    if (!v) return
    if (!started) { v.setModel({ ...model, parts: [] }, []); return }
    v.setModel(model, issues)
    if (firstFrame.current) { firstFrame.current = false; v.frame(); return }
    // kamera dipaskan lagi setelah perubahan selesai (bukan di tengah geser slider)
    clearTimeout(fitTimer.current)
    fitTimer.current = window.setTimeout(() => v.keepInView(), 350)
  }, [model, issues, started])
  useEffect(() => { viewer.current?.setSelection(activeSel) }, [activeSel, model])

  // pintasan keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|SELECT|TEXTAREA/.test((document.activeElement as HTMLElement)?.tagName ?? "")
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo() }
      if (e.key === "Escape" && !specOpen) setSel(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [undo, redo, specOpen])

  // kait untuk tes otomatis
  useEffect(() => {
    (window as any).__incad = {
      get state() { return state }, get issues() { return allIssues }, showChecks: SHOW_CHECKS,
      select: (s: Selection) => select(s), screenOf: (id: string, idx = 0) => viewer.current?.screenOf(id, idx) ?? null,
    }
  }, [state, allIssues, select])

  // ---------- chat AI ----------
  const send = useCallback(async (text: string, image?: { full: string; thumb: string }) => {
    const um: ChatMsg = { id: "u" + Date.now(), role: "user", text, image: image?.thumb }
    setMessages((m) => [...m, um]); setBusy(true)
    try {
      const r = await runTurn(api.current, text, state, started, meta, undefined, image?.full)
      api.current = r.api
      const am: ChatMsg = { id: "a" + Date.now(), role: "assistant", text: r.text, changes: r.changes, errors: r.errors }
      if (r.changes.length) {
        commit((s) => { s.params = r.state.params; s.parts = r.state.parts; if (r.state.tpl) s.tpl = r.state.tpl; else delete s.tpl }, "ai-" + am.id)
        aiState.current = { msgId: am.id, state: r.state }
        if (!started && r.started) { setStarted(true); firstFrame.current = true }
      }
      if (r.project.name !== meta.name || r.project.client !== meta.client) setMeta({ name: r.project.name ?? "", client: r.project.client ?? "" })
      setMessages((m) => [...m, am])
    } catch (e: any) {
      setMessages((m) => [...m, { id: "e" + Date.now(), role: "assistant", text: "❌ " + (e?.message || "Chat AI gagal. Coba lagi."), errors: [] }])
    } finally { setBusy(false) }
  }, [state, started, meta, commit])

  const lastAi = [...messages].reverse().find((m) => m.role === "assistant")
  const undoableId = lastAi && aiState.current?.msgId === lastAi.id && aiState.current.state.params === state.params
    && aiState.current.state.parts === state.parts && !lastAi.undone ? lastAi.id : undefined
  const undoAi = () => {
    if (!undoableId) return
    undo(); aiState.current = null
    setMessages((m) => m.map((x) => (x.id === undoableId ? { ...x, undone: true } : x)))
  }

  // ---------- simpan proyek (browser) ----------
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    if (!started) return
    const t = window.setTimeout(() => {
      const top = state.parts.top, tm = top && mats[top.material]
      saveProject({
        id: id.current, name: meta.name || "Proyek tanpa nama", client: meta.client || "-", template: tpl.name,
        design: started ? state : undefined, chat: messages, total: started ? bom.total : 0,
        thumb: tm?.finishes.find((f: any) => f.id === top.finish)?.color ?? "#eceae4",
      })
      if (isNew && location.hash !== "#/proyek/" + id.current) history.replaceState(null, "", "#/proyek/" + id.current)
    }, 400)
    return () => clearTimeout(t)
  }, [state, messages, meta, started, bom.total, isNew])

  const title = meta.name || projectName || (isNew ? "Proyek baru" : tpl.name)
  // blueprint CadCraft dibuat di belakang begitu desain ada, jadi saat tombol Blueprint diklik gambarnya sudah siap
  const exp = useExport(started, model, { name: meta.name || title, client: meta.client, template: tpl.id })
  const chat = (onClose?: () => void, cls?: string) => (
    <ChatPanel messages={messages} busy={busy} onSend={send} onUndo={undoAi} undoableId={undoableId} isNew={!started} onClose={onClose} className={cls} />
  )

  // ukuran luar dihitung dari bagian 3D (generik untuk template apa pun)
  const { W, D, H } = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y1 = 0, z0 = Infinity, z1 = -Infinity
    for (const p of model.parts as any[]) if (p.active) for (const i of p.instances) {
      x0 = Math.min(x0, i.pos.x - i.size.x / 2); x1 = Math.max(x1, i.pos.x + i.size.x / 2)
      z0 = Math.min(z0, i.pos.z - i.size.z / 2); z1 = Math.max(z1, i.pos.z + i.size.z / 2)
      y1 = Math.max(y1, i.pos.y + i.size.y / 2)
    }
    return Number.isFinite(x0) ? { W: x1 - x0, D: z1 - z0, H: y1 } : { W: 0, D: 0, H: 0 }
  }, [model])
  const count = model.parts.filter((p: any) => p.active).reduce((n: number, p: any) => n + p.instances.length, 0)
  const spec = JSON.stringify({ template: tpl.id, ...state }, null, 2)

  return (
    <TooltipProvider>
      {/* Tata letak melayang: kanvas 3D penuh di belakang, semua container berupa kartu melayang di atasnya */}
      <div className="relative grid [--chat-start:5.25rem] [--chat-width:clamp(17rem,26vw,22.5rem)] [--stage-start:calc(var(--chat-start)+var(--chat-width)+1rem)] min-h-svh content-start bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)] p-3 pt-0 pb-20 text-foreground lg:pb-0 lg:block lg:h-svh lg:overflow-hidden lg:bg-stage lg:p-0">
        <EditorNav rail={railRef} />
        {/* ---------- viewport 3D ---------- */}
        {/* di HP: pembungkus sticky menutup celah atas supaya isi yang di-scroll tidak terlihat di atas kartu 3D */}
        <div className="sticky top-0 z-10 bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)] py-3 lg:contents">
        <section className={cn("rounded-xl border shadow-incad-float relative min-w-0 overflow-hidden bg-stage", view === "blueprint" && started ? "h-[72svh]" : "h-[40svh]", "lg:absolute lg:inset-0 lg:z-0 lg:h-auto lg:rounded-none lg:border-0 lg:shadow-none")} aria-label="Model 3D">
          <canvas ref={canvasRef} className="block size-full touch-none cursor-grab" data-testid="viewport"
            aria-label="Model 3D. Klik bagian untuk mengedit." />
          <div className={cn("pointer-events-none absolute inset-x-3 top-3 z-[6] flex items-center justify-between gap-2 max-[389px]:flex-wrap lg:max-[1160px]:flex-wrap lg:left-[var(--chat-start)] lg:top-4", started ? "lg:right-[calc(400px+2rem)]" : "lg:right-4", chatOpen && "lg:left-[var(--stage-start)]")}>
            <span className="flex min-w-0 items-center gap-2">
            {backHref && (
              <Button variant="outline" size="sm" asChild className="pointer-events-auto h-8 bg-background/95 lg:hidden shadow-sm">
                <a href={backHref} aria-label="Kembali ke daftar proyek"><ArrowLeft /> <span className="hidden sm:inline">Proyek</span></a>
              </Button>
            )}
            {started ? (
            <Badge variant="outline" className="pointer-events-auto block h-8 min-w-0 max-w-full shrink truncate rounded-lg bg-background/95 px-3 py-1.5 font-mono tabular-nums shadow-sm" data-testid="dims">
              {fmtLen(W, unit)} × {fmtLen(D, unit)} × {fmtLen(H, unit)} {unit}<span className="hidden sm:inline lg:max-[1399px]:hidden"> · {count} bagian</span>
            </Badge>
            ) : <span className="pointer-events-auto truncate rounded-lg border bg-background/95 px-3 py-1.5 text-sm font-medium shadow-sm">{title}</span>}
            </span>
            <span className={cn("pointer-events-auto flex shrink-0 items-center gap-1.5", !started && "hidden")}>
              <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={view} onValueChange={(v) => v && setView(v as any)}
                className="rounded-lg bg-background/95 shadow-sm" aria-label="Tampilan" data-testid="view-toggle">
                <ToggleGroupItem value="3d" aria-label="Model 3D" className={cn("h-8 gap-1.5 px-2.5", segOn)}><Box /> <span className="hidden sm:inline lg:max-[1399px]:hidden">3D</span></ToggleGroupItem>
                <ToggleGroupItem value="blueprint" aria-label="Blueprint" className={cn("h-8 gap-1.5 px-2.5", segOn)} data-testid="view-blueprint"><ScanLine /> <span className="hidden sm:inline lg:max-[1399px]:hidden">Blueprint</span></ToggleGroupItem>
              </ToggleGroup>
              {view === "3d" && (
                <Button variant="outline" size="sm" className="h-8 bg-background/95 shadow-sm" aria-label="Paskan tampilan" onClick={() => viewer.current?.frame()}>
                  <Maximize2 /> <span className="hidden min-[1550px]:inline">Paskan tampilan</span>
                </Button>
              )}
            </span>
          </div>
          {started ? (
            <p className={cn("absolute bottom-4 left-[var(--chat-start)] hidden items-center gap-1.5 rounded-lg border bg-background/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm min-[1390px]:flex", chatOpen ? "lg:left-[var(--stage-start)]" : "lg:left-[calc(var(--chat-start)+8rem)]", view !== "3d" && "hidden!")}>
              <MousePointerClick className="size-3.5" /> Klik bagian untuk mengedit · seret untuk memutar · scroll untuk zoom
            </p>
          ) : (
            <div className={cn("pointer-events-none absolute inset-0 grid place-items-center p-6", chatOpen && "lg:pl-[var(--stage-start)]")} data-testid="empty-stage">
              <div className="max-w-xs text-center">
                <span className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-brand text-brand-foreground"><Sparkles className="size-5" /></span>
                <p className="font-medium">{busy ? "AI lagi nyusun desain…" : "Desain belum ada"}</p>
                <p className="mt-1 text-sm text-muted-foreground">Ceritakan furnitur yang mau dibuat ke Chat AI. Model 3D muncul di sini, lalu bisa diedit per bagian.</p>
                <Button size="sm" className="pointer-events-auto mt-3 bg-brand text-brand-foreground hover:bg-brand/90 lg:hidden" onClick={() => setChatSheet(true)}><MessageSquare /> Buka Chat AI</Button>
              </div>
            </div>
          )}
          {started && view === "blueprint" && (<>
            {/* latar penutup supaya model 3D tidak mengintip di belakang kartu blueprint */}
            <div className="absolute inset-0 z-[4] bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)]" aria-hidden />
            <BlueprintView exp={exp} unit={unit}
              className={cn("absolute inset-x-2 top-13 max-[389px]:top-24 lg:max-[1160px]:top-26 bottom-2 z-[5] lg:top-16 lg:bottom-4", "lg:right-[calc(400px+2rem)]", chatOpen ? "lg:left-[var(--stage-start)]" : "lg:left-[var(--chat-start)]")} />
          </>)}
          {!chatOpen && (
            <Button variant="outline" className="absolute bottom-4 left-[var(--chat-start)] z-[6] hidden h-10 gap-2 rounded-xl bg-background/95 shadow-incad-float lg:inline-flex" onClick={() => setChatOpen(true)} data-testid="chat-open">
              <Sparkles className="text-brand" /> Chat AI
            </Button>
          )}
        </section>
        </div>

        {/* ---------- chat AI (kiri, melayang; di HP lewat sheet) ---------- */}
        {chatOpen && (
          <aside ref={chatRef} className="absolute top-4 bottom-4 left-[var(--chat-start)] z-10 hidden w-[var(--chat-width)] overflow-hidden rounded-xl border bg-background/95 shadow-incad-float backdrop-blur-sm lg:flex">
            {chat(() => setChatOpen(false), "w-full")}
          </aside>
        )}
        <Button className="fixed right-3 bottom-3 z-30 h-[54px] gap-2 rounded-2xl bg-brand px-3 text-brand-foreground shadow-incad-float hover:bg-brand/90 lg:hidden" onClick={() => setChatSheet(true)} data-testid="chat-fab">
          <Sparkles /> <span className="max-[379px]:sr-only">Chat AI</span>
        </Button>
        <Sheet open={chatSheet} onOpenChange={setChatSheet}>
          <SheetContent side="bottom" className="h-[82svh] gap-0 rounded-t-2xl p-0 lg:hidden" aria-describedby={undefined}>
            <SheetTitle className="sr-only">Chat AI</SheetTitle>
            {chat(undefined, "h-full")}
          </SheetContent>
        </Sheet>

        {/* ---------- panel kanan ---------- */}
        {started && <aside ref={panelRef} className="rounded-xl border bg-background/95 shadow-incad-float backdrop-blur-sm flex min-h-0 flex-col overflow-hidden lg:absolute lg:top-4 lg:right-4 lg:bottom-4 lg:z-10 lg:w-[400px]" data-testid="panel">
          <header className="flex items-start justify-between gap-2 p-4 pb-3">
            <div className="min-w-0">
              <h1 className="truncate font-heading text-lg font-semibold" data-testid="project-title">{title}</h1>
              <p className="truncate text-xs text-muted-foreground">{tpl.name}{meta.client ? ` · ${meta.client}` : ""} · data contoh</p>
            </div>
            <div className="flex shrink-0 gap-0.5">
              <IconBtn label="Batalkan (Ctrl+Z)" onClick={undo} disabled={!canUndo} testid="undo"><Undo2 /></IconBtn>
              <IconBtn label="Ulangi (Ctrl+Shift+Z)" onClick={redo} disabled={!canRedo} testid="redo"><Redo2 /></IconBtn>
              <IconBtn label="Reset ke awal" onClick={() => { commit((s) => Object.assign(s, initialState(tpl))); setSel(null) }} testid="reset"><RotateCcw /></IconBtn>
              <IconBtn label="Lihat spec" onClick={() => setSpecOpen(true)} testid="spec"><FileJson /></IconBtn>
            </div>
          </header>

          <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
            <div className="px-4">
              <TabsList className="w-full">
                <TabsTrigger value="bagian">Bagian</TabsTrigger>
                <TabsTrigger value="ukuran">Ukuran</TabsTrigger>
                <TabsTrigger value="bahan">Bahan</TabsTrigger>
              </TabsList>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
              <TabsContent value="bagian" className="grid gap-4">
                <div ref={inspectorRef} className="scroll-mt-[calc(40svh+24px)] lg:scroll-mt-0">
                  {activeSel && part
                    ? <PartInspector part={part} sel={activeSel} state={state} model={model} issues={issues}
                        commit={commit} select={select} />
                    : <EmptyInspector />}
                </div>
                <PartsList model={model} state={state} sel={activeSel} issues={issues} select={select} />
              </TabsContent>

              <TabsContent value="ukuran">
                <Card>
                  <CardHeader>
                    <CardTitle>Ukuran keseluruhan</CardTitle>
                    <CardDescription>Jalan pintas: semua bagian ikut menyesuaikan.</CardDescription>
                    <CardAction><UnitToggle unit={unit} setUnit={setUnit} /></CardAction>
                  </CardHeader>
                  <CardContent data-testid="globals">
                    <DynamicFields fields={globalFields()} values={globalValues(state)}
                      onChange={(k, v) => commit((s) => { s.params[k.slice(2)] = v }, k)} />
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="bahan">
                <BomCard bom={bom} />
              </TabsContent>

              {SHOW_CHECKS && <ChecksCard issues={issues} model={model} state={state} select={select} />}
            </div>
          </Tabs>

          <Separator />
          <footer className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
            <span className="text-muted-foreground">Perkiraan bahan</span>
            <button type="button" className="rounded-md" onClick={() => setTab("bahan")}>
              <Badge variant="secondary" className="h-7 font-mono tabular-nums" data-testid="total">{rupiah(bom.total)}</Badge>
            </button>
          </footer>
        </aside>}
      </div>

      <Dialog open={specOpen} onOpenChange={setSpecOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Spec desain</DialogTitle>
            <DialogDescription>
              Desain disimpan sebagai data seperti ini. Model 3D, isian panel, dan daftar bahan semuanya dibaca dari sini.
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-[55vh] overflow-auto rounded-lg bg-muted p-3 font-mono text-xs" data-testid="spec-text">{spec}</pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => download(spec)}><Download /> Unduh JSON</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  )
}

/* ---------------- isian: dibangun dari data ---------------- */

function globalFields(): FieldDef[] {
  return Object.entries(TPL.params).map(([k, p]: [string, any]): FieldDef =>
    p.type === "bool"
      ? { key: "g_" + k, label: p.label, type: "boolean" }
      : { key: "g_" + k, label: p.label, type: "number", unit: p.unit, min: p.min, max: p.max, step: p.step })
}
const globalValues = (s: State): Values => Object.fromEntries(Object.entries(s.params).map(([k, v]) => ["g_" + k, v]))

/** isian dari definisi bagian: ukuran (terhubung ke parameter) + pilihan milik bagian */
function partFieldDefs(def: any, ctx: any) {
  const size: FieldDef[] = [], options: FieldDef[] = [], info: { label: string; value: number; note?: string }[] = []
  for (const f of def.fields ?? []) {
    if (f.param) {
      const p = (TPL.params as any)[f.param]
      const off = f.offset ? ev(f.offset, ctx) : 0
      size.push({ key: "p_" + f.param, label: f.label, type: "number", unit: "mm", min: p.min - off, max: p.max - off, step: p.step,
        help: f.offset ? `Ikut mengubah ${p.label.toLowerCase()} keseluruhan.` : undefined })
    } else if (f.type) {
      options.push({ ...f, key: "o_" + f.key })
    } else {
      info.push({ label: f.label, value: ev(f.value, ctx), note: f.note })
    }
  }
  return { size, options, info }
}

function materialFields(kind: string, m: any): { pick: FieldDef[]; extra: FieldDef[] } {
  const pick: FieldDef = {
    key: "material", label: "Material", type: "select",
    options: MATERIALS.filter((x: any) => x.kind === kind).map((x: any) => ({ value: x.id, label: x.name })),
  }
  const extra: FieldDef[] = mergeFields((m.fields ?? []).map((f: any) => ({ ...f, key: "m_" + f.key })))
  return { pick: [pick], extra }
}

/** lapis material: pilih material → keterangan harga → isian khusus material itu → finishing */
function MaterialSection({ kind, m, material, finish, saved, onMaterial, onOption, onFinish }: {
  kind: string; m: any; material: string; finish: string; saved: Record<string, any> | undefined
  onMaterial: (id: string) => void; onOption: (k: string, v: unknown) => void; onFinish: (id: string) => void
}) {
  const { pick, extra } = materialFields(kind, m)
  return (
    <>
      <div className="grid gap-2">
        <DynamicFields fields={pick} values={{ material }} onChange={(_, v) => onMaterial(String(v))} />
        <MaterialNote m={m} />
      </div>
      {extra.length > 0 && <DynamicFields fields={extra} values={optionValues(extra, saved)} onChange={onOption} />}
      <Finishes m={m} value={finish} onPick={onFinish} />
    </>
  )
}

/** nilai default isian pilihan (dari field.value) digabung dengan yang sudah dipilih user */
function optionValues(defs: FieldDef[], saved: Record<string, any> | undefined): Values {
  const out: Values = {}
  for (const f of defs) out[f.key] = saved?.[f.key] ?? (f as any).value
  return out
}

/* ---------------- komponen panel ---------------- */

function IconBtn({ label, onClick, disabled, testid, children }:
  { label: string; onClick: () => void; disabled?: boolean; testid: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} onClick={onClick} disabled={disabled} data-testid={testid}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function EmptyInspector() {
  return (
    <Card className="border-dashed shadow-none" data-testid="inspector">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MousePointerClick className="size-4" /> Pilih bagian</CardTitle>
        <CardDescription>Klik bagian di model 3D, misalnya kaki atau papan, atau pilih dari daftar di bawah.</CardDescription>
      </CardHeader>
    </Card>
  )
}

function PartInspector({ part, sel, state, model, issues, commit, select }: any) {
  const st = state.parts[part.id]
  const ctx = { ...model.ctx, m: part.m }
  const singles = Object.keys(st.overrides).map(Number)
  const level = worst(issues.filter((i: any) => i.partId === part.id && (sel.single ? i.idxs.includes(sel.idx) : i.idxs.some((x: number) => !singles.includes(x)))))
  const myIssues = issues.filter((i: any) => i.partId === part.id && (sel.single ? i.idxs.includes(sel.idx) : i.idxs.some((x: number) => !singles.includes(x))))

  if (sel.single) {
    const inst = part.instances[sel.idx]
    const ov = st.overrides[sel.idx]
    return (
      <Card className="ring-2 ring-selection" data-testid="inspector">
        <CardHeader>
          <CardTitle>{part.name} {inst.label ?? "#" + (sel.idx + 1)}</CardTitle>
          <CardDescription>Dipisah dari kelompok: material dan finishing bisa beda sendiri. Panjang dan posisi tetap ikut kelompok.</CardDescription>
          <CardAction className="flex items-center gap-1">
            {SHOW_CHECKS && level && <CheckBadge level={level} />}
            <Button variant="ghost" size="icon-sm" aria-label="Tutup" onClick={() => select(null)}><X /></Button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-5">
          <MaterialSection kind={part.kind} m={inst.m} material={ov.material} finish={ov.finish} saved={ov.opts}
            onMaterial={(id) => commit((s: State) => { const o = s.parts[part.id].overrides[sel.idx]; o.material = id; o.finish = mats[id].finishes[0].id; o.opts = {} })}
            onOption={(k, v) => commit((s: State) => { const o = s.parts[part.id].overrides[sel.idx]; (o.opts ??= {})[k] = v })}
            onFinish={(fid) => commit((s: State) => { s.parts[part.id].overrides[sel.idx].finish = fid })} />
          {myIssues.map((it: any, i: number) => <CheckMessage key={i} level={it.level} title={it.title} reason={it.detail} fix={it.fix} />)}
          <Button variant="outline" onClick={() => {
            commit((s: State) => { delete s.parts[part.id].overrides[sel.idx] })
            select({ partId: part.id, idx: null, single: false })
          }}>Gabungkan lagi ke kelompok</Button>
        </CardContent>
      </Card>
    )
  }

  const { size, options, info } = partFieldDefs(part.def, ctx)
  const sizeValues: Values = {}
  for (const f of size) {
    const k = f.key.slice(2)
    const def = part.def.fields.find((x: any) => x.param === k)
    sizeValues[f.key] = state.params[k] - (def.offset ? ev(def.offset, ctx) : 0)
  }
  const members = part.instances.filter((i: any) => !singles.includes(i.idx))
  const clicked = members.find((i: any) => i.idx === sel.idx)

  const { unit, setUnit } = useUnit()
  return (
    <Card className="ring-2 ring-selection" data-testid="inspector">
      <CardHeader>
        <CardTitle data-testid="inspector-title">{part.name}</CardTitle>
        <CardDescription>
          {part.kind === "panel" ? "Papan (bahan lembaran)" : "Batang (bahan profil)"}
          {members.length > 1 && ` · ${members.length} bagian kembar, diedit barengan`}
        </CardDescription>
        <CardAction className="flex items-center gap-1">
          {SHOW_CHECKS && level && <CheckBadge level={level} />}
          <Button variant="ghost" size="icon-sm" aria-label="Tutup" onClick={() => select(null)}><X /></Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-5">
        {/* lapis bagian: ukuran (terhubung ke parameter template) */}
        {(size.length > 0 || info.length > 0) && (
          <div className="-mb-2 flex items-center justify-between text-xs text-muted-foreground">
            <span>Ukuran</span><UnitToggle unit={unit} setUnit={setUnit} />
          </div>
        )}
        {size.length > 0 && (
          <DynamicFields fields={size} values={sizeValues} onChange={(k, v) => {
            const p = k.slice(2), def = part.def.fields.find((x: any) => x.param === p)
            const off = def.offset ? ev(def.offset, ctx) : 0
            const P = (TPL.params as any)[p]
            commit((s: State) => { s.params[p] = Math.min(P.max, Math.max(P.min, Math.round((Number(v) + off) / P.step) * P.step)) }, k)
          }} />
        )}
        {info.map((x) => (
          <div key={x.label} className="flex items-center justify-between text-sm">
            <span>{x.label}</span>
            <span className="font-mono tabular-nums text-muted-foreground">{fmtLen(x.value, unit)} {unit}{x.note ? ` · ${x.note}` : ""}</span>
          </div>
        ))}
        {/* lapis bagian: pilihan milik bagian */}
        {options.length > 0 && (
          <DynamicFields fields={options} values={optionValues(options, st.opts)}
            onChange={(k, v) => commit((s: State) => { (s.parts[part.id].opts ??= {})[k] = v })} />
        )}
        {SHOW_CHECKS && part.load != null && (
          <DynamicFields fields={[{ key: "load", label: "Beban di atas papan", type: "number", unit: "kg", min: 0, max: 300, step: 5, help: "Dipakai untuk cek lendutan." }]}
            values={{ load: part.load }} onChange={(_, v) => commit((s: State) => { s.parts[part.id].load = v }, "load")} />
        )}
        <Separator />
        {/* lapis material: pilihan material + isian khusus material itu */}
        <MaterialSection kind={part.kind} m={part.m} material={st.material} finish={st.finish} saved={st.mopts?.[st.material]}
          onMaterial={(id) => commit((s: State) => { const ps = s.parts[part.id]; ps.material = id; ps.finish = mats[id].finishes[0].id })}
          onOption={(k, v) => commit((s: State) => { const ps = s.parts[part.id]; ((ps.mopts ??= {})[ps.material] ??= {})[k] = v })}
          onFinish={(fid) => commit((s: State) => { s.parts[part.id].finish = fid })} />
        {myIssues.map((it: any, i: number) => <CheckMessage key={i} level={it.level} title={it.title} reason={it.detail} fix={it.fix} />)}
        {members.length > 1 && (clicked
          ? <Button variant="outline" onClick={() => {
              const idx = clicked.idx
              commit((s: State) => { const ps = s.parts[part.id]; ps.overrides[idx] = { material: ps.material, finish: ps.finish } })
              select({ partId: part.id, idx, single: true })
            }}>Pisahkan {part.name.toLowerCase()} {clicked.label ?? "#" + (clicked.idx + 1)} saja</Button>
          : <p className="text-xs text-muted-foreground">Mau satu bagian beda sendiri? Klik bagian itu langsung di model 3D, lalu pisahkan.</p>)}
      </CardContent>
    </Card>
  )
}

function MaterialNote({ m }: { m: any }) {
  return (
    <p className="text-xs text-muted-foreground">
      {rupiah(m.price.value)} per {m.price.unit} · {m.kind === "bar" ? `profil ${m.p}×${m.p} mm` : `lembaran ${fmt(m.sheet[0])}×${fmt(m.sheet[1])} mm`}
    </p>
  )
}

function Finishes({ m, value, onPick }: { m: any; value: string; onPick: (id: string) => void }) {
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">Finishing</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Finishing">
        {m.finishes.map((f: any) => (
          <Button key={f.id} type="button" size="sm" variant="outline" aria-pressed={f.id === value} onClick={() => onPick(f.id)}
            className={cn("gap-1.5 font-normal", f.id === value && "border-selection bg-selection/10 text-foreground")}>
            <span className="size-3.5 rounded-sm border border-black/15" style={{ background: f.color }} />
            {f.name}
          </Button>
        ))}
      </div>
    </div>
  )
}

function PartsList({ model, state, sel, issues, select }: any) {
  return (
    <Card size="sm">
      <CardHeader><CardTitle className="text-sm">Daftar bagian</CardTitle></CardHeader>
      <CardContent className="grid gap-0.5" data-testid="parts">
        {model.parts.map((part: any) => {
          const st = state.parts[part.id]
          const singles = Object.keys(st.overrides).map(Number)
          const n = part.def.at.length - singles.length
          const lvl = part.active ? worst(issues.filter((i: any) => i.partId === part.id && i.idxs.some((x: number) => !singles.includes(x)))) : null
          const current = !!sel && !sel.single && sel.partId === part.id
          return (
            <div key={part.id} className="grid gap-0.5">
              <Row active={current} disabled={!part.active} onClick={() => select({ partId: part.id, idx: null, single: false })}
                title={<>{part.name}{n > 1 && <span className="text-muted-foreground"> ×{n}</span>}</>}
                sub={part.active ? `${part.m.name} · ${part.finish.name}` : "tidak dipakai"} level={lvl} />
              {part.active && singles.map((idx) => {
                const inst = part.instances[idx]
                if (!inst) return null
                const cur = !!sel && sel.single && sel.partId === part.id && sel.idx === idx
                return (
                  <Row key={idx} indent active={cur} onClick={() => select({ partId: part.id, idx, single: true })}
                    title={<>{part.name} {inst.label ?? "#" + (idx + 1)} <span className="text-muted-foreground">(dipisah)</span></>}
                    sub={`${inst.m.name} · ${inst.finish.name}`}
                    level={worst(issues.filter((i: any) => i.partId === part.id && i.idxs.includes(idx)))} />
                )
              })}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

function Row({ title, sub, active, disabled, indent, level, onClick }: any) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-current={active}
      className={cn("flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 py-2 text-left text-sm outline-none",
        "hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
        active && "border-selection/50 bg-selection/10", indent && "pl-6")}>
      <span className="min-w-0">
        <span className="block">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{sub}</span>
      </span>
      {SHOW_CHECKS && level && <CheckBadge level={level} />}
    </button>
  )
}

function BomCard({ bom }: { bom: any }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Kebutuhan bahan</CardTitle>
        <CardDescription>Harga contoh. Belum termasuk finishing, hardware, dan ongkos kerja.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table data-testid="bom">
          <TableHeader>
            <TableRow><TableHead>Bahan</TableHead><TableHead className="text-right">Jumlah</TableHead><TableHead className="text-right">Harga</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {bom.rows.map((r: any) => (
              <TableRow key={r.m.id}>
                <TableCell className="whitespace-normal">
                  {r.m.name}
                  <span className="block text-xs text-muted-foreground">{r.detail}</span>
                </TableCell>
                <TableCell className="text-right align-top tabular-nums">{r.qty} {r.unit}</TableCell>
                <TableCell className="text-right align-top font-mono tabular-nums">{rupiah(r.cost)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow><TableCell colSpan={2}>Total</TableCell><TableCell className="text-right font-mono tabular-nums">{rupiah(bom.total)}</TableCell></TableRow>
          </TableFooter>
        </Table>
        <p className="mt-3 text-xs text-muted-foreground">Lembaran dihitung dari luas (belum susun potong). Batang dihitung per potongan + 3 mm gergaji.</p>
      </CardContent>
    </Card>
  )
}

function ChecksCard({ issues, model, state, select }: any) {
  return (
    <Card className="mt-4">
      <CardHeader><CardTitle>Pemeriksaan produksi</CardTitle></CardHeader>
      <CardContent className="grid gap-2">
        {issues.length === 0 && <CheckMessage level="ok" title="Tidak ada masalah" reason="Semua bagian lolos pengecekan." />}
        {issues.map((it: any, i: number) => {
          const p = model.parts.find((x: any) => x.id === it.partId)
          const singles = Object.keys(state.parts[it.partId].overrides).map(Number)
          const single = it.idxs.length === 1 && singles.includes(it.idxs[0])
          return (
            <button key={i} type="button" className="text-left" onClick={() => select({ partId: it.partId, idx: it.idxs[0], single })}>
              <CheckMessage level={it.level} title={`${p.name}: ${it.title}`} reason={it.detail} fix={it.fix} />
            </button>
          )
        })}
      </CardContent>
    </Card>
  )
}

function worst(list: any[]): "error" | "warn" | null {
  return list.some((i) => i.level === "error") ? "error" : list.length ? "warn" : null
}

function download(text: string) {
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }))
  a.download = "incad-desain.json"
  a.click()
  URL.revokeObjectURL(a.href)
}

function UnitToggle({ unit, setUnit }: { unit: LengthUnit; setUnit: (u: LengthUnit) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={unit} onValueChange={(v) => v && setUnit(v as LengthUnit)} aria-label="Satuan ukuran" data-testid="unit-toggle">
      <ToggleGroupItem value="mm" className={cn("px-2.5 text-xs", segOn)} data-testid="unit-mm">mm</ToggleGroupItem>
      <ToggleGroupItem value="cm" className={cn("px-2.5 text-xs", segOn)} data-testid="unit-cm">cm</ToggleGroupItem>
    </ToggleGroup>
  )
}
