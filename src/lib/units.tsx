import { createContext, useContext, useEffect, useState, type ReactNode } from "react"

/* Satuan panjang tampilan (mm / cm). Data desain tetap disimpan dalam mm;
   yang berubah hanya angka yang ditampilkan dan diketik pengguna. */
export type LengthUnit = "mm" | "cm"
const KEY = "incad-unit"
const FACTOR: Record<LengthUnit, number> = { mm: 1, cm: 10 }

const Ctx = createContext<{ unit: LengthUnit; setUnit: (u: LengthUnit) => void }>({ unit: "mm", setUnit: () => {} })

export function UnitProvider({ children }: { children: ReactNode }) {
  const [unit, setUnit] = useState<LengthUnit>(() => (localStorage.getItem(KEY) === "cm" ? "cm" : "mm"))
  useEffect(() => { localStorage.setItem(KEY, unit) }, [unit])
  return <Ctx.Provider value={{ unit, setUnit }}>{children}</Ctx.Provider>
}

export const useUnit = () => useContext(Ctx)

/** mm → angka dalam satuan tampilan */
export const fromMm = (mm: number, u: LengthUnit) => mm / FACTOR[u]
/** angka satuan tampilan → mm */
export const toMm = (v: number, u: LengthUnit) => v * FACTOR[u]
/** format panjang untuk dibaca: 1200 → "1200" (mm) atau "120" / "1,6" (cm) */
export function fmtLen(mm: number, u: LengthUnit) {
  const v = fromMm(mm, u)
  return v.toLocaleString("id-ID", { maximumFractionDigits: u === "cm" ? 1 : 0 })
}
