import { LayoutTemplate, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { TEMPLATES } from "../mock"
import { PageHeader } from "../AppShell"
import { Thumb } from "./shared"

export default function Templates() {
  return (
    <>
      <PageHeader title="Template furnitur" desc="Tiap template cuma data: parameter, bagian, rumus. Editor membacanya tanpa kode khusus."
        actions={<Button><Plus /> <span className="hidden sm:inline">Template baru</span></Button>} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {TEMPLATES.map((t) => (
          <Card key={t.id}>
            <CardHeader>
              <CardTitle>{t.name}</CardTitle>
              <CardDescription>{t.category} · versi {t.version}</CardDescription>
              <CardAction><span className={cn("rounded-md px-2 py-1 text-xs font-medium", t.status === "aktif" ? "bg-success/12 text-[color-mix(in_oklch,var(--incad-success),black_25%)]" : "bg-muted text-muted-foreground")}>{t.status === "aktif" ? "Aktif" : "Draf"}</span></CardAction>
            </CardHeader>
            <CardContent>
              {t.status === "aktif" ? <Thumb color="#c9a678" className="aspect-[16/9]" /> :
                <div className="grid aspect-[16/9] place-items-center rounded-xl border border-dashed text-xs text-muted-foreground"><span className="grid justify-items-center gap-1"><LayoutTemplate className="size-5" />Preview setelah template selesai</span></div>}
              <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                {[["Bagian", t.parts], ["Parameter", t.params], ["Dipakai", t.used]].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-muted/60 py-2"><dt className="text-[11px] text-muted-foreground">{k}</dt><dd className="text-sm font-medium tabular-nums">{v}</dd></div>
                ))}
              </dl>
            </CardContent>
            <CardFooter className="gap-2">
              <Button variant="outline" className="flex-1">Edit template</Button>
              <Button variant="ghost" className="flex-1" disabled={t.status !== "aktif"}>Pakai</Button>
            </CardFooter>
          </Card>
        ))}
      </div>
    </>
  )
}
