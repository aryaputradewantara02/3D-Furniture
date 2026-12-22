import { AppShell } from "./AppShell"
import { useRoute } from "./router"
import Home from "./pages/Home"
import Login from "./pages/Login"
import Materials from "./pages/Materials"
import Projects from "./pages/Projects"
import Settings from "./pages/Settings"
import Ai3dStudio from "@/ai3d/Ai3dStudio"
import { getProject } from "./store"
import { TooltipProvider } from "@/components/ui/tooltip"

export default function App() {
  const path = useRoute()
  if (path === "/masuk") return <Login />
  // proyek baru dimulai langsung dari AI 3D Generator
  if (path === "/proyek/baru") return <Ai3dStudio key="baru" isNew backHref="#/proyek" />
  const m = path.match(/^\/proyek\/([^/]+)/)
  if (m) {
    const p = getProject(m[1])
    return <Ai3dStudio key={m[1]} projectId={m[1]} projectName={p?.name} backHref="#/proyek" />
  }
  const shellPath = path === "/template" || path.startsWith("/template/") ? "/beranda" : path
  const page = path.startsWith("/proyek") ? <Projects /> : path.startsWith("/material") ? <Materials />
    : path.startsWith("/pengaturan") ? <Settings /> : <Home />
  return <TooltipProvider><AppShell path={shellPath}>{page}</AppShell></TooltipProvider>
}
