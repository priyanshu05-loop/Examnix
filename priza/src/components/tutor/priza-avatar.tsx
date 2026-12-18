import { cn } from "@/lib/utils"

/**
 * Priza, Examnix's AI tutor. One SVG drawing shared by the app and the video export
 * (export-video.ts draws it into the corner of every downloaded lesson).
 * Examnix colours: blue #3D5BD9, gold #F6A81C.
 */
export const PRIZA_AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <defs><clipPath id="c"><circle cx="60" cy="60" r="58"/></clipPath></defs>
  <circle cx="60" cy="60" r="58" fill="#FDE7B8"/>
  <g clip-path="url(#c)">
    <path d="M22 70c-6-30 10-52 38-52s44 22 38 52l2 40H20z" fill="#2B1B17"/>
    <path d="M18 120c2-22 18-34 42-34s40 12 42 34z" fill="#3D5BD9"/>
    <path d="M48 88l12 14 12-14" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
    <rect x="52" y="72" width="16" height="16" rx="6" fill="#E9B48E"/>
    <ellipse cx="60" cy="56" rx="24" ry="27" fill="#F2C29B"/>
    <path d="M35 52c2-18 14-26 27-26 14 0 23 9 24 24-9-2-19-8-25-16-5 9-15 15-26 18z" fill="#2B1B17"/>
    <circle cx="36" cy="62" r="3" fill="#F6A81C"/><circle cx="84" cy="62" r="3" fill="#F6A81C"/>
    <ellipse cx="50" cy="58" rx="3" ry="3.6" fill="#2B1B17"/><ellipse cx="70" cy="58" rx="3" ry="3.6" fill="#2B1B17"/>
    <circle cx="51" cy="57" r="1" fill="#fff"/><circle cx="71" cy="57" r="1" fill="#fff"/>
    <path d="M45 51q5-3 10 0M65 51q5-3 10 0" fill="none" stroke="#2B1B17" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="44" cy="67" r="4" fill="#F28B82" opacity=".45"/><circle cx="76" cy="67" r="4" fill="#F28B82" opacity=".45"/>
    <path d="M52 69q8 7 16 0" fill="#C0392B" stroke="#8E2A20" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="60" cy="48" r="1.6" fill="#C0392B"/>
  </g>
  <circle cx="60" cy="60" r="58" fill="none" stroke="#3D5BD9" stroke-width="3"/>
</svg>`

export const PRIZA_AVATAR_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(PRIZA_AVATAR_SVG)}`

/** Priza's portrait. `speaking` adds a soft pulsing ring while she narrates. */
export function PrizaAvatar({ className = "size-9", speaking = false }: { className?: string; speaking?: boolean }) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {speaking && <span className="absolute -inset-1 animate-ping rounded-full bg-[#3D5BD9]/25" aria-hidden />}
      {/* eslint-disable-next-line @next/next/no-img-element -- inline data-URL SVG, nothing to optimise */}
      <img
        src={PRIZA_AVATAR_URL}
        alt="Priza, your Examnix AI tutor"
        className={cn("relative size-full rounded-full", speaking && "animate-[priza-bob_1.2s_ease-in-out_infinite]")}
        draggable={false}
      />
    </span>
  )
}
