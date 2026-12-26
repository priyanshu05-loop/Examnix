// Colours of an institute's own app. Used by the server (checks) and the pages (choices).

export const DEFAULT_COLOR = "#3D5BD9"
export const APP_NAME_MAX = 30

/** Every one is dark enough for white text. */
export const BRAND_COLORS = [
  { name: "Blue", value: "#3D5BD9" }, { name: "Navy", value: "#1E3A8A" }, { name: "Purple", value: "#7C3AED" }, { name: "Pink", value: "#BE185D" },
  { name: "Red", value: "#B91C1C" }, { name: "Orange", value: "#B45309" }, { name: "Green", value: "#15803D" }, { name: "Teal", value: "#0F766E" },
]

const channels = (color: string) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))

export const isHexColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)

/** White text on this colour can be read (WCAG AA). */
export function whiteTextReads(color: string): boolean {
  const [r, g, b] = channels(color).map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5
}

/** The same colour, made darker only as far as white text needs. */
export function readableColor(color: string): string {
  let result = color.toUpperCase()
  while (!whiteTextReads(result)) {
    result = `#${channels(result).map((value) => Math.floor(value * 0.96).toString(16).padStart(2, "0")).join("")}`.toUpperCase()
  }
  return result
}
