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
const read = (): StoredProject[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]") } catch { return [] } }
const write = (list: StoredProject[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* penuh/diblokir */ } }

export const listProjects = (): (Project & { local?: boolean })[] => [...read(), ...PROJECTS.filter((p) => !read().some((x) => x.id === p.id))]
export const getProject = (id: string): (Project & { design?: any; chat?: ChatMsg[]; local?: boolean }) | undefined =>
  read().find((p) => p.id === id) ?? PROJECTS.find((p) => p.id === id)

export function saveProject(p: Partial<StoredProject> & { id: string }) {
  const list = read()
  const i = list.findIndex((x) => x.id === p.id)
  const base = i >= 0 ? list[i] : ({ ...(PROJECTS.find((x) => x.id === p.id) ?? newProjectBase(p.id)), local: true } as StoredProject)
  const next = { ...base, ...p, local: true as const, updated: nowLabel() }
  if (i >= 0) list[i] = next; else list.unshift(next)
  write(list)
  return next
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
