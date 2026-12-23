import { PROJECTS, type Project } from "./mock"

/* Penyimpanan proyek sementara di browser (localStorage), sampai API proyek (tahap 2) ada.
   Proyek contoh dari mock.ts tetap tampil; proyek yang dibuat lewat chat disimpan di sini. */

export type ChatMsg = {
  id: string
  role: "user" | "assistant"
  text: string
  image?: string          // thumbnail foto referensi (kecil, untuk tampilan)
  changes?: string[]      // ringkasan perubahan desain dari pesan ini
  errors?: string[]       // tool yang ditolak validasi
  undone?: boolean
}
export type StoredProject = Project & { design?: any; chat?: ChatMsg[]; local: true }

const KEY = "incad.projects.v1"
const DELETED_KEY = "incad.projects.deleted.v1"
const CLEAN_KEEP_TWO_KEY = "incad.cleaned.keep_two_v1"
const KEEP_NAMES = new Set(["meja meeting", "kursi direktur klasik mahoni"])

const readDeleted = (): string[] => { try { return JSON.parse(localStorage.getItem(DELETED_KEY) || "[]") } catch { return [] } }
const writeDeleted = (ids: string[]) => { try { localStorage.setItem(DELETED_KEY, JSON.stringify(ids)) } catch { /* ignore */ } }

const read = (): StoredProject[] => {
  try {
    const list: StoredProject[] = JSON.parse(localStorage.getItem(KEY) || "[]")
    if (!localStorage.getItem(CLEAN_KEEP_TWO_KEY)) {
      const filtered = list.filter((p) => KEEP_NAMES.has(p.name.trim().toLowerCase()))
      if (filtered.length !== list.length) localStorage.setItem(KEY, JSON.stringify(filtered))
      localStorage.setItem(CLEAN_KEEP_TWO_KEY, "1")
      return filtered
    }
    return list
  } catch { return [] }
}
const write = (list: StoredProject[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* penuh/diblokir */ } }

export const listProjects = (): (Project & { local?: boolean })[] => {
  const local = read()
  const deleted = new Set(readDeleted())
  return [
    ...local.filter((p) => !deleted.has(p.id)),
    ...PROJECTS.filter((p) => !deleted.has(p.id) && !local.some((x) => x.id === p.id)),
  ]
}
export const getProject = (id: string): (Project & { design?: any; chat?: ChatMsg[]; local?: boolean }) | undefined =>
  read().find((p) => p.id === id) ?? PROJECTS.find((p) => p.id === id)

export function deleteProject(id: string) {
  const next = read().filter((p) => p.id !== id)
  write(next)
  const del = readDeleted()
  if (!del.includes(id)) writeDeleted([...del, id])
}

export function saveProject(p: Partial<StoredProject> & { id: string }) {
  const list = read()
  const i = list.findIndex((x) => x.id === p.id)
  const base = i >= 0 ? list[i] : ({ ...(PROJECTS.find((x) => x.id === p.id) ?? newProjectBase(p.id)), local: true } as StoredProject)
  const next = { ...base, ...p, local: true as const, updated: nowLabel() }
  if (i >= 0) list[i] = next; else list.unshift(next)
  write(list)
  return next
}

export function updateProjectThumb(id: string, thumb: string) {
  const list = read()
  const i = list.findIndex((x) => x.id === id)
  if (i < 0) return
  list[i] = { ...list[i], thumb }
  write(list)
}

export const newId = () => "n-" + Date.now().toString(36)
const newProjectBase = (id: string): Project => ({
  id, name: "Proyek tanpa nama", client: "-", template: "Meja kerja", status: "draft", version: 1,
  updated: nowLabel(), owner: "Luthfi", total: 0, thumb: "#eceae4",
})
function nowLabel() {
  const d = new Date()
  return `Hari ini, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}
