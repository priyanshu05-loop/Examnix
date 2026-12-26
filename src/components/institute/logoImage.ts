import { instituteApi } from "./api"
import type { InstituteBrand } from "./profile"

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("Could not read this image. Try a JPG or PNG."))
    image.src = url
  })
}

/** Fits the picture inside a white square, so wide logos aren't cut off. */
function onSquare(image: HTMLImageElement, size: number, share: number, type: string): string {
  const canvas = document.createElement("canvas")
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Could not read this image.")
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, size, size)
  context.imageSmoothingQuality = "high"
  const scale = (size * share) / Math.max(image.width, image.height)
  const width = image.width * scale
  const height = image.height * scale
  context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height)
  return canvas.toDataURL(type, 0.88)
}

/** Phones cut app icons into circles, so the logo keeps a white border. */
const appIcon = (image: HTMLImageElement) => onSquare(image, 512, 0.7, "image/png")

/** The logo for the pages and prints, and the app icon made from it. */
export async function logoImages(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Please choose a JPG, PNG or WebP image.")
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    return { dataUrl: onSquare(image, 256, 1, "image/jpeg"), iconDataUrl: appIcon(image) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function uploadLogo(instituteId: string, file: File): Promise<InstituteBrand> {
  return (await instituteApi<{ profile: InstituteBrand }>(instituteId, "/logo", { method: "PUT", body: await logoImages(file) })).profile
}

/** For logos uploaded before the institute had an app. */
export const iconFromLogo = async (logoUrl: string) => appIcon(await loadImage(logoUrl))
