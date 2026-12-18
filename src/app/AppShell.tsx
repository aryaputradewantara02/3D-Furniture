import { createContext, useContext, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Bell, Boxes, FolderKanban, Home, LogOut, Menu, Search, Settings, Sparkles } from "lucide-react"
import { Logo } from "@/components/incad/logo"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import { href } from "./router"

export const NAV = [
  { path: "/beranda", label: "Beranda", icon: Home },
  { path: "/proyek", label: "Proyek", icon: FolderKanban },
  { path: "/material", label: "Material", icon: Boxes },
  { path: "/pengaturan", label: "Pengaturan", icon: Settings },
]

/* Floating shell: latar abu tipis, sidebar & header berupa kartu melayang (jarak 12px, radius 16, bayangan halus). */
export const floating = "rounded-2xl border bg-background shadow-incad-float"

function SideNav({ path, onNavigate }: { path: string; onNavigate?: () => void }) {
  return (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label="Navigasi utama">
      <a href={href("/beranda")} className="mb-4 flex h-10 items-center px-2" onClick={onNavigate}><Logo /></a>
      {NAV.map((n) => {
        const active = path.startsWith(n.path)
        return (
          <a key={n.path} href={href(n.path)} onClick={onNavigate} aria-current={active ? "page" : undefined}
            className={cn("relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium text-muted-foreground outline-none transition-colors",
              "hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
              active && "bg-muted text-foreground")}>
            {active && <span className="absolute top-3 bottom-3 left-1 w-[3px] rounded-full bg-brand" />}
            <n.icon className="size-[18px]" /> {n.label}
          </a>
        )
      })}
      <div className="mt-auto grid gap-3">
        <div className="rounded-xl bg-brand/8 p-3 text-xs">
          <p className="flex items-center gap-1.5 font-medium text-foreground"><Sparkles className="size-3.5 text-brand" /> Asisten AI</p>
          <p className="mt-1 text-muted-foreground">Buka proyek, lalu minta ubah desain lewat chat di editor.</p>
        </div>
        <p className="px-2 text-xs text-muted-foreground">InCAD v0.1 · prototipe</p>
      </div>
    </nav>
  )
}

const SlotCtx = createContext<HTMLElement | null>(null)

export function AppShell({ path, children }: { path: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <div className="min-h-svh bg-[color-mix(in_oklch,var(--muted),var(--foreground)_3%)] p-3 text-foreground">
      <aside className={cn(floating, "fixed top-3 bottom-3 left-3 z-20 hidden w-60 lg:block")}>
        <SideNav path={path} />
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetTitle className="sr-only">Navigasi</SheetTitle>
          <SideNav path={path} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="grid min-w-0 gap-3 lg:pl-[252px] [&>*]:min-w-0">
        <header className={cn(floating, "sticky top-3 z-10 flex min-h-16 min-w-0 items-center gap-1 px-2 py-2 sm:gap-2 sm:px-4")}>
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Buka menu" onClick={() => setOpen(true)}><Menu /></Button>
          <div ref={setSlot} className="flex min-w-0 flex-1 items-center gap-3" />
          <button type="button" aria-label="Cari" className="hidden h-9 w-64 items-center gap-2 rounded-xl border bg-muted/50 px-3 text-sm text-muted-foreground hover:bg-muted xl:flex">
            <Search className="size-4 shrink-0" /> <span className="truncate">Cari apa saja…</span>
            <Kbd className="ml-auto">⌘K</Kbd>
          </button>
          <Button variant="ghost" size="icon" aria-label="Cari" className="hidden sm:inline-flex xl:hidden"><Search /></Button>
          <Button variant="ghost" size="icon" aria-label="Notifikasi" className="relative">
            <Bell /><span className="absolute top-2 right-2 size-2 rounded-full bg-brand ring-2 ring-background" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-label="Akun">
                <Avatar className="size-9"><AvatarFallback className="bg-foreground text-background text-xs font-semibold">LE</AvatarFallback></Avatar>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>Luthfi Erlambang<span className="block text-xs font-normal text-muted-foreground">Admin sistem</span></DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><a href={href("/pengaturan")}><Settings /> Pengaturan</a></DropdownMenuItem>
              <DropdownMenuItem asChild><a href={href("/masuk")}><LogOut /> Keluar</a></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <SlotCtx.Provider value={slot}><main className="grid min-w-0 gap-3">{children}</main></SlotCtx.Provider>
      </div>
    </div>
  )
}

/** Judul halaman + aksi utama: dirender ke dalam top bar melayang (satu kartu, bukan teks lepas di kanvas) */
export function PageHeader({ title, desc, actions }: { title: string; desc?: string; actions?: ReactNode }) {
  const slot = useContext(SlotCtx)
  if (!slot) return null
  return createPortal(
    <>
      <div className="min-w-0 flex-1">
        <h1 className="flex items-center gap-2 truncate font-heading text-lg leading-tight font-semibold tracking-tight">
          {title}
        </h1>
        {desc && <p className="hidden truncate text-xs text-muted-foreground md:block">{desc}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2 [&_[data-slot=button]]:h-9 [&_[data-slot=button]]:min-w-9">{actions}</div>}
    </>,
    slot,
  )
}
