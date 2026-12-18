import { NAV, floating } from "@/app/AppShell"
import { href } from "@/app/router"
import { LogoMark } from "@/components/incad/logo"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { Ref } from "react"

export function EditorNav({ rail }: { rail: Ref<HTMLElement> }) {
  return (
    <nav ref={rail} aria-label="Navigasi editor" data-testid="editor-nav"
      className={cn(floating, "fixed bottom-3 left-3 z-30 flex items-center p-1 lg:absolute lg:inset-y-4 lg:left-4 lg:w-14 lg:flex-col lg:gap-1 lg:overflow-y-auto lg:py-2")}>
      <a href={href("/beranda")} aria-label="InCAD — Beranda" className="mb-2 hidden size-11 shrink-0 place-items-center rounded-xl focus-visible:ring-2 lg:grid"><LogoMark /></a>
      {NAV.map(({ path, label, icon: Icon }) => {
        const current = path === "/proyek"
        return (
          <Tooltip key={path} delayDuration={250}>
            <TooltipTrigger asChild>
              <a href={href(path)} aria-label={label} aria-current={current ? "location" : undefined}
                className={cn("grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  current && "bg-brand/10 text-foreground ring-1 ring-inset ring-brand/40", path === "/pengaturan" && "lg:mt-auto")}>
                <Icon className="size-5" aria-hidden />
              </a>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>{label}</TooltipContent>
          </Tooltip>
        )
      })}
    </nav>
  )
}
