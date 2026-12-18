// Tipe untuk ai-template.js (validasi template buatan AI)
export function checkExpr(expr: unknown, names: Set<string>, parts: Set<string>): string | null
export function validateTemplate(t: any, materials: any[]): { ok: true; template: any; error?: undefined } | { ok: false; error: string; template?: undefined }
export const TEMPLATE_GUIDE: string
