// Tipe longgar untuk mesin InCAD (ditulis JS supaya sama persis dengan prototipe awal).
export function ev(expr: string | number | boolean, ctx: any): any
export function initialState(template: any): { params: Record<string, any>; parts: Record<string, any> }
export function resolve(template: any, state: any, mats: Record<string, any>): any
export function validate(model: any): any[]
export function billOfMaterials(model: any): { rows: any[]; total: number }
export function rupiah(n: number): string
