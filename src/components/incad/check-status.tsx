import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { AlertTriangle, CheckCircle2, HelpCircle } from "lucide-react"

export type CheckLevel = "ok" | "warn" | "error" | "unknown"

const map = {
  ok: { icon: CheckCircle2, cls: "bg-success/10 text-success border-success/30", text: "Aman" },
  warn: { icon: AlertTriangle, cls: "bg-warning/15 text-warning border-warning/40", text: "Perlu dicek" },
  error: { icon: AlertTriangle, cls: "bg-danger/10 text-danger border-danger/30", text: "Bermasalah" },
  unknown: { icon: HelpCircle, cls: "bg-muted text-muted-foreground", text: "Belum bisa dicek" },
} as const

export function CheckBadge({ level, label }: { level: CheckLevel; label?: string }) {
  const m = map[level]
  return (
    <Badge variant="outline" className={cn("gap-1", m.cls)}>
      <m.icon className="size-3.5" /> {label ?? m.text}
    </Badge>
  )
}

export function CheckMessage({ level, title, reason, fix }: { level: CheckLevel; title: string; reason: string; fix?: string }) {
  const m = map[level]
  return (
    <div className={cn("grid gap-1 rounded-lg border p-3 text-sm", m.cls)}>
      <p className="flex items-center gap-1.5 font-medium"><m.icon className="size-4" /> {title}</p>
      <p className="text-foreground/80">{reason}</p>
      {fix && <p className="text-foreground/80"><span className="font-medium">Saran:</span> {fix}</p>}
    </div>
  )
}
