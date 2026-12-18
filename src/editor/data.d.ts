// Contoh "DB material" + template furnitur (data). Bentuknya bebas, dibaca mesin dan editor.
export const MATERIALS: any[]
export const BASE_MATERIALS: any[]
export const MATERIAL_MAP: Record<string, any>
export function refreshCatalog(): any[]
export function saveMaterial(input: unknown): any
export const TEMPLATE: { id: string; name: string; params: Record<string, any>; derived?: Record<string, string>; parts: any[] }
