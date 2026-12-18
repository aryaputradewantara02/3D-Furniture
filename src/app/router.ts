import { useEffect, useState } from "react"

/** Router hash sederhana: #/proyek, #/proyek/p-01, #/material … (cukup untuk prototipe tanpa server) */
export function useRoute() {
  const read = () => (location.hash.replace(/^#/, "") || "/beranda").split("?")[0]
  const [path, setPath] = useState(read)
  useEffect(() => {
    const on = () => setPath(read())
    window.addEventListener("hashchange", on)
    return () => window.removeEventListener("hashchange", on)
  }, [])
  return path
}
export const go = (path: string) => { location.hash = path }
export const href = (path: string) => "#" + path
