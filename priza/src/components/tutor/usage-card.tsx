"use client"

import { InfinityIcon, LogInIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"
import type { AppStatus } from "./app-sidebar"

/**
 * Sidebar card: lifetime access for signed-in Examnix members, or how much of the guest
 * allowance is left with a way to sign in. Plus a one-line status footnote.
 */
export function UsageCard({ status, onAccess }: { status: AppStatus; onAccess: () => void }) {
  const unlimited = !!status?.unlimited
  const quota = unlimited ? null : status?.quota
  const left = quota ? Math.max(0, quota.prompts.limit - quota.prompts.used) : null
  const out = left === 0
  const live = status?.mode === "live"

  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-sidebar-accent/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium">
          {unlimited
            ? status?.member?.name ?? "Examnix member"
            : status?.mode === "sample"
              ? "Sample mode"
              : quota?.network
                ? "Guest prompts, this network"
                : "Guest prompts today"}
        </span>
        {unlimited ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300">
            <InfinityIcon className="size-3" /> Lifetime access
          </span>
        ) : quota && left !== null ? (
          <span className={cn("text-xs tabular-nums", out ? "font-medium text-destructive" : "text-muted-foreground")}>
            <span className={cn("font-semibold", out ? "" : "text-foreground")}>{left}</span> / {quota.prompts.limit} left
          </span>
        ) : null}
      </div>

      {quota && left !== null && (
        <Progress
          value={(left / quota.prompts.limit) * 100}
          className="gap-0 [&_[data-slot=progress-track]]:h-1 [&_[data-slot=progress-indicator]]:bg-foreground/70"
        />
      )}

      {status && !unlimited && (
        <Button
          variant={out ? "default" : "secondary"}
          size="sm"
          className="h-8 w-full rounded-lg bg-background text-xs data-[variant=default]:bg-primary"
          onClick={onAccess}
        >
          <LogInIcon data-icon="inline-start" /> Sign in for lifetime access
        </Button>
      )}

      <p className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
        <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", out ? "bg-destructive" : live ? "bg-emerald-500" : "bg-amber-500")} />
        <span>
          {!status ? "Checking…" : status.mode === "sample" ? "No AI key set: lessons are pre-written." : "Live"}
          {" · "}Lessons stay in this browser.
        </span>
      </p>
    </div>
  )
}
