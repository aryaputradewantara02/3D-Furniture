// Tipe untuk ai-tools.js (lapisan tools chatbot yang dibangkitkan dari config)
export type AiTool = { name: string; description: string; parameters: any }
export function describeForAI(template: any, materials: any[], state: any): string
export function buildTools(template: any, materials: any[]): AiTool[]
export function applyToolCall(template: any, materials: any[], state: any, name: string, args?: any):
  { ok: boolean; state: any; summary?: string; error?: string }
export function applyToolCalls(template: any, materials: any[], state: any, calls: { name: string; args: any }[]):
  { ok: boolean; state: any; summaries: string[]; error?: string; failed?: any }
