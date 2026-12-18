import { useState, type ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { isVisible, type FieldDef, type Values } from "@/lib/fields"
import { cn } from "@/lib/utils"
import { fromMm, toMm, useUnit } from "@/lib/units"

type Props = { fields: FieldDef[]; values: Values; onChange: (key: string, value: unknown) => void }

/** Render isian apa pun yang dideklarasikan data (template / bagian / material) memakai komponen shadcn. */
export function DynamicFields({ fields, values, onChange }: Props) {
  return (
    <div className="grid gap-5">
      {fields.filter((f) => isVisible(f, values)).map((f) => (
        <Field key={f.key} f={f} value={values[f.key]} set={(v) => onChange(f.key, v)} />
      ))}
    </div>
  )
}

/**
 * Angka diketik bebas dulu, baru dibatasi min/max saat Enter atau keluar dari kolom.
 * (Kalau dibatasi tiap ketukan, mengetik "2000" mentok jadi nilai minimum sejak angka "2".)
 */
function NumberInput({ id, min, max, step, value, onCommit }:
  { id: string; min: number; max: number; step: number; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = Number(draft.replace(',', '.'))
    setDraft(null)
    if (draft.trim() !== "" && Number.isFinite(v)) onCommit(Math.min(max, Math.max(min, v)))
  }
  return (
    <Input id={id} type="number" inputMode="decimal" className={cn("h-8 text-right font-mono tabular-nums", max >= 100000 ? "w-32" : "w-20")}
      min={min} max={max} step={step} value={draft ?? String(Math.round(value * 100) / 100)}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit() } }} />
  )
}

function Field({ f, value, set }: { f: FieldDef; value: unknown; set: (v: unknown) => void }) {
  const id = `fld-${f.key}`
  const help = f.help && <p className="text-xs text-muted-foreground">{f.help}</p>

  switch (f.type) {
    case "number":
      return <NumberField f={f} id={id} value={value} set={set} help={help} />
    case "text":
      return (
        <div className="grid gap-2">
          <Label htmlFor={id}>{f.label}</Label>
          <Input id={id} placeholder={f.placeholder} value={String(value ?? "")} onChange={(e) => set(e.target.value)} />
          {help}
        </div>
      )
    case "boolean":
      return (
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <Label htmlFor={id}>{f.label}</Label>
            {help}
          </div>
          <Switch id={id} checked={Boolean(value)} onCheckedChange={set} />
        </div>
      )
    case "select":
      return (
        <div className="grid gap-2">
          <Label htmlFor={id}>{f.label}</Label>
          <Select value={String(value ?? "")} onValueChange={set}>
            <SelectTrigger id={id} className="w-full"><SelectValue placeholder="Pilih…" /></SelectTrigger>
            <SelectContent>
              {f.options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                  {o.hint && <span className="ml-auto pl-3 text-xs text-muted-foreground">{o.hint}</span>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {help}
        </div>
      )
    case "segmented":
      return (
        <div className="grid gap-2">
          <Label>{f.label}</Label>
          <ToggleGroup type="single" variant="outline" className="w-full" value={String(value ?? "")}
            onValueChange={(v) => v && set(v)}>
            {f.options.map((o) => <ToggleGroupItem key={o.value} value={o.value}
              className="flex-1 data-[state=on]:border-selection data-[state=on]:bg-selection/10">{o.label}</ToggleGroupItem>)}
          </ToggleGroup>
          {help}
        </div>
      )
    case "radio":
      return (
        <div className="grid gap-2">
          <Label>{f.label}</Label>
          <RadioGroup value={String(value ?? "")} onValueChange={set}>
            {f.options.map((o) => (
              <div key={o.value} className="flex items-center gap-2">
                <RadioGroupItem id={`${id}-${o.value}`} value={o.value} />
                <Label htmlFor={`${id}-${o.value}`} className="font-normal">{o.label}</Label>
              </div>
            ))}
          </RadioGroup>
          {help}
        </div>
      )
  }
}

/** Isian angka. Kalau satuannya panjang (mm), tampilannya ikut pilihan mm/cm; nilai yang disimpan tetap mm. */
function NumberField({ f, id, value, set, help }: { f: Extract<FieldDef, { type: "number" }>; id: string; value: unknown; set: (v: unknown) => void; help: ReactNode }) {
  const { unit } = useUnit()
  const isLen = f.unit === "mm"
  const u = isLen ? unit : undefined
  const k = (v: number) => (u ? fromMm(v, u) : v)
  const back = (v: number) => (u ? Math.round(toMm(v, u) * 100) / 100 : v)
  const n = typeof value === "number" ? value : f.min
  const step = f.step ?? 1
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>{f.label}</Label>
        <div className="flex items-center gap-1.5">
          <NumberInput id={id} min={k(f.min)} max={k(f.max)} step={u === "cm" ? Math.max(0.1, step / 10) : step} value={k(n)} onCommit={(v) => set(back(v))} />
          {f.unit && <span className="w-6 text-xs text-muted-foreground" data-testid={isLen ? "unit-label" : undefined}>{isLen ? unit : f.unit}</span>}
        </div>
      </div>
      {f.slider !== false && (
        <Slider aria-label={f.label} min={f.min} max={f.max} step={step} value={[n]} onValueChange={([v]) => set(v)} />
      )}
      {help}
    </div>
  )
}
