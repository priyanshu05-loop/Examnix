"use client"

import { GraduationCapIcon, InfinityIcon, PresentationIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { EXAMNIX_SIGN_IN, EXAMNIX_STUDENT } from "@/lib/base-path"
import type { AppStatus } from "./app-sidebar"
import { PrizaAvatar } from "./priza-avatar"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why it opened: shows a different intro when the free allowance ran out. */
  reason?: "quota" | "manual" | "ip" | "capacity"
  status: AppStatus
}

/** Explains Priza's lifetime access for Examnix members and links to sign in. */
export function AccessDialog({ open, onOpenChange, reason = "manual", status }: Props) {
  const freeLimit = status?.quota?.prompts.limit ?? 3
  const member = status?.member
  // Come back to Priza after signing in.
  const next = typeof window !== "undefined" ? `?next=${encodeURIComponent(window.location.pathname)}` : ""

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <PrizaAvatar className="mb-1 size-14" />
          <DialogTitle>
            {status?.unlimited
              ? "You have lifetime access"
              : reason === "quota"
                ? "You've used today's free lessons"
                : reason === "ip"
                  ? "Free lessons for your network are used up today"
                  : reason === "capacity"
                    ? "Free guest lessons are at capacity today"
                    : "Get lifetime access to Priza"}
          </DialogTitle>
          <DialogDescription>
            {status?.unlimited
              ? `${member?.name ? `Hi ${member.name}! ` : ""}You're signed into Examnix, so lessons, follow-up questions, Priza's voice and video downloads are unlimited, forever.`
              : `Guests get ${freeLimit} free prompts a day. Everyone signed into Examnix (students, teachers and institutes) gets lifetime, unlimited lessons, voice and video downloads from Priza.`}
          </DialogDescription>
        </DialogHeader>

        {status?.unlimited ? (
          <div className="flex items-center gap-2.5 rounded-xl bg-emerald-50 px-3.5 py-3 text-sm dark:bg-emerald-400/10">
            <InfinityIcon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>Lifetime access · no daily limit</span>
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            <a
              href={EXAMNIX_STUDENT}
              className="flex items-center gap-2.5 rounded-xl border bg-background px-3.5 py-3 text-sm font-medium transition-colors hover:bg-muted"
            >
              <GraduationCapIcon className="size-4 text-primary" /> I&apos;m a student
            </a>
            <a
              href={`${EXAMNIX_SIGN_IN}${next}`}
              className="flex items-center gap-2.5 rounded-xl border bg-background px-3.5 py-3 text-sm font-medium transition-colors hover:bg-muted"
            >
              <PresentationIcon className="size-4 text-primary" /> Teacher / institute
            </a>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant={status?.unlimited ? "default" : "ghost"} onClick={() => onOpenChange(false)}>
            {status?.unlimited ? "Keep learning" : "Not now"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
