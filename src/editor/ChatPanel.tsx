import { useEffect, useRef, useState } from "react"
import { ArrowUp, Check, ImagePlus, Loader2, Sparkles, Undo2, X, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { ChatMsg } from "@/app/store"

/* Panel chat AI. Isinya hanya tampilan; logika giliran chat ada di chat.ts dan Editor. */

const SUGGEST_NEW = [
  "Meja kerja 140×70 cm, papan HMR putih, kaki besi hitam",
  "Meja makan kaca tempered 160×90, kaki aluminium",
  "Meja kopi jati rendah 100×50, tinggi 45 cm",
]
const SUGGEST_EDIT = ["Lebarin jadi 160 cm", "Ganti papan jadi multiplek walnut", "Kakinya pakai hollow 40×40 putih"]

export type ImageRef = { full: string; thumb: string }

/** kecilkan foto di browser sebelum dikirim: sisi terpanjang 1024 px (untuk AI) + 240 px (tampilan) */
async function readImage(file: File): Promise<ImageRef> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("Foto tidak bisa dibaca")); i.src = url })
    const draw = (max: number, q: number) => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement("canvas")
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
      const g = c.getContext("2d")!
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
      return c.toDataURL("image/jpeg", q)
    }
    return { full: draw(1024, 0.85), thumb: draw(240, 0.7) }
  } finally { URL.revokeObjectURL(url) }
}

export function ChatPanel({ messages, busy, onSend, onUndo, undoableId, isNew, onClose, className }: {
  messages: ChatMsg[]; busy: boolean; onSend: (t: string, image?: ImageRef) => void; onUndo: () => void; undoableId?: string
  isNew: boolean; onClose?: () => void; className?: string
}) {
  const [text, setText] = useState("")
  const [img, setImg] = useState<ImageRef | null>(null)
  const [imgErr, setImgErr] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  const pick = async (f?: File | null) => {
    setImgErr("")
    if (!f) return
    if (!f.type.startsWith("image/")) { setImgErr("File harus berupa foto/gambar."); return }
    try { setImg(await readImage(f)) } catch (e: any) { setImgErr(e.message || "Foto tidak bisa dibaca") }
  }
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }) }, [messages.length, busy])
  useEffect(() => { if (isNew) inputRef.current?.focus() }, [isNew])

  const send = (t = text) => {
    const v = t.trim() || (img ? "Buatkan desain seperti foto referensi ini." : "")
    if (!v || busy) return
    onSend(v, img ?? undefined); setText(""); setImg(null)
  }

  return (
    <section className={cn("flex min-h-0 flex-col", className)} aria-label="Chat AI" data-testid="chat">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <span className="grid size-7 place-items-center rounded-lg bg-brand text-brand-foreground"><Sparkles className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Chat AI</h2>
          <p className="truncate text-xs text-muted-foreground">Material hanya dari database</p>
        </div>
        {onClose && <Button variant="ghost" size="icon-sm" aria-label="Tutup chat" onClick={onClose}><X /></Button>}
      </header>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" data-testid="chat-list">
        {messages.length === 0 && (
          <div className="grid gap-3 py-2">
            <p className="text-sm">{isNew
              ? "Ceritakan furnitur yang mau dibuat, atau lampirkan foto referensi. Desainnya langsung disusun dan 3D-nya muncul di layar."
              : "Mau ubah apa? Tulis saja, misalnya ukuran, material, atau finishing."}</p>
            <div className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">Contoh, klik untuk kirim:</p>
              {(isNew ? SUGGEST_NEW : SUGGEST_EDIT).map((s) => (
                <button key={s} type="button" onClick={() => send(s)} disabled={busy}
                  className="rounded-lg border bg-background px-3 py-2 text-left text-xs text-foreground/80 transition-colors hover:border-brand/60 hover:bg-brand/5 hover:text-foreground disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => m.role === "user" ? (
          <div key={m.id} className="ml-8 grid justify-items-end gap-1.5" data-role="user">
            {m.image && <img src={m.image} alt="Foto referensi" className="max-h-40 rounded-xl border object-cover" data-testid="chat-image" />}
            <div className="rounded-xl rounded-br-sm bg-foreground px-3 py-2 text-sm text-background">{m.text}</div>
          </div>
        ) : (
          <div key={m.id} className="mr-4 grid gap-2" data-role="assistant">
            <p className="text-sm whitespace-pre-wrap">{m.text}</p>
            {!!m.changes?.length && (
              <div className={cn("rounded-lg border bg-muted/40 p-2 text-xs", m.undone && "opacity-60")} data-testid="chat-changes">
                <ul className="grid gap-1">
                  {m.changes.map((c, i) => <li key={i} className="flex gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-success" />{c}</li>)}
                </ul>
                {m.undone ? <p className="mt-1.5 text-muted-foreground">Dibatalkan</p>
                  : undoableId === m.id && (
                    <Button variant="ghost" size="sm" className="mt-1 h-7 px-2 text-xs" onClick={onUndo} data-testid="chat-undo"><Undo2 /> Batalkan perubahan ini</Button>
                  )}
              </div>
            )}
            {!!m.errors?.length && (
              <ul className="grid gap-1 text-xs text-muted-foreground">
                {m.errors.map((e, i) => <li key={i} className="flex gap-1.5"><TriangleAlert className="mt-0.5 size-3 shrink-0 text-warning" />{e}</li>)}
              </ul>
            )}
          </div>
        ))}
        {busy && <p className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="chat-busy"><Loader2 className="size-3.5 animate-spin" /> AI lagi nyusun…</p>}
      </div>

      <form className="border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onSubmit={(e) => { e.preventDefault(); send() }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]) }}>
        {img && (
          <div className="mb-2 flex items-center gap-2" data-testid="chat-attachment">
            <img src={img.thumb} alt="Foto referensi terlampir" className="size-14 rounded-lg border object-cover" />
            <span className="flex-1 text-xs text-muted-foreground">Foto referensi terlampir. AI akan meniru bentuk & bahannya dengan material database.</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Hapus foto" onClick={() => setImg(null)}><X /></Button>
          </div>
        )}
        {imgErr && <p className="mb-2 text-xs text-destructive">{imgErr}</p>}
        <input ref={fileRef} type="file" accept="image/*" className="hidden" data-testid="chat-file"
          onChange={(e) => { pick(e.target.files?.[0]); e.target.value = "" }} />
        <div className="flex items-end gap-2 rounded-xl border bg-background p-1.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Lampirkan foto referensi" disabled={busy}
            onClick={() => fileRef.current?.click()} data-testid="chat-attach"><ImagePlus /></Button>
          <textarea ref={inputRef} rows={1} value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }}
            placeholder={isNew ? "Mau bikin furnitur apa? (atau lampirkan foto)" : "Tulis perubahan…"} aria-label="Pesan untuk AI" data-testid="chat-input"
            className="max-h-32 min-h-8 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground disabled:opacity-60" />
          <Button type="submit" size="icon-sm" disabled={busy || (!text.trim() && !img)} aria-label="Kirim" className="bg-brand text-brand-foreground hover:bg-brand/90" data-testid="chat-send">
            <ArrowUp />
          </Button>
        </div>
      </form>
    </section>
  )
}
