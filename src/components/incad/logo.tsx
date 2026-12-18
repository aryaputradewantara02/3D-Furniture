import { cn } from "@/lib/utils"

/** Logo FINAL InCAD "Meja-n" (alt. B, dipilih Luthfi 17 Des; sumber: incad-brand/build.py). Ubin oranye + meja putih yang juga terbaca huruf n. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" className={cn("size-8 shrink-0", className)} role="img" aria-label="InCAD">
      <rect width="120" height="120" rx="28" fill="var(--brand)" />
      <rect x="18" y="30" width="84" height="18" rx="5" fill="#fff" />
      <path d="M31 41 H44 L42 92 a3 3 0 0 1 -3 3 H36 a3 3 0 0 1 -3 -3 Z" fill="#fff" />
      <path d="M76 41 H89 L87 92 a3 3 0 0 1 -3 3 H81 a3 3 0 0 1 -3 -3 Z" fill="#fff" />
    </svg>
  )
}

export function Logo({ className, collapsed }: { className?: string; collapsed?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      {!collapsed && (
        <span className="font-heading text-[19px] leading-none font-bold tracking-[-0.02em]">
          In<span className="text-brand">CAD</span>
        </span>
      )}
    </span>
  )
}
