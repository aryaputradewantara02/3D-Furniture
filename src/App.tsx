import { useMemo, useState } from "react"
import { CheckBadge, CheckMessage } from "@/components/incad/check-status"
import { DynamicFields } from "@/components/incad/dynamic-fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mergeFields, type FieldDef, type Values } from "@/lib/fields"
import { Redo2, Undo2 } from "lucide-react"

/* Contoh data — bentuknya sama dengan yang nanti datang dari DB / template. */
const MATERIALS: Record<string, { label: string; hint: string; fields?: FieldDef[] }> = {
  hmr: { label: "HMR 18 mm", hint: "Rp 285rb/lbr", fields: [
    { key: "finish", label: "Finishing HPL", type: "select", options: [
      { value: "putih", label: "Putih doff" }, { value: "walnut", label: "Walnut" }, { value: "abu", label: "Abu beton" } ] } ] },
  kaca: { label: "Kaca tempered 10 mm", hint: "Rp 650rb/m²", fields: [
    { key: "tepi", label: "Jenis tepi", type: "segmented", options: [ { value: "poles", label: "Poles" }, { value: "facet", label: "Facet" } ] },
    { key: "warna", label: "Warna kaca", type: "radio", options: [ { value: "bening", label: "Bening" }, { value: "riben", label: "Riben" } ] } ] },
  marmer: { label: "Marmer 20 mm", hint: "kekakuan kosong" },
}

const PART_FIELDS: FieldDef[] = [
  { key: "material", label: "Material", type: "select",
    options: Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m.label, hint: m.hint })) },
  { key: "panjang", label: "Panjang", type: "number", unit: "mm", min: 600, max: 2400, step: 10 },
  { key: "lebar", label: "Lebar", type: "number", unit: "mm", min: 400, max: 1000, step: 10 },
  { key: "beban", label: "Beban", type: "number", unit: "kg", min: 0, max: 150 },
]

const TEMPLATE_FIELDS: FieldDef[] = [
  { key: "tinggi", label: "Tinggi meja", type: "number", unit: "mm", min: 650, max: 1100, step: 5 },
  { key: "rangka", label: "Rangka bawah", type: "boolean", help: "Menambah kekakuan papan" },
  { key: "kakiTengah", label: "Kaki tengah", type: "boolean", showIf: { key: "rangka", equals: true } },
]

export default function App() {
  const [part, setPart] = useState<Values>({ material: "hmr", panjang: 2000, lebar: 600, beban: 40, finish: "putih", tepi: "poles", warna: "bening" })
  const [tpl, setTpl] = useState<Values>({ tinggi: 750, rangka: false, kakiTengah: false })

  // Lapis bagian + lapis material → panel kanan berubah sendiri saat material diganti
  const fields = useMemo(() => mergeFields(PART_FIELDS, MATERIALS[String(part.material)]?.fields), [part.material])
  const sag = !tpl.rangka && Number(part.panjang) > 1600
  const unknown = part.material === "marmer"

  return (
    <TooltipProvider>
      <div className="grid min-h-svh bg-background text-foreground lg:grid-cols-[1fr_380px]">
        <section className="grid place-items-center bg-stage p-6 text-sm text-muted-foreground">
          <div className="grid aspect-video w-full max-w-3xl place-items-center rounded-xl border border-dashed">
            Viewport 3D (three.js dari prototipe)
          </div>
        </section>

        <aside className="flex flex-col gap-4 p-4 lg:border-l">
          <header className="flex items-start justify-between gap-2">
            <div>
              <h1 className="font-heading text-lg font-semibold">Meja kerja</h1>
              <p className="text-xs text-muted-foreground">InCAD · komponen shadcn/ui</p>
            </div>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" aria-label="Batalkan"><Undo2 /></Button>
              <Button variant="ghost" size="icon" aria-label="Ulangi"><Redo2 /></Button>
            </div>
          </header>

          <Tabs defaultValue="bagian">
            <TabsList className="w-full">
              <TabsTrigger value="bagian">Bagian</TabsTrigger>
              <TabsTrigger value="keseluruhan">Keseluruhan</TabsTrigger>
            </TabsList>

            <TabsContent value="bagian">
              <Card className="ring-2 ring-selection">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle>Papan meja</CardTitle>
                    <CheckBadge level={unknown ? "unknown" : sag ? "error" : "ok"} />
                  </div>
                  <CardDescription>Isian dari data bagian + material terpilih</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <DynamicFields fields={fields} values={part} onChange={(k, v) => setPart((p) => ({ ...p, [k]: v }))} />
                  {sag && !unknown && (
                    <CheckMessage level="error" title="Papan melendut ±42 mm"
                      reason="Bentang di atas 1600 mm tanpa rangka bawah." fix="Aktifkan rangka bawah atau kaki tengah." />
                  )}
                  {unknown && (
                    <CheckMessage level="unknown" title="Kekuatan belum bisa dicek" reason="Data kekakuan marmer masih kosong di DB." />
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="keseluruhan">
              <Card>
                <CardHeader><CardTitle>Ukuran keseluruhan</CardTitle></CardHeader>
                <CardContent>
                  <DynamicFields fields={TEMPLATE_FIELDS} values={tpl} onChange={(k, v) => setTpl((p) => ({ ...p, [k]: v }))} />
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>

          <Separator />
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Perkiraan harga</span>
            <Badge variant="secondary" className="font-mono">Rp 1.240.000</Badge>
          </div>
        </aside>
      </div>
    </TooltipProvider>
  )
}
