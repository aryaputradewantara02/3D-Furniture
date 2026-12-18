import { Logo } from "@/components/incad/logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { go } from "../router"
import { floating } from "../AppShell"
import { cn } from "@/lib/utils"

export default function Login() {
  return (
    <div className="grid min-h-svh bg-[color-mix(in_oklch,var(--muted),var(--foreground)_3%)] p-3 lg:grid-cols-2 lg:gap-3">
      <div className={cn(floating, "relative hidden overflow-hidden bg-foreground p-10 text-background lg:flex lg:flex-col")}>
        <Logo className="[&_span.text-brand]:text-brand [&>span:last-child]:text-background" />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgb(255_255_255/0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.06)_1px,transparent_1px)] bg-[size:32px_32px]" />
        <div className="relative mt-auto max-w-md">
          <p className="font-heading text-3xl leading-tight font-semibold tracking-tight">Dari foto ke cutting list, dalam satu meja kerja.</p>
          <p className="mt-3 text-sm text-pretty text-background/70">Desain furnitur per bagian, material dari database, harga terhitung otomatis.</p>
        </div>
      </div>
      <div className="grid place-items-center">
        <form className={cn(floating, "grid w-full max-w-sm gap-5 p-6")} onSubmit={(e) => { e.preventDefault(); go("/beranda") }}>
          <Logo className="lg:hidden" />
          <div><h1 className="font-heading text-xl font-semibold">Masuk</h1><p className="text-sm text-muted-foreground">Pakai akun kantor INTEK.</p></div>
          <div className="grid gap-2"><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="email" placeholder="nama@intek.co.id" /></div>
          <div className="grid gap-2"><div className="flex items-center justify-between"><Label htmlFor="pw">Kata sandi</Label><a href="#/masuk" className="text-xs text-muted-foreground underline-offset-4 hover:underline">Lupa kata sandi?</a></div><Input id="pw" type="password" autoComplete="current-password" placeholder="••••••••" /></div>
          <Button type="submit" size="lg">Masuk</Button>
          <p className="text-center text-xs text-muted-foreground">Prototipe: tombol Masuk langsung membuka dashboard.</p>
        </form>
      </div>
    </div>
  )
}
