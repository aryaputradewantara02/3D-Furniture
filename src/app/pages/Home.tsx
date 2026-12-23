import { ArrowRight, Boxes, Clock, FolderKanban, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { MATS, rp } from "../mock"
import { listProjects } from "../store"
import { go, href } from "../router"
import { PageHeader } from "../AppShell"
import { StatusBadge, Thumb } from "./shared"

export default function Home() {
  const stats = [
    { label: "Proyek aktif", value: listProjects().filter((p) => p.status !== "final").length, icon: FolderKanban, to: "/proyek" },
    { label: "Menunggu review", value: listProjects().filter((p) => p.status === "review").length, icon: Clock, to: "/proyek" },
    { label: "Material di database", value: MATS.length, icon: Boxes, to: "/material" },
  ]
  return (
    <>
      <PageHeader title="Halo, Luthfi" desc="Lanjutkan desain terakhir atau mulai proyek baru."
        actions={<Button aria-label="Proyek baru" onClick={() => go("/proyek/baru")}><Plus /> <span className="hidden sm:inline">Proyek baru</span></Button>} />

      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3">
        {stats.map((s) => (
          <a key={s.label} href={href(s.to)} className="group rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <Card className="h-full transition-shadow group-hover:shadow-incad-hover">
              <CardContent className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm text-muted-foreground">{s.label}</p>
                  <p className="mt-1 font-heading text-2xl font-semibold tabular-nums sm:text-3xl">{s.value}</p>
                </div>
                <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground sm:grid"><s.icon className="size-5" /></span>
              </CardContent>
            </Card>
          </a>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Proyek terakhir</CardTitle>
          <CardDescription>Diurutkan dari yang terakhir diubah</CardDescription>
          <CardAction><Button variant="ghost" size="sm" asChild><a href={href("/proyek")}>Semua <ArrowRight /></a></Button></CardAction>
        </CardHeader>
        <CardContent className="grid min-w-0 gap-1">
          {listProjects().slice(0, 5).map((p) => (
            <a key={p.id} href={href("/proyek/" + p.id)} className="-mx-2 flex min-w-0 items-center gap-3 rounded-xl p-2 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50">
              <Thumb color={p.thumb} project={p} className="size-14 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="truncate text-xs text-muted-foreground">{p.client} · v{p.version} · {p.updated}</p>
              </div>
              <span className="hidden w-32 shrink-0 text-right text-sm tabular-nums sm:block">{rp(p.total)}</span>
              <span className="w-16 shrink-0 text-right"><StatusBadge s={p.status} /></span>
            </a>
          ))}
        </CardContent>
      </Card>
    </>
  )
}
