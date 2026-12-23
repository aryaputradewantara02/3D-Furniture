import { useMemo, useState } from "react"
import { LayoutGrid, List, MoreHorizontal, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { rp } from "../mock"
import { deleteProject, listProjects } from "../store"
import { go, href } from "../router"
import { PageHeader } from "../AppShell"
import { StatusBadge, Thumb } from "./shared"

export default function Projects() {
  const [q, setQ] = useState("")
  const [st, setSt] = useState("semua")
  const [view, setView] = useState("grid")
  const [rev, setRev] = useState(0)
  const list = useMemo(() => listProjects().filter((p) =>
    (st === "semua" || p.status === st) && (p.name + p.client).toLowerCase().includes(q.toLowerCase())), [q, st, rev])
  const handleDelete = (id: string) => { deleteProject(id); setRev((n) => n + 1) }

  return (
    <>
      <PageHeader title="Proyek" desc="Semua desain tim, satu proyek bisa punya banyak versi."
        actions={<Button aria-label="Proyek baru" onClick={() => go("/proyek/baru")}><Plus /> <span className="hidden sm:inline">Proyek baru</span></Button>} />
      <Card size="sm">
        <CardContent className="flex flex-wrap items-center gap-2">
          <Tabs value={st} onValueChange={setSt}>
            <TabsList>
              {["semua", "draft", "review", "final"].map((s) => <TabsTrigger key={s} value={s} className="capitalize">{s}</TabsTrigger>)}
            </TabsList>
          </Tabs>
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Cari nama atau klien" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari proyek" />
          </div>
          <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => v && setView(v)} aria-label="Tampilan">
            <ToggleGroupItem value="grid" aria-label="Kartu"><LayoutGrid /></ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label="Tabel"><List /></ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>

      {list.length === 0 ? (
        <Card><CardContent>
          <Empty><EmptyHeader><EmptyTitle>Nggak ada proyek yang cocok</EmptyTitle>
            <EmptyDescription>Coba kata kunci lain, atau bikin proyek baru.</EmptyDescription></EmptyHeader></Empty>
        </CardContent></Card>
      ) : view === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => (
            <Card key={p.id} className="group gap-0 p-0 transition-shadow hover:shadow-incad-hover">
              <div className="p-2">
                <Thumb color={p.thumb} project={p} interactive onOpen={() => go("/proyek/" + p.id)} className="aspect-[16/10] w-full" />
              </div>
              <div className="flex items-start gap-2 p-4 pt-2">
                <div className="min-w-0 flex-1">
                  <a href={href("/proyek/" + p.id)} className="block truncate font-medium hover:underline">{p.name}</a>
                  <p className="truncate text-xs text-muted-foreground">{p.client} · {p.template} · v{p.version}</p>
                  <div className="mt-3 flex items-center gap-2">
                    <StatusBadge s={p.status} />
                    <span className="ml-auto text-sm tabular-nums">{rp(p.total)}</span>
                  </div>
                </div>
                <RowMenu id={p.id} onDelete={() => handleDelete(p.id)} />
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="py-0"><Table>
          <TableHeader><TableRow>
            <TableHead className="pl-4">Proyek</TableHead><TableHead>Status</TableHead><TableHead className="hidden md:table-cell">Pemilik</TableHead>
            <TableHead className="hidden md:table-cell">Diubah</TableHead><TableHead className="hidden text-right sm:table-cell">Perkiraan bahan</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>
            {list.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="max-w-[49vw] pl-3 sm:pl-4">
                  <a href={href("/proyek/" + p.id)} className="flex min-w-0 items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-3">
                    <Thumb color={p.thumb} project={p} className="size-10 shrink-0 rounded-lg sm:h-11 sm:w-16" />
                    <span className="min-w-0">
                      <span className="block whitespace-normal wrap-anywhere font-medium sm:truncate">{p.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{p.client} · v{p.version}</span>
                      <span className="block text-xs tabular-nums text-muted-foreground sm:hidden">{rp(p.total)}</span>
                    </span>
                  </a>
                </TableCell>
                <TableCell><StatusBadge s={p.status} /></TableCell>
                <TableCell className="hidden md:table-cell">{p.owner}</TableCell>
                <TableCell className="hidden text-muted-foreground md:table-cell">{p.updated}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{rp(p.total)}</TableCell>
                <TableCell><RowMenu id={p.id} onDelete={() => handleDelete(p.id)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table></Card>
      )}
    </>
  )
}

function RowMenu({ id, onDelete }: { id: string; onDelete: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Aksi proyek"><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => go("/proyek/" + id)}>Buka editor</DropdownMenuItem>
        <DropdownMenuItem>Duplikat</DropdownMenuItem>
        <DropdownMenuItem>Riwayat versi</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>Hapus</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
