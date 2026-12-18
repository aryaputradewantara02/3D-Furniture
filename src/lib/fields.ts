/**
 * Skema isian dinamis InCAD.
 * Template furnitur, bagian, dan material cukup mendeklarasikan `FieldDef[]`;
 * <DynamicFields> merender kontrol shadcn yang cocok. Editor tidak tahu "meja".
 */
export type Option = { value: string; label: string; hint?: string }

type Base = {
  key: string
  label: string
  help?: string
  /** tampilkan hanya jika isian lain bernilai tertentu */
  showIf?: { key: string; equals: unknown }
  group?: string
}

export type FieldDef =
  | (Base & { type: 'number'; unit?: string; min: number; max: number; step?: number; slider?: boolean })
  | (Base & { type: 'text'; placeholder?: string })
  | (Base & { type: 'boolean' })
  | (Base & { type: 'select'; options: Option[] })
  | (Base & { type: 'segmented'; options: Option[] })
  | (Base & { type: 'radio'; options: Option[] })

export type Values = Record<string, unknown>

/** Isian hasil gabungan 3 lapis: template → bagian → material. Material boleh menambah isian. */
export function mergeFields(...layers: (FieldDef[] | undefined)[]): FieldDef[] {
  const out = new Map<string, FieldDef>()
  for (const l of layers) for (const f of l ?? []) out.set(f.key, f)
  return [...out.values()]
}

export function isVisible(f: FieldDef, v: Values) {
  return !f.showIf || v[f.showIf.key] === f.showIf.equals
}
