import type { MetadataRoute } from "next"
import { withBase } from "@/lib/base-path"
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE } from "@/lib/site"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_TITLE,
    short_name: SITE_NAME,
    description: SITE_DESCRIPTION,
    start_url: withBase("/"),
    scope: withBase("/"),
    display: "standalone",
    background_color: "#fafafa",
    theme_color: "#3D5BD9",
    icons: [{ src: withBase("/icon.svg"), sizes: "any", type: "image/svg+xml" }],
  }
}
