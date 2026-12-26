import type { Component } from "vue"

export type NavItem = {
  id: string
  label: string
  /** Shorter name for the phone's bottom bar. */
  short?: string
  icon: Component
  /** Opens another app or page instead of a workspace tab. */
  href?: string
}
export type NavGroup = { label?: string; items: NavItem[] }
export type Tone = "blue" | "green" | "yellow" | "pink"
